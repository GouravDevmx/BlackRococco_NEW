import { createHmac } from "node:crypto";
import { sameVisit, type VisitRef } from "./visit-match";
import type { Prisma } from "@prisma/client";
import { normalizeCouponCode } from "../coupons/math";
import { db } from "../db";
import { AppError } from "../errors";
import type { NormalizedPhone } from "../phone";
import { hashToken, safeEqualText } from "../security";
import { priceVisit } from "./pricing";
import { assertBookableVisitPlan, type ValidatedVisitPlan } from "./slot-policy";

/** Bump when the pricing rules change, so quotes made under old rules cannot be accepted. */
const PRICING_RULES_VERSION = "2026-12-1";

export type QuoteChoices = {
  customerPlanId?: string | null;
  customerCouponId?: string | null;
  promoCode?: string | null;
  loyaltyPointsToRedeem?: number;
};

/** What a client reviews before booking. Money in minor units (centavos). */
export type BookingQuote = {
  version: string;
  currency: string;
  subtotalCents: number;
  planDiscountCents: number;
  couponDiscountCents: number;
  couponName: string | null;
  loyaltyDiscountCents: number;
  loyaltyPointsRedeemed: number;
  totalCents: number;
  depositCents: number;
  balanceCents: number;
  /** Minutes the client will have, after booking, to pay the deposit. */
  paymentHoldMinutes: number;
  /** When the short pre-booking hold on this time ends. */
  holdExpiresAt: string;
  /** The visit this price is for, as held on the server. The form only accepts a quote for the visit on screen. */
  layout: VisitRef["layout"];
  items: { position: number; serviceId: string; technicianId: string; startAt: string }[];
};

/**
 * The held visit must be the one the client is looking at. A late or reordered
 * hold reply could otherwise leave the screen on 10:00 while 10:30 is held.
 */
export function assertHeldVisit(held: VisitRef, expected: VisitRef | null | undefined) {
  if (expected === undefined) return;
  if (!sameVisit(held, expected)) {
    throw new AppError("El horario apartado no coincide con el que elegiste. Elige de nuevo el horario.", 409, "HOLD_MISMATCH");
  }
}

type PriceResult = Awaited<ReturnType<typeof priceVisit>>;

function signingKey() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return value;
}

export function normalizedChoices(choices: QuoteChoices) {
  return {
    customerPlanId: choices.customerPlanId || null,
    customerCouponId: choices.customerCouponId || null,
    promoCode: choices.promoCode ? normalizeCouponCode(choices.promoCode) : null,
    loyaltyPointsToRedeem: Math.max(0, Math.floor(choices.loyaltyPointsToRedeem || 0)),
  };
}

/**
 * Opaque, verifiable reference for one quote. It binds the held selection,
 * who is booking, the benefit choices and every amount shown. If any of these
 * differs at booking time, the version differs and the booking is refused.
 */
export function quoteVersion(input: {
  holdTokenHash: string;
  plan: ValidatedVisitPlan;
  phoneE164: string;
  authenticatedCustomerId: string | null;
  choices: QuoteChoices;
  price: PriceResult;
}) {
  const canonical = JSON.stringify([
    PRICING_RULES_VERSION,
    input.holdTokenHash,
    input.plan.layout,
    input.plan.items.map((item) => [item.position, item.service.id, item.technician.id, item.startAt.toISOString()]),
    input.phoneE164,
    input.authenticatedCustomerId ?? "",
    normalizedChoices(input.choices),
    input.plan.settings.currency,
    input.plan.totalPriceCents,
    input.price.planDiscountCents,
    input.price.couponDiscountCents,
    input.price.loyaltyDiscountCents,
    input.price.netPriceCents,
    input.price.depositCents,
  ]);
  return createHmac("sha256", signingKey()).update(`booking-quote:${canonical}`).digest("base64url");
}

export function sameQuoteVersion(accepted: string | null | undefined, actual: string) {
  return Boolean(accepted) && safeEqualText(accepted!, actual);
}

