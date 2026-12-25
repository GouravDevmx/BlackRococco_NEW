import type { AppointmentStatus, PaymentStatus, VisitLayout } from "@prisma/client";
import { createAppointmentAccessToken, verifyAppointmentAccessToken, verifyWaitlistAccessToken } from "../auth";
import { db } from "../db";
import { appointmentInclude, publicAppointmentDto } from "../dto";
import { AppError, isAppointmentOverlapError } from "../errors";
import { normalizePhone } from "../phone";
import { hashToken } from "../security";
import { getSalonSettings } from "../settings";
import { lockIdempotencyKey, withSerializableRetry } from "../transaction";
import { bookingReference } from "../utils";
import {
  initializeDepositPayment,
  paymentProviderName,
  refundProviderPayment,
  type PaymentInitializationResult,
  type PaymentProviderName,
} from "../payments/provider";
import {
  enqueueAppointmentNotification,
  processNotificationOutbox,
} from "../notifications/service";
import { syncConfirmedAppointment } from "../calendar/service";
import { attachCouponToAppointment } from "../coupons/service";
import { priceVisit } from "./pricing";
import { assertHeldVisit, heldVisit, quoteFromPrice, quoteVersion, sameQuoteVersion } from "./quote";
import type { VisitRef } from "./visit-match";
import { assertBookableVisitPlan, cleanupExpiredReservations, type VisitPlanRequestItem } from "./slot-policy";

export type CreateBookingInput = {
  name: string;
  phone: string;
  email?: string | null;
  notes?: string | null;
  referenceImageUrl?: string | null;
  idempotencyKey: string;
  managementToken: string;
  holdToken?: string | null;
  layout?: VisitLayout;
  items?: VisitPlanRequestItem[];
  loyaltyPointsToRedeem?: number;
  customerPlanId?: string | null;
  customerCouponId?: string | null;
  promoCode?: string | null;
  authenticatedCustomerId?: string | null;
  waitlistManagementToken?: string | null;
  waitlistAccessToken?: string | null;
  createdByStaffId?: string | null;
  /**
   * Public bookings: the quote version the client reviewed and accepted.
   * Checked inside the booking transaction; any difference refuses the booking
   * and returns the revised quote. Staff bookings do not use quotes.
   */
  acceptedQuoteVersion?: string | null;
  requireAcceptedQuote?: boolean;
  /** The visit on the client's screen. When given, a different held visit is refused (HOLD_MISMATCH). */
  expectedVisit?: VisitRef | null;
};

type TransactionResult = {
  appointmentId: string;
  created: boolean;
  depositCents: number;
  paymentId: string | null;
  needsPaymentInitialization: boolean;
};

async function loadAppointment(id: string) {
  const appointment = await db.appointment.findUnique({
    where: { id },
    include: appointmentInclude,
  });
  if (!appointment) throw new AppError("La cita no existe.", 404, "APPOINTMENT_NOT_FOUND");
  return appointment;
}

function paymentCanBeInitialized(input: {
  appointmentStatus: string;
  paymentExpiresAt: Date | null;
  paymentStatus: PaymentStatus;
  externalId: string | null;
  providerStatus: string | null;
  updatedAt: Date;
  now: Date;
}) {
  if (input.appointmentStatus !== "PENDING") return false;
  if (input.paymentExpiresAt && input.paymentExpiresAt <= input.now) return false;
  if (input.paymentStatus === "FAILED") return true;
  if (input.paymentStatus !== "PENDING" || input.externalId) return false;
  const initializationIsFresh =
    input.providerStatus === "initializing" &&
    input.updatedAt.getTime() > input.now.getTime() - 30_000;
  return !initializationIsFresh;
}

function nextInitializedPaymentStatus(input: {
  appointmentStatus: AppointmentStatus;
  currentPaymentStatus: PaymentStatus;
  initializedStatus: PaymentInitializationResult["status"];
}): PaymentStatus {
  if (input.currentPaymentStatus === "REFUNDED") return "REFUNDED";
  if (input.currentPaymentStatus === "REFUND_PENDING") return "REFUND_PENDING";
  if (input.appointmentStatus === "CANCELLED") {
    if (input.initializedStatus === "PAID" || input.currentPaymentStatus === "PAID") {
      return "REFUND_PENDING";
    }
    return "FAILED";
  }
  // A webhook may settle the payment before the preference-creation request
  // returns. Never let that older response downgrade the settled state.
  if (input.currentPaymentStatus === "PAID") return "PAID";
  return input.initializedStatus;
}

