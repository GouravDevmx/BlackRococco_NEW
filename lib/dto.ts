import { storedExtras } from "./booking/extras";
import { storedRule } from "./booking/discounts";
import { localToday } from "./timezone";
import type { Prisma, Role, SalonSettings } from "@prisma/client";
import { maskedPhone } from "./phone";
import { allowedNextStatuses, canCustomerCancel } from "./status-policy";

export const appointmentInclude = {
  customer: true,
  technician: true,
  items: { orderBy: { position: "asc" as const }, include: { technician: true } },
  payments: { orderBy: { createdAt: "desc" as const } },
  statusHistory: { orderBy: { createdAt: "desc" as const }, take: 20 },
  review: { select: { id: true } },
} satisfies Prisma.AppointmentInclude;

const DEFAULT_TIMEZONE = "America/Mexico_City";

export type AppointmentRecord = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

function itemDtos(appointment: AppointmentRecord, staff = false) {
  return appointment.items.map((item) => ({
    id: item.id,
    position: item.position,
    startAt: item.startAt.toISOString(),
    endAt: item.endAt.toISOString(),
    /** 1.12: cleanup after the service, for staff only: the client never sees it. */
    ...(staff ? { bufferMinutes: item.bufferMinutes, blockedUntil: (item.blockedUntil ?? item.endAt).toISOString() } : {}),
    service: {
      id: item.serviceId,
      name: item.bookedServiceName,
      category: item.bookedServiceCategory,
      durationMinutes: item.bookedDurationMinutes,
      priceCents: item.bookedPriceCents,
      depositCents: item.bookedDepositCents,
      bundleName: item.bookedBundleName,
      /** 1.15: extras done with it, as sold (their price is on top of priceCents). */
      extras: storedExtras(item.extras).map(({ id, name, priceCents, minutes, wholeVisit }) => ({ id, name, priceCents, minutes, wholeVisit: wholeVisit ?? false })),
      extrasPriceCents: item.extrasPriceCents,
    },
    technician: { id: item.technicianId, name: item.technician.name },
  }));
}

