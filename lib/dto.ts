import { Prisma, type AppointmentStatus, type Role, type SalonSettings } from "@prisma/client";
import { canCustomerCancel, allowedNextStatuses } from "./status-policy";
import { maskedPhone } from "./phone";

export const appointmentInclude = {
  customer: { include: { drinkOption: { select: { name: true } } } },
  photos: { orderBy: { createdAt: "asc" as const } },
  service: true,
  technician: true,
  items: {
    orderBy: { position: "asc" as const },
    include: { service: true, technician: true },
  },
  payments: { orderBy: { createdAt: "desc" as const } },
  statusHistory: { orderBy: { createdAt: "desc" as const }, take: 20 },
} satisfies Prisma.AppointmentInclude;

export type AppointmentRecord = Prisma.AppointmentGetPayload<{
  include: typeof appointmentInclude;
}>;

function latestPayment(appointment: AppointmentRecord) {
  return appointment.payments[0] ?? null;
}

function itemDtos(appointment: AppointmentRecord) {
  if (appointment.items.length) {
    return appointment.items.map((item) => ({
      id: item.id,
      position: item.position,
      startAt: item.startAt.toISOString(),
      endAt: item.endAt.toISOString(),
      service: {
        id: item.serviceId,
        name: item.bookedServiceName,
        category: item.bookedServiceCategory,
        durationMinutes: item.bookedDurationMinutes,
        priceCents: item.bookedPriceCents,
        depositCents: item.bookedDepositCents,
      },
      technician: { id: item.technicianId, name: item.technician.name },
    }));
  }
  return [
    {
      id: `legacy:${appointment.id}`,
      position: 0,
      startAt: appointment.startAt.toISOString(),
      endAt: appointment.endAt.toISOString(),
      service: {
        id: appointment.serviceId,
        name: appointment.bookedServiceName,
        category: appointment.bookedServiceCategory,
        durationMinutes: appointment.bookedDurationMinutes,
        priceCents: appointment.bookedPriceCents,
        depositCents: appointment.bookedDepositCents,
      },
      technician: { id: appointment.technicianId, name: appointment.technician.name },
    },
  ];
}

/**
 * What the client may do about the deposit at `now`, by the server clock.
 * Mirrors the retry rule in booking-service (paymentCanBeInitialized).
 */
function paymentActionsFor(
  appointment: AppointmentRecord,
  payment: AppointmentRecord["payments"][number] | null,
  now: Date,
) {
  const open =
    appointment.status === "PENDING" &&
    appointment.bookedDepositCents > 0 &&
    (!appointment.paymentExpiresAt || appointment.paymentExpiresAt > now);
  return {
    canPay: Boolean(open && appointment.paymentStatus === "PENDING" && payment?.checkoutUrl),
    canRetry: Boolean(open && appointment.paymentStatus === "FAILED" && payment && payment.provider !== "manual"),
    preparing: Boolean(open && appointment.paymentStatus === "PENDING" && payment && payment.provider !== "manual" && !payment.checkoutUrl),
    manual: Boolean(open && payment?.provider === "manual" && appointment.paymentStatus === "PENDING"),
  };
}