async function applyPaymentInitializationResult(input: {
  appointmentId: string;
  paymentId: string;
  initialized: PaymentInitializationResult;
}) {
  return withSerializableRetry(async (tx) => {
    const appointment = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      select: { id: true, status: true, paymentStatus: true },
    });
    if (!appointment) throw new AppError("La cita no existe.", 404, "APPOINTMENT_NOT_FOUND");

    const payment = await tx.payment.findUnique({
      where: { id: input.paymentId },
      select: {
        id: true,
        appointmentId: true,
        provider: true,
        providerPaymentId: true,
        providerStatus: true,
        amountCents: true,
        status: true,
      },
    });
    if (!payment || payment.appointmentId !== appointment.id) {
      throw new AppError("La cita no tiene un pago asociado.", 409, "PAYMENT_RECORD_NOT_FOUND");
    }

    const paymentStatus = nextInitializedPaymentStatus({
      appointmentStatus: appointment.status,
      currentPaymentStatus: payment.status,
      initializedStatus: input.initialized.status,
    });
    const preserveProviderStatus =
      payment.status === "REFUNDED" ||
      payment.status === "REFUND_PENDING" ||
      (payment.status === "PAID" && input.initialized.status === "PENDING") ||
      (appointment.status === "CANCELLED" && input.initialized.status === "PENDING");

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        externalId: input.initialized.externalId,
        checkoutUrl:
          paymentStatus === "PENDING" && appointment.status === "PENDING"
            ? input.initialized.checkoutUrl ?? null
            : null,
        providerStatus: preserveProviderStatus
          ? payment.providerStatus
          : input.initialized.providerStatus ?? null,
        status: paymentStatus,
      },
    });

    let confirmed = false;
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
                actorLabel: "Proveedor de pago",
                reason: "Depósito aprobado.",
              },
            },
          },
        });
        confirmed = true;
      } else if (appointment.status !== "CANCELLED" && appointment.paymentStatus !== "PAID") {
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
    } else if (
      appointment.status === "PENDING" &&
      !["PAID", "REFUND_PENDING", "REFUNDED"].includes(appointment.paymentStatus)
    ) {
      await tx.appointment.update({
        where: { id: appointment.id },
        data: { paymentStatus },
      });
    }

    return {
      confirmed,
      needsRefund:
        appointment.status === "CANCELLED" &&
        input.initialized.status === "PAID" &&
        !["REFUND_PENDING", "REFUNDED"].includes(payment.status),
      payment: {
        id: payment.id,
        provider: payment.provider,
        providerPaymentId: payment.providerPaymentId,
        amountCents: payment.amountCents,
      },
    };
  });
}

async function completeLateInitializationRefund(input: {
  appointmentId: string;
  payment: {
    id: string;
    provider: string;
    providerPaymentId: string | null;
    amountCents: number;
  };
  needsRefund: boolean;
}) {
  if (!input.needsRefund) return;
  try {
    const refund = await refundProviderPayment({
      provider: input.payment.provider,
      providerPaymentId: input.payment.providerPaymentId,
      appointmentId: input.appointmentId,
      amountCents: input.payment.amountCents,
    });
    await withSerializableRetry(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: input.payment.id },
        select: { status: true },
      });
      if (!payment || payment.status !== "REFUND_PENDING") return;
      await tx.payment.update({
        where: { id: input.payment.id },
        data: {
          status: "REFUNDED",
          refundExternalId: refund.externalId,
          providerStatus: refund.providerStatus,
          refundedAt: new Date(),
        },
      });
      await tx.appointment.updateMany({
        where: { id: input.appointmentId, status: "CANCELLED" },
        data: { paymentStatus: "REFUNDED" },
      });
    });
  } catch (error) {
    // REFUND_PENDING remains durable so staff can complete the refund safely.
    console.error("LATE_INITIALIZATION_REFUND_PENDING", {
      appointmentId: input.appointmentId,
      error,
    });
  }
}

