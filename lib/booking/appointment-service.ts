import { normalizeReference } from "../utils";
import { afterResponse } from "../after-response";
import type { AppointmentStatus, Prisma, Role } from "@prisma/client";
import { createAppointmentAccessToken, verifyAppointmentAccessToken } from "../auth";
import { db } from "../db";
import { appointmentInclude, publicAppointmentDto } from "../dto";
import { AppError, isAppointmentOverlapError } from "../errors";
import {
  enqueueAppointmentNotification,
  processNotificationOutbox,
} from "../notifications/service";
import { normalizePhone } from "../phone";
import { hashToken } from "../security";
import { getSalonSettings } from "../settings";
import {
  assertCustomerCancellationAllowed,
  assertStatusTransition,
} from "../status-policy";
import { withSerializableRetry } from "../transaction";
import { assertBookableVisitPlan, type VisitPlanRequestItem } from "./slot-policy";
import { partsAreContinuous } from "./visit-plan";
import { fillWaitlistGaps } from "./waitlist";
import { extrasChange, mergeExtras, storedExtras, withExtras, type ExtraSnapshot } from "./extras";
import { repriced } from "./discounts";
import { localToday } from "../timezone";
import { paymentNote, setAnticipo, type AnticipoActor } from "./anticipo";

async function appointmentByAccess(input: { managementToken?: string; accessToken?: string }) {
  let appointmentId: string | null = null;
  if (input.managementToken) {
    const appointment = await db.appointment.findUnique({
      where: { managementTokenHash: hashToken(input.managementToken) },
      select: { id: true },
    });
    appointmentId = appointment?.id ?? null;
  } else if (input.accessToken) {
    appointmentId = await verifyAppointmentAccessToken(input.accessToken);
  }
  if (!appointmentId) {
    throw new AppError("El enlace de la cita no es válido o venció.", 401, "INVALID_APPOINTMENT_ACCESS");
  }
  return appointmentId;
}

/** 1.18: the cita a client's link points to (used to tie a review to her visit). */
export async function appointmentIdForAccess(input: { managementToken?: string; accessToken?: string }) {
  return appointmentByAccess(input);
}

export async function getAppointmentForCustomer(input: {
  managementToken?: string;
  accessToken?: string;
}) {
  const id = await appointmentByAccess(input);
  const [appointment, settings] = await Promise.all([
    db.appointment.findUnique({ where: { id }, include: appointmentInclude }),
    getSalonSettings(),
  ]);
  if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
  return publicAppointmentDto(appointment, settings);
}

export async function lookupAppointment(referenceInput: string, phoneInput: string) {
  const reference = normalizeReference(referenceInput);
  const phone = normalizePhone(phoneInput);
  const appointment = await db.appointment.findFirst({
    where: { reference, customer: { phoneE164: phone.e164 } },
    include: appointmentInclude,
  });
  if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
  const [settings, accessToken] = await Promise.all([
    getSalonSettings(),
    createAppointmentAccessToken(appointment.id),
  ]);
  return { appointment: publicAppointmentDto(appointment, settings), accessToken };
}

type StaffActor = { id: string; role: Role; technicianId?: string | null; name?: string | null };

/** 1.17: when staff mark a no-show or cancel, they may also take away her anticipo (with a note). */
export type AnticipoRemoval = { remove: boolean; note?: string | null };

const staffLabel = (actor?: StaffActor): AnticipoActor => ({ id: actor?.id ?? null, label: actor?.name?.trim() || "Personal del salón" });

/** Only front desk and management handle money: a specialist's no-show leaves the anticipo as it is. */
function assertCanTouchAnticipo(actor?: StaffActor) {
  if (!actor || actor.role === "TECHNICIAN") throw new AppError("Solo recepción o gerencia pueden quitar el anticipo.", 403, "FORBIDDEN");
}

