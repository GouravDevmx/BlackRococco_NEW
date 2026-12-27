import { afterResponse } from "../after-response";
import type { AppointmentStatus, Role } from "@prisma/client";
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
  const reference = referenceInput.trim().toUpperCase();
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

type StaffActor = { id: string; role: Role; technicianId?: string | null };

async function cancelCore(input: {
  appointmentId: string;
  source: "CUSTOMER" | "STAFF";
  reason: string;
  actor?: StaffActor;
  enforceCustomerCutoff: boolean;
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

    const paidPayment = appointment.payments.find((payment) => payment.status === "PAID") ?? null;
    const hasPendingPayment = appointment.payments.some((payment) => payment.status === "PENDING");
    await tx.appointment.update({
      where: { id: appointment.id },
      data: {
        status: "CANCELLED",
        paymentStatus: paidPayment
          ? "REFUND_PENDING"
          : hasPendingPayment
            ? "FAILED"
            : appointment.paymentStatus,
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
    // A paid deposit waits as REFUND_PENDING until management returns the money.
    if (paidPayment) {
      await tx.payment.update({ where: { id: paidPayment.id }, data: { status: "REFUND_PENDING" } });
    } else if (hasPendingPayment) {
      await tx.payment.updateMany({
        where: { appointmentId: appointment.id, status: "PENDING" },
        data: { status: "FAILED" },
      });
    }
    return appointment.id;
  });

  const appointment = await db.appointment.findUnique({ where: { id: result }, include: appointmentInclude });
  if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");

  await enqueueAppointmentNotification("BOOKING_CANCELLED", appointment, settings).catch((error) =>
    console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: appointment.id, error }),
  );
  await afterResponse(() => processNotificationOutbox(5));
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
}) {
  return cancelCore({
    appointmentId: input.appointmentId,
    source: "STAFF",
    reason: input.reason.trim() || "Cancelada por el salón.",
    actor: input.actor,
    enforceCustomerCutoff: false,
  });
}

export async function changeAppointmentStatus(input: {
  appointmentId: string;
  nextStatus: AppointmentStatus;
  reason?: string;
  actor: StaffActor;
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
  const appointment = await withSerializableRetry(async (tx) => {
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
    return tx.appointment.update({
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
  });

  const settings = await getSalonSettings();
  await enqueueAppointmentNotification("PAYMENT_RECEIVED", appointment, settings).catch(() => undefined);
  await afterResponse(() => processNotificationOutbox(5));
  return appointment;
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
  const updated = await (async () => {
    try {
      return await withSerializableRetry(async (tx) => {
        const current = await tx.appointment.findUnique({
          where: { id: input.appointmentId },
          include: appointmentInclude,
        });
        if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
        if (!["PENDING", "CONFIRMED"].includes(current.status)) {
          throw new AppError(
            "Solo se pueden reprogramar citas pendientes o confirmadas.",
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

        const plan = await assertBookableVisitPlan(tx, {
          items: requestedItems,
          excludeAppointmentId: current.id,
          allowInactiveService: true,
          lock: true,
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
          if (snapshot.bookedDurationMinutes !== item.service.durationMinutes) {
            throw new AppError(
              `La duración de ${snapshot.bookedServiceName} cambió desde la reserva. Cancela y crea una visita nueva para recalcularla correctamente.`,
              409,
              "SERVICE_DURATION_CHANGED",
            );
          }
        }
        const primary = plan.items[0];
        return tx.appointment.update({
          where: { id: current.id },
          data: {
            serviceId: primary.service.id,
            technicianId: primary.technician.id,
            startAt: plan.startAt,
            endAt: plan.endAt,
            bookedDurationMinutes: plan.visitDurationMinutes,
            items: {
              deleteMany: {},
              create: plan.items.map((item) => {
                const snapshot = existingByService.get(item.service.id);
                return {
                  position: item.position,
                  serviceId: item.service.id,
                  technicianId: item.technician.id,
                  startAt: item.startAt,
                  endAt: item.endAt,
                  bookedServiceName: snapshot?.bookedServiceName ?? item.service.name,
                  bookedServiceCategory: snapshot?.bookedServiceCategory ?? item.categoryName,
                  bookedPriceCents: snapshot!.bookedPriceCents,
                  bookedDurationMinutes: snapshot!.bookedDurationMinutes,
                  bookedDepositCents: snapshot!.bookedDepositCents,
                  blocksSchedule: true,
                };
              }),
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
  await afterResponse(() => processNotificationOutbox(5));
  return updated;
}