/** Who does the visit: one name, or "Rebeca y Paola" when two specialists share it. */
function teamName(items: { technician: { name: string } }[]) {
  const names = [...new Set(items.map((item) => item.technician.name))];
  if (names.length <= 1) return names[0] ?? "Equipo del salón";
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

function serviceSummary(appointment: AppointmentRecord) {
  return {
    name: appointment.bookedServiceName,
    category: appointment.bookedServiceCategory,
    durationMinutes: appointment.bookedDurationMinutes,
    priceCents: appointment.bookedPriceCents,
    depositCents: appointment.bookedDepositCents,
  };
}

export function publicAppointmentDto(appointment: AppointmentRecord, settings: SalonSettings, now = new Date()) {
  const items = itemDtos(appointment);
  const awaitingDeposit = appointment.status === "PENDING" && appointment.paymentStatus === "PENDING";
  return {
    reference: appointment.reference,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    totalPriceCents: appointment.bookedPriceCents,
    totalDepositCents: appointment.bookedDepositCents,
    /** 1.26: already taken off totalPriceCents. */
    discount: appointment.discountCents > 0
      ? { cents: appointment.discountCents, label: storedRule(appointment.discountRule)?.publicLabel.es ?? "Descuento", labelEn: storedRule(appointment.discountRule)?.publicLabel.en ?? "Discount" }
      : null,
    /** 1.17: confirmed with the anticipo she already left (nothing to pay now). */
    coveredByAnticipo: appointment.coveredByAnticipo,
    /** The client still has to transfer the deposit, before paymentDueAt. */
    depositDue: Boolean(awaitingDeposit && (!appointment.paymentExpiresAt || appointment.paymentExpiresAt > now)),
    paymentDueAt: awaitingDeposit ? appointment.paymentExpiresAt?.toISOString() ?? null : null,
    serverNow: now.toISOString(),
    service: serviceSummary(appointment),
    technician: { name: teamName(items) },
    items,
    customer: {
      name: appointment.customer.name,
      maskedPhone: maskedPhone(appointment.customer.phoneE164 || appointment.customer.phone),
    },
    notes: appointment.notes,
    cancellationReason: appointment.cancellationReason,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    canCancel: canCustomerCancel(appointment.status, appointment.startAt, settings.cancellationCutoffHours, now),
    /** 1.18: after the visit she can leave one review from this page. */
    canReview: appointment.status === "COMPLETED" && !appointment.review && settings.reviewsOpen,
    googleReviewsUrl: settings.googleReviewsUrl,
    cancellationCutoffHours: settings.cancellationCutoffHours,
    manualPaymentInstructions: settings.manualPaymentInstructions,
    salon: {
      name: settings.name,
      address: settings.address,
      phone: settings.phone,
      whatsapp: settings.whatsapp,
      timezone: settings.timezone,
      locale: settings.locale,
      currency: settings.currency,
    },
  };
}

/** The visit's discount for the team, with a flag when the visit was moved off the discount's days. */
function staffDiscount(appointment: AppointmentRecord, timezone: string) {
  if (appointment.discountCents <= 0) return null;
  const rule = storedRule(appointment.discountRule);
  const day = localToday(timezone, appointment.startAt);
  return {
    cents: appointment.discountCents,
    source: appointment.discountSource,
    label: appointment.discountLabel ?? "Descuento",
    outOfDates: Boolean((rule?.from && day < rule.from) || (rule?.until && day > rule.until)),
  };
}

export function adminAppointmentDto(appointment: AppointmentRecord, viewer: { role: Role; technicianId?: string | null }, timezone = DEFAULT_TIMEZONE) {
  const payment = appointment.payments[0] ?? null;
  const items = itemDtos(appointment, true);
  const nextStatuses = allowedNextStatuses(appointment.status, viewer.role).filter((status) =>
    !(
      viewer.role === "TECHNICIAN" &&
      status === "COMPLETED" &&
      appointment.items.some((item) => item.technicianId !== viewer.technicianId)
    ),
  );
  return {
    id: appointment.id,
    reference: appointment.reference,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    paymentExpiresAt: appointment.paymentExpiresAt?.toISOString() ?? null,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    customer: {
      id: appointment.customer.id,
      name: appointment.customer.name,
      phone: appointment.customer.phoneDisplay || appointment.customer.phone,
      phoneE164: appointment.customer.phoneE164,
      email: appointment.customer.email,
      allergies: appointment.customer.allergies,
      birthMonth: appointment.customer.birthMonth,
      birthDay: appointment.customer.birthDay,
      registered: Boolean(appointment.customer.registeredAt),
      /** 1.17: her anticipo (yes/no) and the optional profile the team keeps. */
      anticipoPaid: appointment.customer.anticipoPaid,
      anticipoCents: appointment.customer.anticipoCents,
      favoriteDrink: appointment.customer.favoriteDrink,
      nailShape: appointment.customer.nailShape,
      nailLength: appointment.customer.nailLength,
      favoriteColors: appointment.customer.favoriteColors,
      styleNotes: appointment.customer.styleNotes,
    },
    coveredByAnticipo: appointment.coveredByAnticipo,
    discount: staffDiscount(appointment, timezone),
    service: { id: appointment.serviceId, ...serviceSummary(appointment) },
    technician: {
      id: appointment.technician.id,
      name: teamName(items),
    },
    items,
    notes: appointment.notes,
    cancellationReason: appointment.cancellationReason,
    cancellationSource: appointment.cancellationSource,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    payment: payment
      ? {
          id: payment.id,
          amountCents: payment.amountCents,
          method: payment.method,
          status: payment.status,
          refundedAt: payment.refundedAt?.toISOString() ?? null,
        }
      : null,
    allowedNextStatuses: nextStatuses,
    history: appointment.statusHistory.map((entry) => ({
      fromStatus: entry.fromStatus,
      toStatus: entry.toStatus,
      actorLabel: entry.actorLabel,
      reason: entry.reason,
      createdAt: entry.createdAt.toISOString(),
    })),
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
  };
}
