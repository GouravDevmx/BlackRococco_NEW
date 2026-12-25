import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { applyCustomerPlan } from "../offers/service";
import { claimCouponForBooking } from "../coupons/service";
import type { ValidatedVisitPlan } from "./slot-policy";

export type PriceVisitInput = {
  plan: ValidatedVisitPlan;
  /** Null only in a preview for a phone that is not a client yet. */
  customerId: string | null;
  authenticatedCustomerId?: string | null;
  customerPlanId?: string | null;
  customerCouponId?: string | null;
  promoCode?: string | null;
  loyaltyPointsToRedeem?: number;
  idempotencyKey: string;
  now: Date;
  /**
   * True when booking: claims the coupon, uses package credits and spends points.
   * False for the price preview: identical checks and arithmetic, nothing written.
   */
  commit: boolean;
};

/**
 * The one place a visit's price is worked out: package or membership first,
 * then the coupon, then loyalty points; the deposit is capped at what is left.
 *
 * Booking calls it with `commit: true` inside its transaction (claims the
 * coupon, uses credits, spends points). The price preview calls it with
 * `commit: false`: the same rules and arithmetic, with no writes or locks, so
 * both always produce the same numbers.
 */
export async function priceVisit(tx: Prisma.TransactionClient, input: PriceVisitInput) {
  const { plan, now, commit } = input;
  const appliedPlan = await applyCustomerPlan(tx, {
    customerPlanId: input.customerPlanId,
    customerId: input.customerId,
    authenticatedCustomerId: input.authenticatedCustomerId,
    now,
    commit,
    items: plan.items.map((item) => ({
      position: item.position,
      serviceId: item.service.id,
      priceCents: item.service.priceCents,
    })),
  });
  const planDiscountCents = appliedPlan.totalDiscountCents;
  // Order of benefits: package/membership → coupon → loyalty points.
  const appliedCoupon = await claimCouponForBooking(tx, {
    customerId: input.customerId,
    authenticatedCustomerId: input.authenticatedCustomerId,
    customerCouponId: input.customerCouponId,
    promoCode: input.promoCode,
    subtotalCents: Math.max(0, plan.totalPriceCents - planDiscountCents),
    now,
    commit,
  });
  const couponDiscountCents = appliedCoupon?.discountCents ?? 0;
  let loyaltyPointsRedeemed = 0;
  let loyaltyDiscountCents = 0;
  const requestedPoints = Math.max(0, Math.floor(input.loyaltyPointsToRedeem || 0));
  if (requestedPoints > 0) {
    if (!input.authenticatedCustomerId || !input.customerId || input.authenticatedCustomerId !== input.customerId) {
      throw new AppError(
        "Inicia sesión en tu cuenta para usar puntos.",
        401,
        "CUSTOMER_SESSION_REQUIRED",
      );
    }
    if (requestedPoints < plan.settings.loyaltyMinimumRedeemPoints) {
      throw new AppError(
        `El canje mínimo es de ${plan.settings.loyaltyMinimumRedeemPoints} puntos.`,
        400,
        "LOYALTY_MINIMUM_NOT_MET",
      );
    }
    const customerId = input.customerId;
    const account = commit
      ? await tx.loyaltyAccount.upsert({ where: { customerId }, create: { customerId }, update: {} })
      : (await tx.loyaltyAccount.findUnique({ where: { customerId } })) ?? { points: 0 };
    const remainingAfterPlan = Math.max(0, plan.totalPriceCents - planDiscountCents - couponDiscountCents);
    const maxUsefulPoints = Math.floor(
      remainingAfterPlan / plan.settings.loyaltyRedemptionCents,
    );
    loyaltyPointsRedeemed = Math.min(requestedPoints, account.points, maxUsefulPoints);
    if (loyaltyPointsRedeemed !== requestedPoints) {
      throw new AppError(
        "No tienes suficientes puntos o el canje supera el total restante de la visita.",
        409,
        "LOYALTY_POINTS_UNAVAILABLE",
      );
    }
    loyaltyDiscountCents = loyaltyPointsRedeemed * plan.settings.loyaltyRedemptionCents;
    const balanceAfter = account.points - loyaltyPointsRedeemed;
    if (commit) {
      await tx.loyaltyAccount.update({
        where: { customerId },
        data: {
          points: balanceAfter,
          lifetimeRedeemed: { increment: loyaltyPointsRedeemed },
        },
      });
      await tx.loyaltyTransaction.create({
        data: {
          customerId,
          type: "REDEEM",
          points: -loyaltyPointsRedeemed,
          balanceAfter,
          dedupeKey: `booking-redeem:${input.idempotencyKey}`,
          note: "Puntos aplicados a una nueva reserva.",
        },
      });
    }
  }

  const discountCents = planDiscountCents + couponDiscountCents + loyaltyDiscountCents;
  const netPriceCents = Math.max(0, plan.totalPriceCents - discountCents);
  const depositCents = Math.min(plan.totalDepositCents, netPriceCents);

  return {
    appliedPlan,
    planDiscountCents,
    appliedCoupon,
    couponDiscountCents,
    loyaltyPointsRedeemed,
    loyaltyDiscountCents,
    discountCents,
    netPriceCents,
    depositCents,
  };
}