async function cancelCore(input: {
  appointmentId: string;
  source: "CUSTOMER" | "STAFF";
  reason: string;
  actor?: StaffActor;
  enforceCustomerCutoff: boolean;
  anticipo?: AnticipoRemoval;
}) {
  const now = new Date();
  const settings = await getSalonSettings();
  const result = await withSerializableRetry(async (tx) => {
    const appointment = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { payments: { orderBy: { createdAt: "desc" } }, items: true },
    });
    if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");

    if (input.enforceCustomerCutoff) {
      assertCustomerCancellationAllowed(
        appointment.status,
        appointment.startAt,
        settings.cancellationCutoffHours,
        now,
      );
    } else {
      if (!input.actor) throw new AppError("Falta el usuario responsable.", 500, "ACTOR_REQUIRED");
      assertStatusTransition(appointment.status, "CANCELLED", input.actor.role);
      if (
        input.actor.role === "TECHNICIAN" &&
        !appointment.items.some((item) => item.technicianId === input.actor!.technicianId)
      ) {
        throw new AppError("Solo puedes modificar tus propias citas.", 403, "FORBIDDEN");
      }
    }

    // 1.17: a paid anticipo is never refunded; it stays with her for her next cita.
    const hasPendingPayment = appointment.payments.some((payment) => payment.status === "PENDING");
    await tx.appointment.update({
      where: { id: appointment.id },
      data: {
        status: "CANCELLED",
        paymentStatus: hasPendingPayment ? "FAILED" : appointment.paymentStatus,
        paymentExpiresAt: null,
        cancellationSource: input.source,
        cancellationReason: input.reason,
        cancelledAt: now,
        cancelledByStaffId: input.actor?.id ?? null,
        statusHistory: {
          create: {
            fromStatus: appointment.status,
            toStatus: "CANCELLED",
            actorStaffId: input.actor?.id ?? null,
            actorLabel: input.source === "CUSTOMER" ? "Cliente" : "Personal del salón",
            reason: input.reason,
          },
        },
      },
    });
    await tx.appointmentItem.updateMany({
      where: { appointmentId: appointment.id },
      data: { blocksSchedule: false },
    });
    if (hasPendingPayment) {
      await tx.payment.updateMany({
        where: { appointmentId: appointment.id, status: "PENDING" },
        data: { status: "FAILED" },
      });
    }
    if (input.anticipo?.remove) {
      assertCanTouchAnticipo(input.actor);
      await setAnticipo(tx, {
        customerId: appointment.customerId,
        paid: false,
        note: input.anticipo.note,
        appointment: { id: appointment.id, reference: appointment.reference },
        actor: staffLabel(input.actor),
        now,
      });
    }
    return appointment.id;
  });

  const appointment = await db.appointment.findUnique({ where: { id: result }, include: appointmentInclude });
  if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");

  await enqueueAppointmentNotification("BOOKING_CANCELLED", appointment, settings).catch((error) =>
    console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: appointment.id, error }),
  );
  // The freed time may be what a waitlisted client asked for (NAIL-503).
  await afterResponse(() => fillWaitlistGaps([localToday(settings.timezone, appointment.startAt)]).finally(() => processNotificationOutbox(5)));
  const refundPending = appointment.paymentStatus === "REFUND_PENDING";
  return { appointment: publicAppointmentDto(appointment, settings), refundPending };
}

export async function cancelAppointmentForCustomer(input: {
  managementToken?: string;
  accessToken?: string;
  reason?: string;
}) {
  const appointmentId = await appointmentByAccess(input);
  return cancelCore({
    appointmentId,
    source: "CUSTOMER",
    reason: input.reason?.trim() || "Cancelada por la clienta.",
    enforceCustomerCutoff: true,
  });
}

export async function cancelAppointmentForAuthenticatedCustomer(input: {
  appointmentId: string;
  customerId: string;
  reason?: string;
}) {
  const appointment = await db.appointment.findUnique({
    where: { id: input.appointmentId },
    select: { customerId: true },
  });
  if (!appointment || appointment.customerId !== input.customerId) {
    throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
  }
  return cancelCore({
    appointmentId: input.appointmentId,
    source: "CUSTOMER",
    reason: input.reason?.trim() || "Cancelada desde la cuenta de la clienta.",
    enforceCustomerCutoff: true,
  });
}

export async function cancelAppointmentByStaff(input: {
  appointmentId: string;
  reason: string;
  actor: StaffActor;
  anticipo?: AnticipoRemoval;
}) {
  return cancelCore({
    appointmentId: input.appointmentId,
    source: "STAFF",
    reason: input.reason.trim() || "Cancelada por el salón.",
    actor: input.actor,
    enforceCustomerCutoff: false,
    anticipo: input.anticipo,
  });
}