async function markPaymentInitializationFailed(input: {
  appointmentId: string;
  paymentId: string;
}) {
  await withSerializableRetry(async (tx) => {
    const failed = await tx.payment.updateMany({
      where: {
        id: input.paymentId,
        status: "PENDING",
        externalId: null,
        providerPaymentId: null,
      },
      data: { status: "FAILED", providerStatus: "initialization_failed" },
    });
    if (!failed.count) return;
    await tx.appointment.updateMany({
      where: {
        id: input.appointmentId,
        status: "PENDING",
        paymentStatus: { notIn: ["PAID", "REFUND_PENDING", "REFUNDED"] },
      },
      data: { paymentStatus: "FAILED" },
    });
  });
}

export async function createBooking(input: CreateBookingInput) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new AppError("Escribe tu nombre completo.", 400, "INVALID_NAME");
  const phone = normalizePhone(input.phone);
  const email = input.email?.trim().toLowerCase() || null;
  const notes = input.notes?.trim() || null;
  const referenceImageUrl = input.referenceImageUrl?.trim() || null;
  const managementTokenHash = hashToken(input.managementToken);
  const holdTokenHash = input.holdToken ? hashToken(input.holdToken) : undefined;
  const now = new Date();
  const waitlistEntryId = input.waitlistAccessToken
    ? await verifyWaitlistAccessToken(input.waitlistAccessToken)
    : null;
  if (input.waitlistAccessToken && !waitlistEntryId) {
    throw new AppError("La oferta de lista de espera no es válida o venció.", 401, "INVALID_WAITLIST_ACCESS");
  }

  let transactionResult: TransactionResult;
  try {
    transactionResult = await withSerializableRetry(async (tx) => {
      await lockIdempotencyKey(tx, input.idempotencyKey);
      await cleanupExpiredReservations(tx, now);

      const existing = await tx.appointment.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: {
          id: true,
          status: true,
          paymentExpiresAt: true,
          managementTokenHash: true,
          bookedDepositCents: true,
          payments: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true,
              status: true,
              externalId: true,
              providerStatus: true,
              provider: true,
              updatedAt: true,
            },
          },
        },
      });
      if (existing) {
        if (existing.managementTokenHash !== managementTokenHash) {
          throw new AppError("La clave de reintento ya fue utilizada.", 409, "IDEMPOTENCY_KEY_REUSED");
        }
        const payment = existing.payments[0] ?? null;
        const needsPaymentInitialization = Boolean(
          existing.bookedDepositCents > 0 &&
            payment &&
            paymentCanBeInitialized({
              appointmentStatus: existing.status,
              paymentExpiresAt: existing.paymentExpiresAt,
              paymentStatus: payment.status,
              externalId: payment.externalId,
              providerStatus: payment.providerStatus,
              updatedAt: payment.updatedAt,
              now,
            }),
        );
        if (needsPaymentInitialization && payment) {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: "PENDING", providerStatus: "initializing", checkoutUrl: null },
          });
          await tx.appointment.update({
            where: { id: existing.id },
            data: { paymentStatus: "PENDING" },
          });
        }
        return {
          appointmentId: existing.id,
          created: false,
          depositCents: existing.bookedDepositCents,
          paymentId: payment?.id ?? null,
          needsPaymentInitialization,
        };
      }

      let layout: VisitLayout;
      let requestedItems: VisitPlanRequestItem[];
      let holdExpiresAt: Date | null = null;
      if (holdTokenHash) {
        const hold = await tx.bookingHold.findUnique({
          where: { tokenHash: holdTokenHash },
          include: { items: { orderBy: { position: "asc" } } },
        });
        if (!hold || hold.expiresAt <= now || !hold.items.length) {
          throw new AppError(
            "La reserva temporal venció. Vuelve a seleccionar el horario.",
            409,
            "HOLD_EXPIRED",
          );
        }
        assertHeldVisit(heldVisit(hold), input.expectedVisit);
        layout = hold.layout;
        holdExpiresAt = hold.expiresAt;
        requestedItems = hold.items.map((item) => ({
          position: item.position,
          serviceId: item.serviceId,
          technicianId: item.technicianId,
          startAt: item.startAt,
        }));
      } else {
        if (!input.layout || !input.items?.length) {
          throw new AppError("Falta el plan de servicios de la cita.", 400, "VISIT_PLAN_REQUIRED");
        }
        layout = input.layout;
        requestedItems = input.items;
      }

      const plan = await assertBookableVisitPlan(tx, {
        layout,
        items: requestedItems,
        ownHoldTokenHash: holdTokenHash,
        lock: true,
        now,
      });

      const customer = await tx.customer.upsert({
        where: { phoneE164: phone.e164 },
        create: {
          name,
          phone: phone.display,
          phoneDisplay: phone.display,
          phoneE164: phone.e164,
          email,
        },
        update: {
          name,
          phone: phone.display,
          phoneDisplay: phone.display,
          email: email ?? undefined,
        },
      });

      const price = await priceVisit(tx, {
        plan,
        customerId: customer.id,
        authenticatedCustomerId: input.authenticatedCustomerId,
        customerPlanId: input.customerPlanId,
        customerCouponId: input.customerCouponId,
        promoCode: input.promoCode,
        loyaltyPointsToRedeem: input.loyaltyPointsToRedeem,
        idempotencyKey: input.idempotencyKey,
        now,
        commit: true,
      });
      if (input.requireAcceptedQuote) {
        // The price the client accepted must still be the price. Throwing here
        // rolls back the coupon claim, credits and points taken just above.
        if (!holdTokenHash || !holdExpiresAt) {
          throw new AppError("Selecciona y conserva un horario antes de continuar.", 409, "HOLD_EXPIRED");
        }
        const actualVersion = quoteVersion({
          holdTokenHash,
          plan,
          phoneE164: phone.e164,
          authenticatedCustomerId: input.authenticatedCustomerId ?? null,
          choices: input,
          price,
        });
        if (!sameQuoteVersion(input.acceptedQuoteVersion, actualVersion)) {
          throw new AppError(
            "El total de tu visita cambió. Revísalo y confirma de nuevo.",
            409,
            "QUOTE_CHANGED",
            { quote: quoteFromPrice({ version: actualVersion, plan, price, holdExpiresAt }) },
          );
        }
      }
      const {
        appliedPlan,
        planDiscountCents,
        appliedCoupon,
        couponDiscountCents,
        loyaltyPointsRedeemed,
        loyaltyDiscountCents,
        discountCents,
        depositCents,
      } = price;
      const requiresPayment = depositCents > 0;
      const paymentExpiresAt = requiresPayment
        ? new Date(now.getTime() + plan.settings.paymentHoldMinutes * 60_000)
        : null;
      const provider = requiresPayment ? paymentProviderName() : null;
      const method = provider === "manual" ? "TRANSFER" : "ONLINE";
      const reference = bookingReference();
      const serviceSummary = plan.items.map((item) => item.service.name).join(" + ");
      const categorySummary = [...new Set(plan.items.map((item) => item.service.category))].join(" + ");
      const primary = plan.items[0];

      const appointment = await tx.appointment.create({
        data: {
          reference,
          idempotencyKey: input.idempotencyKey,
          managementTokenHash,
          customerId: customer.id,
          serviceId: primary.service.id,
          bookedServiceName: serviceSummary,
          bookedServiceCategory: categorySummary,
          bookedPriceCents: plan.totalPriceCents,
          bookedDurationMinutes: plan.visitDurationMinutes,
          bookedDepositCents: depositCents,
          discountCents,
          planDiscountCents,
          loyaltyDiscountCents,
          couponDiscountCents,
          loyaltyPointsRedeemed,
          customerPlanId: appliedPlan.customerPlanId,
          technicianId: primary.technician.id,
          createdByStaffId: input.createdByStaffId ?? null,
          layout: plan.layout,
          startAt: plan.startAt,
          endAt: plan.endAt,
          status: requiresPayment ? "PENDING" : "CONFIRMED",
          paymentStatus: requiresPayment ? "PENDING" : "NOT_REQUIRED",
          paymentExpiresAt,
          notes,
          referenceImageUrl,
          items: {
            create: plan.items.map((item) => ({
              position: item.position,
              serviceId: item.service.id,
              technicianId: item.technician.id,
              startAt: item.startAt,
              endAt: item.endAt,
              bookedServiceName: item.service.name,
              bookedServiceCategory: item.service.category,
              bookedPriceCents: item.service.priceCents,
              bookedDurationMinutes: item.service.durationMinutes,
              bookedDepositCents: item.service.depositCents,
              planCreditUsed: appliedPlan.itemApplications.get(item.position)?.creditUsed ?? false,
              planDiscountCents: appliedPlan.itemApplications.get(item.position)?.discountCents ?? 0,
              blocksSchedule: true,
            })),
          },
          statusHistory: {
            create: {
              toStatus: requiresPayment ? "PENDING" : "CONFIRMED",
              actorStaffId: input.createdByStaffId ?? null,
              actorLabel: input.createdByStaffId ? "Personal del salón" : "Cliente",
              reason: requiresPayment
                ? "Visita creada; depósito pendiente."
                : "Visita creada sin depósito requerido.",
            },
          },
          ...(requiresPayment && provider
            ? {
                payments: {
                  create: {
                    provider,
                    amountCents: depositCents,
                    method,
                    status: "PENDING",
                    providerStatus: "initializing",
                  },
                },
              }
            : {}),
        },
        select: { id: true, payments: { select: { id: true } } },
      });

      if (appliedCoupon) await attachCouponToAppointment(tx, appliedCoupon.customerCouponId, appointment.id);
      if (loyaltyPointsRedeemed > 0) {
        await tx.loyaltyTransaction.update({
          where: { dedupeKey: `booking-redeem:${input.idempotencyKey}` },
          data: { appointmentId: appointment.id },
        });
      }
      if (holdTokenHash) await tx.bookingHold.deleteMany({ where: { tokenHash: holdTokenHash } });
      if (input.waitlistManagementToken || waitlistEntryId) {
        await tx.waitlistEntry.updateMany({
          where: {
            ...(waitlistEntryId
              ? { id: waitlistEntryId }
              : { managementTokenHash: hashToken(input.waitlistManagementToken!) }),
            customerId: customer.id,
            status: { in: ["ACTIVE", "CONTACTED"] },
          },
          data: { status: "BOOKED" },
        });
      }
      return {
        appointmentId: appointment.id,
        created: true,
        depositCents,
        paymentId: appointment.payments[0]?.id ?? null,
        needsPaymentInitialization: requiresPayment,
      };
    });
  } catch (error) {
    if (isAppointmentOverlapError(error)) {
      throw new AppError("Ese horario acaba de ocuparse. Selecciona otro.", 409, "SLOT_TAKEN");
    }
    throw error;
  }

  let appointment = await loadAppointment(transactionResult.appointmentId);
  const settings = await getSalonSettings();

  if (
    transactionResult.needsPaymentInitialization &&
    transactionResult.depositCents > 0 &&
    transactionResult.paymentId
  ) {
    try {
      const paymentRecord = appointment.payments[0];
      if (!paymentRecord) {
        throw new AppError("La cita no tiene un pago asociado.", 409, "PAYMENT_RECORD_NOT_FOUND");
      }
      const payment = await initializeDepositPayment({
        provider: paymentRecord.provider as PaymentProviderName,
        appointmentId: appointment.id,
        reference: appointment.reference,
        idempotencyKey: input.idempotencyKey,
        returnAccessFragment: `m:${input.managementToken}`,
        serviceName: appointment.bookedServiceName,
        customerName: appointment.customer.name,
        customerEmail: appointment.customer.email,
        amountCents: transactionResult.depositCents,
        currency: settings.currency,
        expiresAt: appointment.paymentExpiresAt || new Date(Date.now() + 30 * 60_000),
      });

      const applied = await applyPaymentInitializationResult({
        appointmentId: appointment.id,
        paymentId: transactionResult.paymentId,
        initialized: payment,
      });
      await completeLateInitializationRefund({
        appointmentId: appointment.id,
        payment: applied.payment,
        needsRefund: applied.needsRefund,
      });
    } catch (error) {
      await markPaymentInitializationFailed({
        appointmentId: appointment.id,
        paymentId: transactionResult.paymentId,
      }).catch((failureError) =>
        console.error("PAYMENT_FAILURE_STATE_ERROR", {
          appointmentId: appointment.id,
          error: failureError,
        }),
      );
      console.error("PAYMENT_INITIALIZATION_FAILED", { appointmentId: appointment.id, error });
    }
    appointment = await loadAppointment(appointment.id);
  }

  if (
    (transactionResult.created || transactionResult.needsPaymentInitialization) &&
    appointment.status !== "CANCELLED"
  ) {
    const type = appointment.status === "CONFIRMED" ? "BOOKING_CONFIRMED" : "BOOKING_RECEIVED";
    await enqueueAppointmentNotification(type, appointment, settings).catch((error) =>
      console.error("NOTIFICATION_QUEUE_ERROR", { appointmentId: appointment.id, error }),
    );
    if (appointment.status === "CONFIRMED") {
      await syncConfirmedAppointment(appointment, settings).catch((error) =>
        console.error("CALENDAR_SYNC_ERROR", { appointmentId: appointment.id, error }),
      );
    }
    await processNotificationOutbox(5).catch((error) =>
      console.error("NOTIFICATION_DISPATCH_ERROR", { appointmentId: appointment.id, error }),
    );
  }

  return {
    appointment: publicAppointmentDto(appointment, settings),
    managementToken: input.managementToken,
    created: transactionResult.created,
  };
}

