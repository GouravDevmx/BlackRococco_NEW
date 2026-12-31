import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { appointmentInclude, publicAppointmentDto } from "../dto";
import { AppError, isAppointmentOverlapError } from "../errors";
import { afterResponse } from "../after-response";
import { markWaitlistBooked } from "./waitlist";
import { withExtras } from "./extras";
import { localToday } from "../timezone";
import { enqueueAppointmentNotification, processNotificationOutbox } from "../notifications/service";
import { normalizePhone } from "../phone";
import { hashToken } from "../security";
import { getSalonSettings } from "../settings";
import { lockIdempotencyKey, withSerializableRetry } from "../transaction";
import { bookingReference } from "../utils";
import { discountColumns, discountedPlan, discountTaken, findDiscount, isDiscountTakenError, planLines } from "./discounts";
import { assertHeldVisit, assertQuoteVersion, heldVisit } from "./quote";
import { assertBookableVisitPlan, cleanupExpiredReservations, type VisitPlanRequestItem } from "./slot-policy";
import type { VisitRef } from "./visit-match";

/** Codes are short, so one in use is skipped (the database also refuses repeats). */
async function freeReference(tx: Prisma.TransactionClient) {
  for (;;) {
    const reference = bookingReference();
    if (!(await tx.appointment.findUnique({ where: { reference }, select: { id: true } }))) return reference;
  }
}

/** "Paquete Manos y pies + Retiro de gel": a bundle is named once, other services by name. */
function visitName(items: { service: { name: string }; bundleId: string | null; bundleName: string | null; extras?: { name: string }[] }[]) {
  const names: string[] = [];
  const bundles = new Set<string>();
  for (const item of items) {
    if (item.bundleId && item.bundleName) {
      if (!bundles.has(item.bundleId)) names.push(`Paquete ${item.bundleName}`);
      bundles.add(item.bundleId);
    } else names.push(item.service.name);
  }
  // 1.15: the extras read as part of the visit: "Gelish liso con Retiro de gel y Diseño".
  return withExtras(names.join(" + "), items.flatMap((item) => item.extras ?? []));
}

/** A client booking: the held time, the visit on her screen and the total she accepted. */
type PublicVisit = { holdToken: string; expectedVisit: VisitRef; acceptedQuoteVersion: string };
/**
 * A visit entered by staff in the agenda. `waiveDeposit`: the team decided this visit needs no
 * deposit (for example a regular client who wrote on WhatsApp); it is confirmed at once.
 */
type StaffVisit = { items: VisitPlanRequestItem[]; createdByStaffId: string; waiveDeposit?: boolean };

export type CreateBookingInput = {
  name: string;
  phone: string;
  email?: string | null;
  notes?: string | null;
  idempotencyKey: string;
  managementToken: string;
  /** 1.20: the language she booked in; her messages are written in it. */
  language?: "es" | "en";
  /** 1.26: take off the best discount she has (her own or an offer). Without it, the full price. */
  useDiscount?: boolean;
} & (PublicVisit | StaffVisit);

/**
 * Books a visit. With a deposit the visit waits as PENDING until staff confirm
 * the transfer (or it expires after paymentHoldMinutes); without one, or when the
 * client already has her anticipo (1.17), it is CONFIRMED at once. Retrying with
 * the same idempotency key returns the same visit.
 */
