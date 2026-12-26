import type { Prisma, Role, SalonSettings } from "@prisma/client";
import { maskedPhone } from "./phone";
import { allowedNextStatuses, canCustomerCancel } from "./status-policy";

export const appointmentInclude = {
  customer: true,
  technician: true,
  items: { orderBy: { position: "asc" as const }, include: { technician: true } },
  payments: { orderBy: { createdAt: "desc" as const } },
  statusHistory: { orderBy: { createdAt: "desc" as const }, take: 20 },
} satisfies Prisma.AppointmentInclude;

export type AppointmentRecord = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

function itemDtos(appointment: AppointmentRecord) {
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
    /** The client still has to transfer the deposit, before paymentDueAt. */
    depositDue: Boolean(awaitingDeposit && (!appointment.paymentExpiresAt || appointment.paymentExpiresAt > now)),
    paymentDueAt: awaitingDeposit ? appointment.paymentExpiresAt?.toISOString() ?? null : null,
    serverNow: now.toISOString(),
    service: serviceSummary(appointment),
    technician: { name: items.length === 1 ? items[0].technician.name : "Equipo del salón" },
    items,
    customer: {
      name: appointment.customer.name,
      maskedPhone: maskedPhone(appointment.customer.phoneE164 || appointment.customer.phone),
    },
    notes: appointment.notes,
    cancellationReason: appointment.cancellationReason,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    canCancel: canCustomerCancel(appointment.status, appointment.startAt, settings.cancellationCutoffHours, now),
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

export function adminAppointmentDto(appointment: AppointmentRecord, viewer: { role: Role; technicianId?: string | null }) {
  const payment = appointment.payments[0] ?? null;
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
    },
    service: { id: appointment.serviceId, ...serviceSummary(appointment) },
    technician: {
      id: appointment.technician.id,
      name: items.length === 1 ? items[0].technician.name : "Equipo del salón",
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