export async function changeAppointmentStatus(input: {
  appointmentId: string;
  nextStatus: AppointmentStatus;
  reason?: string;
  actor: StaffActor;
  anticipo?: AnticipoRemoval;
}) {
  if (input.nextStatus === "CANCELLED") {
    throw new AppError("Usa la operación de cancelación.", 400, "USE_CANCELLATION_OPERATION");
  }
  return withSerializableRetry(async (tx) => {
    const current = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { payments: true, items: true },
    });
    if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
    if (
      input.actor.role === "TECHNICIAN" &&
      !current.items.some((item) => item.technicianId === input.actor.technicianId)
    ) {
      throw new AppError("Solo puedes modificar tus propias citas.", 403, "FORBIDDEN");
    }
    assertStatusTransition(current.status, input.nextStatus, input.actor.role);
    if (
      input.actor.role === "TECHNICIAN" &&
      input.nextStatus === "COMPLETED" &&
      current.items.some((item) => item.technicianId !== input.actor.technicianId)
    ) {
      throw new AppError(
        "Una visita atendida por varias especialistas debe cerrarla recepción o gerencia.",
        403,
        "MULTI_TECH_VISIT_REQUIRES_FRONT_DESK",
      );
    }
    if (current.status === input.nextStatus) {
      const unchanged = await tx.appointment.findUnique({
        where: { id: current.id },
        include: appointmentInclude,
      });
      if (!unchanged) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
      return unchanged;
    }
    if (
      input.nextStatus === "CONFIRMED" &&
      current.payments.some((payment) => payment.amountCents > 0) &&
      current.paymentStatus !== "PAID"
    ) {
      throw new AppError(
        "Confirma primero el depósito pendiente.",
        409,
        "PAYMENT_REQUIRED_BEFORE_CONFIRMATION",
      );
    }
    if (input.nextStatus === "NO_SHOW") {
      await tx.appointmentItem.updateMany({
        where: { appointmentId: current.id },
        data: { blocksSchedule: false },
      });
      if (input.anticipo?.remove) {
        assertCanTouchAnticipo(input.actor);
        await setAnticipo(tx, {
          customerId: current.customerId,
          paid: false,
          note: input.anticipo.note,
          appointment: { id: current.id, reference: current.reference },
          actor: staffLabel(input.actor),
        });
      }
    }
    return tx.appointment.update({
      where: { id: current.id },
      data: {
        status: input.nextStatus,
        statusHistory: {
          create: {
            fromStatus: current.status,
            toStatus: input.nextStatus,
            actorStaffId: input.actor.id,
            actorLabel: "Personal del salón",
            reason: input.reason?.trim() || null,
          },
        },
      },
      include: appointmentInclude,
    });
  });
}

export async function confirmManualPayment(input: {
  appointmentId: string;
  method: "CASH" | "CARD" | "TRANSFER";
  actor: StaffActor;
}) {
  const { appointment, confirmed } = await withSerializableRetry(async (tx) => {
    const current = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { payments: { orderBy: { createdAt: "desc" } } },
    });
    if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
    const payment = current.payments[0];
    if (!payment || payment.status !== "PENDING") {
      throw new AppError("No hay un depósito pendiente.", 409, "NO_PENDING_PAYMENT");
    }
    if (current.status !== "PENDING") {
      throw new AppError("La cita no está pendiente de confirmación.", 409, "INVALID_APPOINTMENT_STATE");
    }
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "PAID", method: input.method },
    });
    // 1.17: her anticipo is now on file; her other waiting citas are confirmed with it.
    const anticipo = await setAnticipo(tx, {
      customerId: current.customerId,
      paid: true,
      amountCents: payment.amountCents,
      note: paymentNote(input.method, current.reference),
      appointment: { id: current.id, reference: current.reference },
      actor: staffLabel(input.actor),
    });
    const updated = await tx.appointment.update({
      where: { id: current.id },
      data: {
        status: "CONFIRMED",
        paymentStatus: "PAID",
        paymentExpiresAt: null,
        statusHistory: {
          create: {
            fromStatus: "PENDING",
            toStatus: "CONFIRMED",
            actorStaffId: input.actor.id,
            actorLabel: "Personal del salón",
            reason: "Depósito confirmado manualmente.",
          },
        },
      },
      include: appointmentInclude,
    });
    return { appointment: updated, confirmed: anticipo.confirmed };
  });

  const settings = await getSalonSettings();
  await enqueueAppointmentNotification("PAYMENT_RECEIVED", appointment, settings).catch(() => undefined);
  await notifyConfirmed(confirmed, settings);
  await afterResponse(() => processNotificationOutbox(5));
  return appointment;
}

/** Citas confirmed because her anticipo arrived: each gets its usual confirmation message. */
export async function notifyConfirmed(ids: string[], settings?: Awaited<ReturnType<typeof getSalonSettings>>) {
  if (!ids.length) return;
  const salon = settings ?? (await getSalonSettings());
  const citas = await db.appointment.findMany({ where: { id: { in: ids } }, include: appointmentInclude });
  for (const cita of citas) {
    await enqueueAppointmentNotification("BOOKING_CONFIRMED", cita, salon).catch((error) =>
      console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: cita.id, error }),
    );
  }
}

export async function markRefundComplete(input: { appointmentId: string; actor: StaffActor }) {
  if (!(["OWNER", "MANAGER"] as Role[]).includes(input.actor.role)) {
    throw new AppError("Solo gerencia puede confirmar reembolsos.", 403, "FORBIDDEN");
  }
  return withSerializableRetry(async (tx) => {
    const current = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { payments: { orderBy: { createdAt: "desc" } } },
    });
    if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
    const payment = current.payments[0];
    if (
      current.status !== "CANCELLED" ||
      current.paymentStatus !== "REFUND_PENDING" ||
      !payment ||
      payment.status !== "REFUND_PENDING"
    ) {
      throw new AppError("No hay un reembolso pendiente para esta cita.", 409, "NO_PENDING_REFUND");
    }
    await tx.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED", refundedAt: new Date() } });
    return tx.appointment.update({
      where: { id: current.id },
      data: { paymentStatus: "REFUNDED" },
      include: appointmentInclude,
    });
  });
}