export function publicAppointmentDto(
  appointment: AppointmentRecord,
  settings: SalonSettings,
  now = new Date(),
) {
  const payment = latestPayment(appointment);
  const items = itemDtos(appointment);
  return {
    reference: appointment.reference,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    layout: appointment.layout,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    totalPriceCents: appointment.bookedPriceCents,
    discountCents: appointment.discountCents,
    planDiscountCents: appointment.planDiscountCents,
    loyaltyDiscountCents: appointment.loyaltyDiscountCents,
    couponDiscountCents: appointment.couponDiscountCents,
    netPriceCents: Math.max(0, appointment.bookedPriceCents - appointment.discountCents),
    totalDepositCents: appointment.bookedDepositCents,
    paymentDueAt: appointment.status === "PENDING" && appointment.paymentStatus !== "PAID" ? appointment.paymentExpiresAt?.toISOString() ?? null : null,
    // The server decides which payment actions exist right now; the page only shows them.
    paymentActions: paymentActionsFor(appointment, payment, now),
    serverNow: now.toISOString(),
    loyaltyPointsRedeemed: appointment.loyaltyPointsRedeemed,
    service: {
      name: appointment.bookedServiceName,
      category: appointment.bookedServiceCategory,
      durationMinutes: appointment.bookedDurationMinutes,
      priceCents: appointment.bookedPriceCents,
      depositCents: appointment.bookedDepositCents,
    },
    technician: {
      name: items.length === 1 ? items[0].technician.name : "Equipo del salón",
    },
    items,
    customer: {
      name: appointment.customer.name,
      maskedPhone: appointment.customer.phoneE164
        ? maskedPhone(appointment.customer.phoneE164)
        : maskedPhone(appointment.customer.phone),
    },
    notes: appointment.notes,
    referenceImageUrl: appointment.referenceImageUrl,
    cancellationReason: appointment.cancellationReason,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    canCancel: canCustomerCancel(
      appointment.status,
      appointment.startAt,
      settings.cancellationCutoffHours,
      now,
    ),
    cancellationCutoffHours: settings.cancellationCutoffHours,
    checkoutUrl: payment?.checkoutUrl ?? null,
    paymentProvider: payment?.provider ?? null,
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

export function adminAppointmentDto(appointment: AppointmentRecord, viewer: { role: Role; technicianId?: string | null }) {
  const payment = latestPayment(appointment);
  const items = itemDtos(appointment);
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
    layout: appointment.layout,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    customer: {
      id: appointment.customer.id,
      name: appointment.customer.name,
      phone: appointment.customer.phoneDisplay || appointment.customer.phone,
      phoneE164: appointment.customer.phoneE164,
      email: appointment.customer.email,
      allergies: appointment.customer.allergies,
      drink: appointment.customer.drinkOption?.name ?? null,
      birthMonth: appointment.customer.birthMonth,
      birthDay: appointment.customer.birthDay,
      registered: Boolean(appointment.customer.registeredAt),
    },
    photos: appointment.photos.map((photo) => ({ id: photo.id, imageUrl: photo.imageUrl, caption: photo.caption, createdAt: photo.createdAt.toISOString() })),
    service: {
      id: appointment.service.id,
      name: appointment.bookedServiceName,
      category: appointment.bookedServiceCategory,
      durationMinutes: appointment.bookedDurationMinutes,
      priceCents: appointment.bookedPriceCents,
      depositCents: appointment.bookedDepositCents,
    },
    technician: {
      id: appointment.technician.id,
      name: items.length === 1 ? items[0].technician.name : "Equipo del salón",
    },
    items,
    totals: {
      priceCents: appointment.bookedPriceCents,
      discountCents: appointment.discountCents,
      planDiscountCents: appointment.planDiscountCents,
      loyaltyDiscountCents: appointment.loyaltyDiscountCents,
      netPriceCents: Math.max(0, appointment.bookedPriceCents - appointment.discountCents),
      depositCents: appointment.bookedDepositCents,
      durationMinutes: appointment.bookedDurationMinutes,
    },
    loyaltyPointsRedeemed: appointment.loyaltyPointsRedeemed,
    loyaltyPointsEarned: appointment.loyaltyPointsEarned,
    notes: appointment.notes,
    referenceImageUrl: appointment.referenceImageUrl,
    cancellationReason: appointment.cancellationReason,
    cancellationSource: appointment.cancellationSource,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    payment: payment
      ? {
          id: payment.id,
          provider: payment.provider,
          amountCents: payment.amountCents,
          method: payment.method,
          status: payment.status,
          providerStatus: payment.providerStatus,
          checkoutUrl: payment.checkoutUrl,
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

export const statusLabels: Record<AppointmentStatus, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmada",
  CHECKED_IN: "Registrada",
  IN_SERVICE: "En servicio",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No se presentó",
};