function paymentProviderFromRecord(value: string): PaymentProviderName {
  if (value === "manual" || value === "mock" || value === "mercadopago") return value;
  throw new AppError("El proveedor de pago de la cita no es válido.", 500, "INVALID_PAYMENT_PROVIDER");
}

export async function retryBookingPayment(input: {
  managementToken?: string;
  accessToken?: string;
}) {
  let appointmentIdFromAccess: string | null = null;
  if (input.accessToken) {
    appointmentIdFromAccess = await verifyAppointmentAccessToken(input.accessToken);
    if (!appointmentIdFromAccess) {
      throw new AppError("El enlace de la cita no es válido.", 401, "INVALID_APPOINTMENT_ACCESS");
    }
  }
  const tokenHash = input.managementToken ? hashToken(input.managementToken) : null;
  const now = new Date();

  // Commit expiry cleanup separately so an access error cannot roll it back.
  await withSerializableRetry((tx) => cleanupExpiredReservations(tx, now));

  const reservation = await withSerializableRetry(async (tx) => {
    const first = tokenHash
      ? await tx.appointment.findUnique({
          where: { managementTokenHash: tokenHash },
          select: {
            id: true,
            idempotencyKey: true,
            status: true,
            paymentStatus: true,
            paymentExpiresAt: true,
            bookedDepositCents: true,
            payments: {
              orderBy: { createdAt: "desc" },
              take: 1,
              select: {
                id: true,
                provider: true,
                status: true,
                externalId: true,
                providerStatus: true,
                updatedAt: true,
              },
            },
          },
        })
      : appointmentIdFromAccess
        ? await tx.appointment.findUnique({
            where: { id: appointmentIdFromAccess },
            select: {
              id: true,
              idempotencyKey: true,
              status: true,
              paymentStatus: true,
              paymentExpiresAt: true,
              bookedDepositCents: true,
              payments: {
                orderBy: { createdAt: "desc" },
                take: 1,
                select: {
                  id: true,
                  provider: true,
                  status: true,
                  externalId: true,
                  providerStatus: true,
                  updatedAt: true,
                },
              },
            },
          })
        : null;
    if (!first) {
      throw new AppError("El enlace de la cita no es válido.", 401, "INVALID_APPOINTMENT_ACCESS");
    }

    await lockIdempotencyKey(tx, first.idempotencyKey || `appointment:${first.id}`);
    const appointment = await tx.appointment.findUnique({
      where: { id: first.id },
      select: {
        id: true,
        idempotencyKey: true,
        status: true,
        paymentStatus: true,
        paymentExpiresAt: true,
        bookedDepositCents: true,
        payments: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            provider: true,
            status: true,
            externalId: true,
            providerStatus: true,
            updatedAt: true,
          },
        },
      },
    });
    if (!appointment) {
      throw new AppError("La cita no existe.", 404, "APPOINTMENT_NOT_FOUND");
    }
    if (appointment.status !== "PENDING") {
      throw new AppError(
        "La cita ya no está pendiente de pago.",
        409,
        "PAYMENT_RETRY_NOT_ALLOWED",
      );
    }
    if (!appointment.paymentExpiresAt || appointment.paymentExpiresAt <= now) {
      throw new AppError(
        "El periodo para completar el depósito terminó.",
        409,
        "PAYMENT_WINDOW_EXPIRED",
      );
    }
    if (appointment.bookedDepositCents <= 0) {
      throw new AppError("Esta cita no requiere depósito.", 409, "PAYMENT_NOT_REQUIRED");
    }

    const payment = appointment.payments[0];
    if (!payment) {
      throw new AppError("La cita no tiene un pago asociado.", 409, "PAYMENT_RECORD_NOT_FOUND");
    }
    if (payment.status === "PAID" || appointment.paymentStatus === "PAID") {
      throw new AppError("El depósito ya fue pagado.", 409, "PAYMENT_ALREADY_PAID");
    }
    if (payment.status === "REFUND_PENDING" || payment.status === "REFUNDED") {
      throw new AppError("Este pago ya está en proceso de devolución.", 409, "PAYMENT_NOT_RETRYABLE");
    }
    if (payment.status === "PENDING" && payment.externalId) {
      return {
        appointmentId: appointment.id,
        paymentId: payment.id,
        provider: paymentProviderFromRecord(payment.provider),
        idempotencyKey: appointment.idempotencyKey || `appointment:${appointment.id}`,
        needsInitialization: false,
      };
    }

    const initializing =
      payment.providerStatus === "initializing" &&
      payment.updatedAt.getTime() > now.getTime() - 30_000;
    if (initializing) {
      throw new AppError(
        "El enlace de pago ya se está preparando. Actualiza la cita en unos segundos.",
        409,
        "PAYMENT_INITIALIZATION_IN_PROGRESS",
      );
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "PENDING",
        providerStatus: "initializing",
        externalId: null,
        checkoutUrl: null,
      },
    });
    await tx.appointment.update({
      where: { id: appointment.id },
      data: { paymentStatus: "PENDING" },
    });
    return {
      appointmentId: appointment.id,
      paymentId: payment.id,
      provider: paymentProviderFromRecord(payment.provider),
      idempotencyKey: appointment.idempotencyKey || `appointment:${appointment.id}`,
      needsInitialization: true,
    };
  });

  if (reservation.needsInitialization) {
    const [appointment, settings] = await Promise.all([
      loadAppointment(reservation.appointmentId),
      getSalonSettings(),
    ]);
    try {
      const accessSeconds = appointment.paymentExpiresAt
        ? Math.ceil((appointment.paymentExpiresAt.getTime() - Date.now()) / 1000) + 15 * 60
        : 2 * 60 * 60;
      const returnAccessFragment = input.managementToken
        ? `m:${input.managementToken}`
        : `a:${await createAppointmentAccessToken(appointment.id, accessSeconds)}`;
      const initialized = await initializeDepositPayment({
        provider: reservation.provider,
        appointmentId: appointment.id,
        reference: appointment.reference,
        idempotencyKey: reservation.idempotencyKey,
        returnAccessFragment,
        serviceName: appointment.bookedServiceName,
        customerName: appointment.customer.name,
        customerEmail: appointment.customer.email,
        amountCents: appointment.bookedDepositCents,
        currency: settings.currency,
        expiresAt: appointment.paymentExpiresAt!,
      });

      const applied = await applyPaymentInitializationResult({
        appointmentId: appointment.id,
        paymentId: reservation.paymentId,
        initialized,
      });
      await completeLateInitializationRefund({
        appointmentId: appointment.id,
        payment: applied.payment,
        needsRefund: applied.needsRefund,
      });
    } catch (error) {
      await markPaymentInitializationFailed({
        appointmentId: reservation.appointmentId,
        paymentId: reservation.paymentId,
      }).catch((failureError) =>
        console.error("PAYMENT_FAILURE_STATE_ERROR", {
          appointmentId: reservation.appointmentId,
          error: failureError,
        }),
      );
      console.error("PAYMENT_RETRY_FAILED", { appointmentId: reservation.appointmentId, error });
      throw new AppError(
        "No pudimos preparar el pago. Tu horario sigue apartado; vuelve a intentarlo desde esta página.",
        502,
        "PAYMENT_INITIALIZATION_FAILED",
      );
    }
  }

  const [appointment, settings] = await Promise.all([
    loadAppointment(reservation.appointmentId),
    getSalonSettings(),
  ]);
  if (appointment.status === "CONFIRMED") {
    await enqueueAppointmentNotification("PAYMENT_RECEIVED", appointment, settings).catch(() => undefined);
    await syncConfirmedAppointment(appointment, settings).catch(() => undefined);
    await processNotificationOutbox(5).catch(() => undefined);
  }
  return publicAppointmentDto(appointment, settings);
}