export async function rescheduleAppointment(input: {
  appointmentId: string;
  items: VisitPlanRequestItem[];
  actor: StaffActor;
}) {
  const before = await db.appointment.findUnique({ where: { id: input.appointmentId }, select: { startAt: true } });
  const updated = await (async () => {
    try {
      return await withSerializableRetry(async (tx) => {
        const current = await tx.appointment.findUnique({
          where: { id: input.appointmentId },
          include: appointmentInclude,
        });
        if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
        // A client who arrived late is already "Llegó": her visit can still move (spec NAIL-703).
        if (!["PENDING", "CONFIRMED", "CHECKED_IN"].includes(current.status)) {
          throw new AppError(
            "Solo se pueden reprogramar citas pendientes, confirmadas o recién llegadas.",
            409,
            "RESCHEDULE_NOT_ALLOWED",
          );
        }
        if (
          input.actor.role === "TECHNICIAN" &&
          input.items.some((item) => item.technicianId !== input.actor.technicianId)
        ) {
          throw new AppError(
            "Una especialista solo puede reprogramar visitas atendidas completamente por ella.",
            403,
            "FORBIDDEN",
          );
        }
        const existingItems = [...current.items].sort((a, b) => a.position - b.position);
        const requestedItems = [...input.items].sort((a, b) => a.position - b.position);
        const servicesChanged =
          existingItems.length !== requestedItems.length ||
          existingItems.some((item, index) => item.serviceId !== requestedItems[index]?.serviceId);
        if (servicesChanged) {
          throw new AppError(
            "La reprogramación solo puede cambiar horario o especialistas. Para cambiar servicios, cancela y crea una visita nueva.",
            409,
            "RESCHEDULE_SERVICE_CHANGE_NOT_ALLOWED",
          );
        }

        // 1.15: each service keeps its extras as sold, unless staff drop or add one.
        const plan = await assertBookableVisitPlan(tx, {
          items: await keepExtras(tx, existingItems, requestedItems),
          excludeAppointmentId: current.id,
          allowInactiveService: true,
          lock: true,
          staff: true,
        });
        const existingByService = new Map(existingItems.map((item) => [item.serviceId, item]));
        for (const item of plan.items) {
          const snapshot = existingByService.get(item.service.id);
          if (!snapshot) {
            throw new AppError(
              "No se pudo conservar la información histórica de uno de los servicios.",
              409,
              "RESCHEDULE_SNAPSHOT_MISSING",
            );
          }
          // The length follows who does it now (each specialist may have her own time, 1.12);
          // the price stays as booked.
        }
        const primary = plan.items[0];
        const rows = plan.items.map((item) => {
          const snapshot = existingByService.get(item.service.id)!;
          return {
            position: item.position,
            serviceId: item.service.id,
            technicianId: item.technician.id,
            startAt: item.startAt,
            endAt: item.endAt,
            bookedServiceName: snapshot.bookedServiceName ?? item.service.name,
            bookedServiceCategory: snapshot.bookedServiceCategory ?? item.categoryName,
            bookedPriceCents: snapshot.bookedPriceCents,
            bookedDurationMinutes: item.durationMinutes,
            bookedDepositCents: snapshot.bookedDepositCents,
            // Kept, so a bundle still reads as one ("Paquete Novia") after a move.
            bookedBundleName: snapshot.bookedBundleName,
            bufferMinutes: item.bufferMinutes,
            blocksSchedule: true,
            extraIds: item.extras.map((extra) => extra.id),
            extras: item.extras.length ? item.extras : undefined,
            extrasPriceCents: item.extrasPriceCents,
            extrasMinutes: item.extrasMinutes,
          };
        });
        // When staff drop or add an extra, the price and the visit's name follow, and the history says so.
        const changes = existingItems
          .map((before) => extrasChange(storedExtras(before.extras), plan.items.find((item) => item.service.id === before.serviceId)?.extras ?? []))
          .filter(Boolean);
        const { total, columns: discount, note: discountNote } = repriced(current, rows);
        if (changes.length) {
          await tx.payment.updateMany({ where: { appointmentId: current.id, status: "PENDING", amountCents: { gt: total } }, data: { amountCents: total } });
        }
        return tx.appointment.update({
          where: { id: current.id },
          data: {
            serviceId: primary.service.id,
            technicianId: primary.technician.id,
            startAt: plan.startAt,
            endAt: plan.endAt,
            bookedDurationMinutes: plan.visitDurationMinutes,
            ...(changes.length ? {
              bookedPriceCents: total,
              ...discount,
              bookedDepositCents: Math.min(current.bookedDepositCents, total),
              bookedServiceName: bookedVisitName(rows),
              statusHistory: { create: { fromStatus: current.status, toStatus: current.status, actorStaffId: input.actor.id, reason: `Extras: ${changes.join("; ")}.${discountNote}` } },
            } : {}),
            items: {
              deleteMany: {},
              create: rows,
            },
          },
          include: appointmentInclude,
        });
      });
    } catch (error) {
      if (isAppointmentOverlapError(error)) {
        throw new AppError("Ese horario acaba de ocuparse. Selecciona otro.", 409, "SLOT_TAKEN");
      }
      throw error;
    }
  })();

  const settings = await getSalonSettings();
  await enqueueAppointmentNotification("BOOKING_RESCHEDULED", updated, settings).catch((error) =>
    console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: updated.id, error }),
  );
  // The time it left may suit a waitlisted client (NAIL-503).
  const leftDays = before ? [localToday(settings.timezone, before.startAt)] : [];
  await afterResponse(() => fillWaitlistGaps(leftDays).finally(() => processNotificationOutbox(5)));
  return updated;
}

