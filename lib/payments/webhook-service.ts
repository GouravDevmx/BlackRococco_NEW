import type { PaymentStatus } from "@prisma/client";
import { db } from "../db";
import { appointmentInclude } from "../dto";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import { withSerializableRetry } from "../transaction";
import {
  enqueueAppointmentNotification,
  processNotificationOutbox,
} from "../notifications/service";
import { syncConfirmedAppointment } from "../calendar/service";
import { type ProviderPayment, refundProviderPayment } from "./provider";

function nextPaymentStatus(input: {
  current: PaymentStatus;
  incoming: ProviderPayment["status"];
  appointmentCancelled: boolean;
}): PaymentStatus {
  if (input.current === "REFUNDED") return "REFUNDED";
  if (input.incoming === "REFUNDED") return "REFUNDED";
  if (input.current === "REFUND_PENDING") return "REFUND_PENDING";
  if (input.appointmentCancelled && input.incoming === "PAID") return "REFUND_PENDING";
  // Provider notifications may arrive out of order. Never downgrade a settled payment.
  if (input.current === "PAID" && ["PENDING", "FAILED"].includes(input.incoming)) return "PAID";
  return input.incoming;
}

export async function applyProviderPayment(paymentUpdate: ProviderPayment) {
  const result = await withSerializableRetry(async (tx) => {
    const appointment = paymentUpdate.appointmentId
      ? await tx.appointment.findUnique({
          where: { id: paymentUpdate.appointmentId },
          include: { payments: { orderBy: { createdAt: "desc" } } },
        })
      : paymentUpdate.reference
        ? await tx.appointment.findUnique({
            where: { reference: paymentUpdate.reference },
            include: { payments: { orderBy: { createdAt: "desc" } } },
          })
        : null;

    if (!appointment) {
      throw new AppError("No se encontró la cita del pago.", 404, "PAYMENT_APPOINTMENT_NOT_FOUND");
    }
    const payment = appointment.payments[0];
    if (!payment) {
      throw new AppError("La cita no tiene un pago asociado.", 409, "PAYMENT_RECORD_NOT_FOUND");
    }
    if (
      paymentUpdate.amountCents !== null &&
      paymentUpdate.amountCents !== undefined &&
      paymentUpdate.amountCents !== payment.amountCents
    ) {
      throw new AppError("El importe del pago no coincide con el depósito.", 409, "PAYMENT_AMOUNT_MISMATCH");
    }

    const paymentStatus = nextPaymentStatus({
      current: payment.status,
      incoming: paymentUpdate.status,
      appointmentCancelled: appointment.status === "CANCELLED",
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: paymentUpdate.id,
        providerStatus: paymentUpdate.providerStatus,
        status: paymentStatus,
        ...(paymentStatus === "REFUNDED" ? { refundedAt: new Date() } : {}),
      },
    });

    let confirmed = false;
    const needsRefund = paymentStatus === "REFUND_PENDING" && appointment.status === "CANCELLED";

    if (paymentStatus === "PAID") {
      if (appointment.status === "PENDING") {
        await tx.appointment.update({
          where: { id: appointment.id },
          data: {
            status: "CONFIRMED",
            paymentStatus: "PAID",
            paymentExpiresAt: null,
            statusHistory: {
              create: {
                fromStatus: "PENDING",
                toStatus: "CONFIRMED",
                actorLabel: "Mercado Pago",
                reason: "Depósito aprobado.",
              },
            },
          },
        });
        confirmed = true;
      } else if (appointment.status !== "CANCELLED") {
        await tx.appointment.update({
          where: { id: appointment.id },
          data: { paymentStatus: "PAID", paymentExpiresAt: null },
        });
      }
    } else if (paymentStatus === "REFUND_PENDING") {
      await tx.appointment.update({
        where: { id: appointment.id },
        data: { paymentStatus: "REFUND_PENDING", paymentExpiresAt: null },
      });
    } else if (paymentStatus === "REFUNDED") {
      await tx.appointment.update({
        where: { id: appointment.id },
        data: { paymentStatus: "REFUNDED", paymentExpiresAt: null },
      });
    } else if (paymentStatus === "FAILED") {
      if (!["PAID", "REFUND_PENDING", "REFUNDED"].includes(appointment.paymentStatus)) {
        await tx.appointment.update({
          where: { id: appointment.id },
          data: { paymentStatus: "FAILED" },
        });
      }
    } else if (!["PAID", "REFUND_PENDING", "REFUNDED"].includes(appointment.paymentStatus)) {
      await tx.appointment.update({
        where: { id: appointment.id },
        data: { paymentStatus: "PENDING" },
      });
    }

    return { appointmentId: appointment.id, payment, confirmed, needsRefund };
  });

  if (result.needsRefund) {
    try {
      const refund = await refundProviderPayment({
        provider: result.payment.provider,
        providerPaymentId: paymentUpdate.id,
        appointmentId: result.appointmentId,
        amountCents: result.payment.amountCents,
      });
      await withSerializableRetry(async (tx) => {
        await tx.payment.update({
          where: { id: result.payment.id },
          data: {
            status: "REFUNDED",
            refundExternalId: refund.externalId,
            providerStatus: refund.providerStatus,
            refundedAt: new Date(),
          },
        });
        await tx.appointment.update({
          where: { id: result.appointmentId },
          data: { paymentStatus: "REFUNDED" },
        });
      });
    } catch (error) {
      // The persistent REFUND_PENDING state lets staff retry or complete the refund safely.
      console.error("LATE_PAYMENT_REFUND_PENDING", { appointmentId: result.appointmentId, error });
    }
  }

  const appointment = await db.appointment.findUnique({
    where: { id: result.appointmentId },
    include: appointmentInclude,
  });
  if (appointment && result.confirmed) {
    const settings = await getSalonSettings();
    await enqueueAppointmentNotification("PAYMENT_RECEIVED", appointment, settings).catch(() => undefined);
    await syncConfirmedAppointment(appointment, settings).catch(() => undefined);
    await processNotificationOutbox(5).catch(() => undefined);
  }
  return { appointmentId: result.appointmentId, confirmed: result.confirmed };
}