export async function createBooking(input: CreateBookingInput) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new AppError("Escribe tu nombre completo.", 400, "INVALID_NAME");
  const phone = normalizePhone(input.phone);
  const email = input.email?.trim().toLowerCase() || null;
  const notes = input.notes?.trim() || null;
  const managementTokenHash = hashToken(input.managementToken);
  const now = new Date();

  let result: { appointmentId: string; created: boolean };
  try {
    result = await withSerializableRetry(async (tx) => {
      await lockIdempotencyKey(tx, input.idempotencyKey);
      await cleanupExpiredReservations(tx, now);

      const existing = await tx.appointment.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true, managementTokenHash: true },
      });
      if (existing) {
        if (existing.managementTokenHash !== managementTokenHash) {
          throw new AppError("La clave de reintento ya fue utilizada.", 409, "IDEMPOTENCY_KEY_REUSED");
        }
        return { appointmentId: existing.id, created: false };
      }

      let holdTokenHash: string | undefined;
      let requestedItems: VisitPlanRequestItem[];
      if ("holdToken" in input) {
        holdTokenHash = hashToken(input.holdToken);
        const hold = await tx.bookingHold.findUnique({
          where: { tokenHash: holdTokenHash },
          include: { items: { orderBy: { position: "asc" } } },
        });
        if (!hold || hold.expiresAt <= now || !hold.items.length) {
          throw new AppError("La reserva temporal venció. Vuelve a seleccionar el horario.", 409, "HOLD_EXPIRED");
        }
        assertHeldVisit(heldVisit(hold), input.expectedVisit);
        requestedItems = hold.items.map(({ position, serviceId, technicianId, startAt, bundleId, extraIds }) => ({ position, serviceId, technicianId, startAt, bundleId, extraIds }));
      } else {
        requestedItems = input.items;
      }

      const fullPlan = await assertBookableVisitPlan(tx, {
        items: requestedItems,
        ownHoldTokenHash: holdTokenHash,
        lock: true,
        now,
        // A visit booked by staff (WhatsApp, walk-in) needs no minimum notice.
        staff: "createdByStaffId" in input,
      });
      // 1.26: decided again here, inside the same transaction that books: what her page said may have changed.
      const { applied } = input.useDiscount
        ? await findDiscount(tx, { phoneE164: phone.e164, visitDate: fullPlan.localDate, lines: planLines(fullPlan), settings: fullPlan.settings, now })
        : { applied: null };
      const plan = discountedPlan(fullPlan, applied);
      // The total the client accepted must still be the total.
      if ("holdToken" in input) assertQuoteVersion(input.acceptedQuoteVersion, holdTokenHash!, plan, applied);

      const customer = await tx.customer.upsert({
        where: { phoneE164: phone.e164 },
        create: { name, phone: phone.display, phoneDisplay: phone.display, phoneE164: phone.e164, email },
        update: { name, phone: phone.display, phoneDisplay: phone.display, email: email ?? undefined },
      });

      const waived = "waiveDeposit" in input && input.waiveDeposit === true;
      // 1.17: she already left her anticipo, so this cita is confirmed without a new one.
      const onFile = customer.anticipoPaid && plan.totalDepositCents > 0;
      const depositCents = waived || onFile ? 0 : plan.totalDepositCents;
      const requiresPayment = depositCents > 0;
      const createdByStaffId = "createdByStaffId" in input ? input.createdByStaffId : null;
      const primary = plan.items[0];
      const appointment = await tx.appointment.create({
        data: {
          reference: await freeReference(tx),
          idempotencyKey: input.idempotencyKey,
          language: input.language === "en" ? "en" : "es",
          managementTokenHash,
          customerId: customer.id,
          serviceId: primary.service.id,
          bookedServiceName: visitName(plan.items),
          bookedServiceCategory: [...new Set(plan.items.map((item) => item.categoryName))].join(" + "),
          bookedPriceCents: plan.totalPriceCents,
          ...discountColumns(applied),
          bookedDurationMinutes: plan.visitDurationMinutes,
          bookedDepositCents: depositCents,
          technicianId: primary.technician.id,
          createdByStaffId,
          startAt: plan.startAt,
          endAt: plan.endAt,
          status: requiresPayment ? "PENDING" : "CONFIRMED",
          paymentStatus: requiresPayment ? "PENDING" : "NOT_REQUIRED",
          paymentExpiresAt: requiresPayment ? new Date(now.getTime() + plan.settings.paymentHoldMinutes * 60_000) : null,
          coveredByAnticipo: onFile,
          notes,
          items: {
            create: plan.items.map((item) => ({
              position: item.position,
              serviceId: item.service.id,
              technicianId: item.technician.id,
              startAt: item.startAt,
              endAt: item.endAt,
              bookedServiceName: item.service.name,
              bookedServiceCategory: item.categoryName,
              // The service's own share; its extras are kept apart, as sold.
              bookedPriceCents: item.priceCents - item.extrasPriceCents,
              bookedDurationMinutes: item.durationMinutes,
              bookedDepositCents: waived || onFile ? 0 : item.depositCents,
              bookedBundleName: item.bundleName,
              bufferMinutes: item.bufferMinutes,
              extraIds: item.extras.map((extra) => extra.id),
              extras: item.extras.length ? item.extras : undefined,
              extrasPriceCents: item.extrasPriceCents,
              extrasMinutes: item.extrasMinutes,
            })),
          },
          statusHistory: {
            create: {
              toStatus: requiresPayment ? "PENDING" : "CONFIRMED",
              actorStaffId: createdByStaffId,
              actorLabel: createdByStaffId ? "Personal del salón" : "Cliente",
              reason: requiresPayment
                ? "Visita creada; depósito pendiente."
                : onFile
                  ? "Visita creada; confirmada con su anticipo."
                  : waived ? "Visita creada por el salón sin anticipo." : "Visita creada sin depósito requerido.",
            },
          },
          ...(requiresPayment ? { payments: { create: { amountCents: depositCents, status: "PENDING" } } } : {}),
        },
        select: { id: true },
      });
      if (holdTokenHash) await tx.bookingHold.deleteMany({ where: { tokenHash: holdTokenHash } });
      return { appointmentId: appointment.id, created: true };
    });
  } catch (error) {
    if (isDiscountTakenError(error)) throw discountTaken();
    if (isAppointmentOverlapError(error)) {
      throw new AppError("Ese horario acaba de ocuparse. Selecciona otro.", 409, "SLOT_TAKEN");
    }
    throw error;
  }

  const appointment = await db.appointment.findUnique({ where: { id: result.appointmentId }, include: appointmentInclude });
  if (!appointment) throw new AppError("La cita no existe.", 404, "APPOINTMENT_NOT_FOUND");
  const settings = await getSalonSettings();
  if (result.created) {
    const type = appointment.status === "CONFIRMED" ? "BOOKING_CONFIRMED" : "BOOKING_RECEIVED";
    // The first message carries the client's private link, so she can always find her booking.
    await enqueueAppointmentNotification(type, appointment, settings, { managementToken: input.managementToken }).catch((error) =>
      console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: appointment.id, error }),
    );
    // The client sees her confirmation without waiting for the message to go out.
    await afterResponse(() => processNotificationOutbox(5));
    // She was on the waitlist for that day: her request is done (NAIL-503).
    if (appointment.customer.phoneE164) {
      await markWaitlistBooked(appointment.customer.phoneE164, localToday(settings.timezone, appointment.startAt)).catch(() => undefined);
    }
  }
  return {
    appointment: publicAppointmentDto(appointment, settings),
    managementToken: input.managementToken,
    created: result.created,
  };
}