/** "Paquete Novia + Retiro" from the services left in a visit, as booked. */
/**
 * 1.15: the services of a visit being moved, each with the extras it keeps: as sold, unless the
 * request lists the extras it should now have (staff dropping or adding one).
 */
async function keepExtras<T extends VisitPlanRequestItem>(
  tx: Prisma.TransactionClient,
  existing: { serviceId: string; extras: Prisma.JsonValue | null }[],
  items: T[],
  drop: (item: T, extra: ExtraSnapshot) => boolean = () => false,
) {
  return Promise.all(items.map(async (item) => {
    const before = existing.find((entry) => entry.serviceId === item.serviceId);
    const extras = (await mergeExtras(tx, storedExtras(before?.extras), item.extraIds, item.serviceId)).filter((extra) => !drop(item, extra));
    return { ...item, extraIds: undefined, extras };
  }));
}

function bookedVisitName(items: { bookedServiceName: string; bookedBundleName: string | null; extras?: unknown }[]) {
  const names: string[] = [];
  const bundles = new Set<string>();
  for (const item of items) {
    if (item.bookedBundleName) {
      if (!bundles.has(item.bookedBundleName)) names.push(`Paquete ${item.bookedBundleName}`);
      bundles.add(item.bookedBundleName);
    } else names.push(item.bookedServiceName);
  }
  return withExtras(names.join(" + "), items.flatMap((item) => storedExtras(item.extras)));
}

/**
 * Takes one service out of a visit (spec NAIL-702): its specialist is free at once, the visit
 * keeps the others with their times and booked prices. Refused when it would leave the client
 * waiting between the services that stay (then "Reprogramar" is the way).
 */
export async function removeAppointmentItem(input: { appointmentId: string; itemId: string; actor: StaffActor & { name?: string } }) {
  const updated = await withSerializableRetry(async (tx) => {
    const current = await tx.appointment.findUnique({ where: { id: input.appointmentId }, include: appointmentInclude });
    if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
    if (!["PENDING", "CONFIRMED", "CHECKED_IN", "IN_SERVICE"].includes(current.status)) {
      throw new AppError("Solo se pueden cambiar citas que no han terminado.", 409, "REMOVE_NOT_ALLOWED");
    }
    const target = current.items.find((item) => item.id === input.itemId);
    if (!target) throw new AppError("Ese servicio ya no está en la cita.", 404, "ITEM_NOT_FOUND");
    if (input.actor.role === "TECHNICIAN" && current.items.some((item) => item.technicianId !== input.actor.technicianId)) {
      throw new AppError("Solo puedes cambiar visitas atendidas completamente por ti.", 403, "FORBIDDEN");
    }
    const rest = current.items.filter((item) => item.id !== input.itemId).sort((left, right) => left.position - right.position);
    if (!rest.length) throw new AppError("Es el único servicio de la cita: cancela la cita en su lugar.", 409, "LAST_ITEM");
    if (!partsAreContinuous(rest.map((item) => ({ startAt: item.startAt, endAt: item.endAt })))) {
      throw new AppError("Quitar este servicio dejaría a la clienta esperando entre los otros. Usa Reprogramar.", 409, "REMOVE_LEAVES_GAP");
    }
    await tx.appointmentItem.delete({ where: { id: target.id } });
    const startAt = new Date(Math.min(...rest.map((item) => item.startAt.getTime())));
    const endAt = new Date(Math.max(...rest.map((item) => item.endAt.getTime())));
    const { total, columns: discount, note: discountNote } = repriced(current, rest);
    // A deposit not yet paid never asks for more than the visit now costs.
    await tx.payment.updateMany({ where: { appointmentId: current.id, status: "PENDING", amountCents: { gt: total } }, data: { amountCents: total } });
    const primary = rest[0];
    return tx.appointment.update({
      where: { id: current.id },
      data: {
        serviceId: primary.serviceId,
        technicianId: primary.technicianId,
        bookedServiceName: bookedVisitName(rest),
        bookedServiceCategory: primary.bookedServiceCategory,
        bookedPriceCents: total,
        ...discount,
        bookedDepositCents: Math.min(current.bookedDepositCents, total),
        bookedDurationMinutes: Math.round((endAt.getTime() - startAt.getTime()) / 60_000),
        startAt,
        endAt,
        statusHistory: {
          create: {
            fromStatus: current.status,
            toStatus: current.status,
            actorStaffId: input.actor.id,
            reason: `Se quitó ${withExtras(target.bookedServiceName, storedExtras(target.extras))} de la visita.${discountNote}`,
          },
        },
      },
      include: appointmentInclude,
    });
  });
  const settings = await getSalonSettings();
  await enqueueAppointmentNotification("BOOKING_RESCHEDULED", updated, settings).catch((error) =>
    console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: updated.id, error }),
  );
  await afterResponse(() => fillWaitlistGaps([localToday(settings.timezone, updated.startAt)]));
  return updated;
}