export function quoteFromPrice(input: {
  version: string;
  plan: ValidatedVisitPlan;
  price: PriceResult;
  holdExpiresAt: Date;
}): BookingQuote {
  const { plan, price } = input;
  return {
    version: input.version,
    currency: plan.settings.currency,
    subtotalCents: plan.totalPriceCents,
    planDiscountCents: price.planDiscountCents,
    couponDiscountCents: price.couponDiscountCents,
    couponName: price.appliedCoupon?.couponName ?? null,
    loyaltyDiscountCents: price.loyaltyDiscountCents,
    loyaltyPointsRedeemed: price.loyaltyPointsRedeemed,
    totalCents: price.netPriceCents,
    depositCents: price.depositCents,
    balanceCents: price.netPriceCents - price.depositCents,
    paymentHoldMinutes: plan.settings.paymentHoldMinutes,
    holdExpiresAt: input.holdExpiresAt.toISOString(),
    layout: plan.layout,
    items: plan.items.map((item) => ({
      position: item.position,
      serviceId: item.service.id,
      technicianId: item.technician.id,
      startAt: item.startAt.toISOString(),
    })),
  };
}

/** The visit a hold row describes. */
export function heldVisit(hold: { layout: VisitRef["layout"]; items: { position: number; serviceId: string; technicianId: string; startAt: Date }[] }): VisitRef {
  return { layout: hold.layout, items: hold.items.map(({ position, serviceId, technicianId, startAt }) => ({ position, serviceId, technicianId, startAt })) };
}

/** Loads a live hold and validates its selection. A hold at its expiry instant is unusable. */
export async function loadHeldPlan(
  tx: Prisma.TransactionClient,
  holdTokenHash: string,
  now: Date,
  lock: boolean,
) {
  const hold = await tx.bookingHold.findUnique({
    where: { tokenHash: holdTokenHash },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!hold || hold.expiresAt <= now || !hold.items.length) {
    throw new AppError("La reserva temporal venció. Vuelve a seleccionar el horario.", 409, "HOLD_EXPIRED");
  }
  const plan = await assertBookableVisitPlan(tx, {
    layout: hold.layout,
    items: hold.items.map((item) => ({
      position: item.position,
      serviceId: item.serviceId,
      technicianId: item.technicianId,
      startAt: item.startAt,
    })),
    ownHoldTokenHash: hold.tokenHash,
    lock,
    now,
  });
  return { hold, plan };
}

/**
 * Read-only quote for a live hold. It never creates a client, claims a coupon,
 * uses package credit, spends points, starts a payment or extends the hold.
 */
export async function computeBookingQuote(
  input: {
    holdToken: string;
    phone: NormalizedPhone;
    authenticatedCustomerId: string | null;
    choices: QuoteChoices;
    /** The visit on the client's screen. When given, a different held visit is refused. */
    expectedVisit?: VisitRef | null;
  },
  now = new Date(),
): Promise<BookingQuote> {
  const holdTokenHash = hashToken(input.holdToken);
  const choices = normalizedChoices(input.choices);
  return db.$transaction(
    async (tx) => {
      const { hold, plan } = await loadHeldPlan(tx, holdTokenHash, now, false);
      assertHeldVisit(heldVisit(hold), input.expectedVisit);
      // Booking finds the client by phone; a phone that is not a client yet has no history.
      const existing = await tx.customer.findUnique({ where: { phoneE164: input.phone.e164 }, select: { id: true } });
      const price = await priceVisit(tx, {
        plan,
        customerId: existing?.id ?? null,
        authenticatedCustomerId: input.authenticatedCustomerId,
        ...choices,
        idempotencyKey: "quote",
        now,
        commit: false,
      });
      const version = quoteVersion({
        holdTokenHash,
        plan,
        phoneE164: input.phone.e164,
        authenticatedCustomerId: input.authenticatedCustomerId,
        choices,
        price,
      });
      return quoteFromPrice({ version, plan, price, holdExpiresAt: hold.expiresAt });
    },
    { isolationLevel: "RepeatableRead" },
  );
}