export type MoveCollision = {
  appointmentId: string;
  itemId: string;
  customerName: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  technicianName: string;
  /** Someone free who offers that service at that time: the next visit can go to her. */
  reassignTo: { id: string; name: string } | null;
};

/**
 * Checks a move without saving it (spec NAIL-703 "Llegó tarde" and drag-and-drop NAIL-902):
 * the reason it can't happen, and the next visits it would run into, each with a specialist
 * who is free to take it over.
 */
export async function previewAppointmentMove(input: { appointmentId: string; items: VisitPlanRequestItem[]; actor: StaffActor }) {
  const current = await db.appointment.findUnique({ where: { id: input.appointmentId }, include: appointmentInclude });
  if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
  let problem: { message: string; code: string } | null = null;
  let plan: { startAt: Date; endAt: Date; items: { technician: { id: string }; startAt: Date; blockedUntil: Date; service: { id: string } }[] } | null = null;
  try {
    plan = await db.$transaction(async (tx) => assertBookableVisitPlan(tx, { items: await keepExtras(tx, current.items, input.items), excludeAppointmentId: current.id, allowInactiveService: true, staff: true }));
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    problem = { message: error.message, code: error.code };
  }
  // The visits it would run into, for each moved service (also when the check above failed).
  const collisions: MoveCollision[] = [];
  const settings = await getSalonSettings();
  const withExtrasKept = await keepExtras(db, current.items, input.items).catch(() => input.items.map((item) => ({ ...item, extras: [] as ExtraSnapshot[] })));
  for (const item of withExtrasKept) {
    const service = current.items.find((existing) => existing.serviceId === item.serviceId);
    if (!service) continue;
    const startAt = new Date(item.startAt);
    const technician = await db.technician.findUnique({ where: { id: item.technicianId }, include: { services: { where: { serviceId: item.serviceId }, select: { durationMinutes: true } } } });
    const extraMinutes = (item.extras ?? []).reduce((sum, extra) => sum + extra.minutes, 0);
    const duration = (technician?.services[0]?.durationMinutes ?? service.bookedDurationMinutes - service.extrasMinutes) + extraMinutes;
    const blockedUntil = new Date(startAt.getTime() + (duration + service.bufferMinutes) * 60_000);
    const hits = await db.appointmentItem.findMany({
      where: { technicianId: item.technicianId, blocksSchedule: true, appointmentId: { not: current.id }, startAt: { lt: blockedUntil }, blockedUntil: { gt: startAt } },
      include: { appointment: { include: { customer: true } }, technician: true },
      orderBy: { startAt: "asc" },
    });
    for (const hit of hits) {
      if (collisions.some((known) => known.itemId === hit.id)) continue;
      // Who else offers this service, works then and is free (her other visits and time off).
      const others = await db.technician.findMany({
        where: { active: true, id: { not: hit.technicianId }, services: { some: { serviceId: hit.serviceId } } },
        include: { schedules: true, timeOff: { where: { active: true, startAt: { lt: hit.blockedUntil ?? hit.endAt }, endAt: { gt: hit.startAt } } } },
        orderBy: { name: "asc" },
      });
      let reassignTo: MoveCollision["reassignTo"] = null;
      for (const other of others) {
        if (other.timeOff.length) continue;
        const local = new Intl.DateTimeFormat("en-US", { timeZone: settings.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(hit.startAt);
        const minutes = Number(local.find((part) => part.type === "hour")?.value) * 60 + Number(local.find((part) => part.type === "minute")?.value);
        const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(local.find((part) => part.type === "weekday")?.value ?? "");
        const length = Math.round(((hit.blockedUntil ?? hit.endAt).getTime() - hit.startAt.getTime()) / 60_000);
        if (!other.schedules.some((window) => window.dayOfWeek === weekday && window.startMinutes <= minutes && minutes + length <= window.endMinutes)) continue;
        const busy = await db.appointmentItem.count({ where: { technicianId: other.id, blocksSchedule: true, startAt: { lt: hit.blockedUntil ?? hit.endAt }, blockedUntil: { gt: hit.startAt } } });
        if (busy) continue;
        const moving = input.items.some((mine) => mine.technicianId === other.id && new Date(mine.startAt) < (hit.blockedUntil ?? hit.endAt) && new Date(new Date(mine.startAt).getTime() + duration * 60_000) > hit.startAt);
        if (moving) continue;
        reassignTo = { id: other.id, name: other.name };
        break;
      }
      collisions.push({
        appointmentId: hit.appointmentId,
        itemId: hit.id,
        customerName: hit.appointment.customer.name,
        serviceName: hit.bookedServiceName,
        startAt: hit.startAt.toISOString(),
        endAt: hit.endAt.toISOString(),
        technicianName: hit.technician.name,
        reassignTo,
      });
    }
  }
  // NAIL-703 "Trim": a shorter service of the same category that would end before the next visit.
  // 1.15 also: dropping the service's extras (Diseño, Cristales…) when that alone makes it fit.
  const trims: { itemId: string; serviceId: string; serviceName: string; durationMinutes: number; priceCents: number; dropExtraIds?: string[] }[] = [];
  if (collisions.length) {
    for (const item of input.items) {
      const own = current.items.find((existing) => existing.serviceId === item.serviceId);
      if (!own) continue;
      const startAt = new Date(item.startAt).getTime();
      const next = await db.appointmentItem.findFirst({
        where: { technicianId: item.technicianId, blocksSchedule: true, appointmentId: { not: current.id }, startAt: { gt: new Date(startAt) } },
        orderBy: { startAt: "asc" },
        select: { startAt: true },
      });
      const hit = collisions.some((collision) => next && collision.startAt === next.startAt.toISOString());
      if (!next || !hit) continue;
      const room = Math.floor((next.startAt.getTime() - startAt) / 60_000);
      const ownExtras = storedExtras(own.extras).filter((extra) => !extra.wholeVisit);
      if (ownExtras.length) {
        const technician = await db.technician.findUnique({ where: { id: item.technicianId }, include: { services: { where: { serviceId: item.serviceId }, select: { durationMinutes: true } } } });
        const base = technician?.services[0]?.durationMinutes ?? own.bookedDurationMinutes - own.extrasMinutes;
        const kept = storedExtras(own.extras).filter((extra) => extra.wholeVisit);
        const minutes = base + kept.reduce((sum, extra) => sum + extra.minutes, 0);
        if (minutes + own.bufferMinutes <= room) {
          trims.push({
            itemId: own.id,
            serviceId: own.serviceId,
            serviceName: `${own.bookedServiceName} sin ${ownExtras.map((extra) => extra.name).join(" ni ")}`,
            durationMinutes: minutes,
            priceCents: own.bookedPriceCents + kept.reduce((sum, extra) => sum + extra.priceCents, 0),
            dropExtraIds: ownExtras.map((extra) => extra.id),
          });
        }
      }
      if (own.bookedBundleName) continue;
      const category = await db.service.findUnique({ where: { id: item.serviceId }, select: { categoryId: true, subcategoryId: true } });
      const options = await db.service.findMany({
        where: { categoryId: category?.categoryId, active: true, archivedAt: null, id: { not: item.serviceId }, technicians: { some: { technicianId: item.technicianId } } },
        include: { technicians: { where: { technicianId: item.technicianId }, select: { durationMinutes: true } } },
      });
      const fitting = options
        .map((service) => ({ service, minutes: service.technicians[0]?.durationMinutes ?? service.durationMinutes }))
        .filter(({ service, minutes }) => minutes < own.bookedDurationMinutes && minutes + service.bufferMinutes <= room)
        // Closest first: the same kind of service (subcategory), then the least trimmed.
        .sort((left, right) => Number(right.service.subcategoryId === category?.subcategoryId) - Number(left.service.subcategoryId === category?.subcategoryId) || right.minutes - left.minutes)
        .slice(0, 2);
      for (const { service, minutes } of fitting) trims.push({ itemId: own.id, serviceId: service.id, serviceName: service.name, durationMinutes: minutes, priceCents: service.priceCents });
    }
  }
  return {
    ok: !problem && !collisions.length,
    problem: problem && collisions.length && problem.code === "SLOT_TAKEN" ? null : problem,
    collisions,
    trims,
    endAt: plan ? plan.endAt.toISOString() : null,
  };
}

/**
 * NAIL-703 "Trim": a late client's service changes to a shorter one of the same category (for
 * example Spa → Express) so the visit ends before the next one, and the visit moves. Only for a
 * service not booked in a bundle; the new service is charged at its menu price.
 */
export async function swapServiceAndMove(input: { appointmentId: string; itemId: string; serviceId: string; items: VisitPlanRequestItem[]; actor: StaffActor }) {
  const updated = await (async () => {
    try {
      return await withSerializableRetry(async (tx) => {
        const current = await tx.appointment.findUnique({ where: { id: input.appointmentId }, include: appointmentInclude });
        if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
        if (!["PENDING", "CONFIRMED", "CHECKED_IN"].includes(current.status)) {
          throw new AppError("Solo se pueden cambiar citas pendientes, confirmadas o recién llegadas.", 409, "RESCHEDULE_NOT_ALLOWED");
        }
        const target = current.items.find((item) => item.id === input.itemId);
        if (!target) throw new AppError("Ese servicio ya no está en la cita.", 404, "ITEM_NOT_FOUND");
        if (target.bookedBundleName) throw new AppError("Ese servicio es parte de un paquete: no se puede cambiar aquí.", 409, "SWAP_BUNDLE");
        const [from, to] = await Promise.all([
          tx.service.findUnique({ where: { id: target.serviceId }, select: { categoryId: true } }),
          tx.service.findUnique({ where: { id: input.serviceId }, select: { id: true, name: true, categoryId: true, priceCents: true, active: true, archivedAt: true } }),
        ]);
        if (!to || !to.active || to.archivedAt || to.categoryId !== from?.categoryId) {
          throw new AppError("Elige un servicio de la misma categoría.", 400, "SWAP_INVALID_SERVICE");
        }
        const requested = [...input.items].sort((a, b) => a.position - b.position);
        const existing = [...current.items].sort((a, b) => a.position - b.position);
        const others = existing.filter((item) => item.id !== target.id);
        const sameOthers = requested.length === existing.length && others.every((item) => requested.find((entry) => entry.position === item.position)?.serviceId === item.serviceId);
        const swapped = requested.find((entry) => entry.position === target.position);
        if (!sameOthers || swapped?.serviceId !== to.id) throw new AppError("Solo puede cambiar el servicio elegido.", 409, "RESCHEDULE_SERVICE_CHANGE_NOT_ALLOWED");
        // The other services keep their extras; the swapped one keeps only whole-visit ones (a drink).
        const withKept = await keepExtras(tx, existing, requested.map((item) => ({ ...item, extraIds: undefined })), (item, extra) => item.position === target.position && !extra.wholeVisit);
        const plan = await assertBookableVisitPlan(tx, { items: withKept, excludeAppointmentId: current.id, allowInactiveService: true, lock: true, staff: true });
        const byPosition = new Map(existing.map((item) => [item.position, item]));
        const rows = plan.items.map((item) => {
          const snapshot = byPosition.get(item.position)!;
          const isSwap = item.position === target.position;
          return {
            position: item.position,
            serviceId: item.service.id,
            technicianId: item.technician.id,
            startAt: item.startAt,
            endAt: item.endAt,
            bookedServiceName: isSwap ? to.name : snapshot.bookedServiceName,
            bookedServiceCategory: isSwap ? item.categoryName : snapshot.bookedServiceCategory,
            bookedBundleName: snapshot.bookedBundleName,
            bookedPriceCents: isSwap ? to.priceCents : snapshot.bookedPriceCents,
            bookedDurationMinutes: item.durationMinutes,
            bookedDepositCents: isSwap ? Math.min(snapshot.bookedDepositCents, to.priceCents) : snapshot.bookedDepositCents,
            bufferMinutes: item.bufferMinutes,
            blocksSchedule: true,
            extraIds: item.extras.map((extra) => extra.id),
            extras: item.extras.length ? item.extras : undefined,
            extrasPriceCents: item.extrasPriceCents,
            extrasMinutes: item.extrasMinutes,
          };
        });
        const { total, columns: discount, note: discountNote } = repriced(current, rows);
        await tx.payment.updateMany({ where: { appointmentId: current.id, status: "PENDING", amountCents: { gt: total } }, data: { amountCents: total } });
        const primary = plan.items[0];
        return tx.appointment.update({
          where: { id: current.id },
          data: {
            serviceId: primary.service.id,
            technicianId: primary.technician.id,
            startAt: plan.startAt,
            endAt: plan.endAt,
            bookedDurationMinutes: plan.visitDurationMinutes,
            bookedServiceName: bookedVisitName(rows),
            bookedPriceCents: total,
            ...discount,
            bookedDepositCents: Math.min(current.bookedDepositCents, total),
            items: { deleteMany: {}, create: rows },
            statusHistory: {
              create: {
                fromStatus: current.status,
                toStatus: current.status,
                actorStaffId: input.actor.id,
                reason: `Llegó tarde: ${target.bookedServiceName} cambió a ${to.name}.${discountNote}`,
              },
            },
          },
          include: appointmentInclude,
        });
      });
    } catch (error) {
      if (isAppointmentOverlapError(error)) throw new AppError("Ese horario acaba de ocuparse. Selecciona otro.", 409, "SLOT_TAKEN");
      throw error;
    }
  })();
  const settings = await getSalonSettings();
  await enqueueAppointmentNotification("BOOKING_RESCHEDULED", updated, settings).catch((error) =>
    console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: updated.id, error }),
  );
  await afterResponse(() => processNotificationOutbox(5));
  return updated;
}
