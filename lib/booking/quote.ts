import { createHmac } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { safeEqualText } from "../security";
import type { AppliedDiscount } from "./discounts";
import { assertBookableVisitPlan, type ValidatedVisitPlan } from "./slot-policy";
import { sameVisit, type VisitRef } from "./visit-match";

/** Bump when the pricing rules change, so totals shown under old rules cannot be booked. */
const PRICING_RULES_VERSION = "2027-01-08";

/** What a client reviews before booking. Money in minor units (centavos). */
export type BookingQuote = {
  version: string;
  currency: string;
  totalCents: number;
  depositCents: number;
  /** 1.26: the discount already taken off totalCents, as she reads it (null = none). */
  discount: { cents: number; label: string; labelEn: string } | null;
  /** 1.17: what she pays at the salon: the whole total (the anticipo is not taken off). */
  balanceCents: number;
  /** Minutes the client will have, after booking, to pay the deposit. */
  paymentHoldMinutes: number;
  /** When the short pre-booking hold on this time ends. */
  holdExpiresAt: string;
  /** The visit this total is for, as held on the server. The form only accepts a total for the visit on screen. */
  items: { position: number; serviceId: string; technicianId: string; startAt: string; bundleId: string | null; extraIds: string[] }[];
};

/**
 * The held visit must be the one the client is looking at. A late or reordered
 * hold reply could otherwise leave the screen on 10:00 while 10:30 is held.
 */
export function assertHeldVisit(held: VisitRef, expected: VisitRef) {
  if (!sameVisit(held, expected)) {
    throw new AppError("El horario apartado no coincide con el que elegiste. Elige de nuevo el horario.", 409, "HOLD_MISMATCH");
  }
}

function signingKey() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return value;
}

/**
 * Opaque, verifiable reference for one total. It binds the held visit and the
 * amounts shown; if a price or deposit changes before booking, the booking is refused.
 */
function quoteVersion(holdTokenHash: string, plan: ValidatedVisitPlan, applied: AppliedDiscount | null = null) {
  const canonical = JSON.stringify([
    PRICING_RULES_VERSION,
    holdTokenHash,
    plan.items.map((item) => [item.position, item.service.id, item.technician.id, item.startAt.toISOString(), item.bundleId, item.priceCents, item.extras.map((extra) => extra.id)]),
    plan.settings.currency,
    plan.totalPriceCents,
    plan.totalDepositCents,
    applied ? [applied.source, applied.customerDiscountId, applied.offerId, applied.period, applied.cents] : null,
  ]);
  return createHmac("sha256", signingKey()).update(`booking-quote:${canonical}`).digest("base64url");
}

/** `plan` already has the discount in its totals (discountedPlan). */
export function quoteFor(holdTokenHash: string, plan: ValidatedVisitPlan, holdExpiresAt: Date, applied: AppliedDiscount | null = null): BookingQuote {
  return {
    version: quoteVersion(holdTokenHash, plan, applied),
    currency: plan.settings.currency,
    totalCents: plan.totalPriceCents,
    depositCents: plan.totalDepositCents,
    discount: applied ? { cents: applied.cents, label: applied.rule.publicLabel.es, labelEn: applied.rule.publicLabel.en } : null,
    balanceCents: plan.totalPriceCents,
    paymentHoldMinutes: plan.settings.paymentHoldMinutes,
    holdExpiresAt: holdExpiresAt.toISOString(),
    items: plan.items.map((item) => ({
      position: item.position,
      serviceId: item.service.id,
      technicianId: item.technician.id,
      startAt: item.startAt.toISOString(),
      bundleId: item.bundleId,
      extraIds: item.extras.map((extra) => extra.id),
    })),
  };
}

export function assertQuoteVersion(accepted: string, holdTokenHash: string, plan: ValidatedVisitPlan, applied: AppliedDiscount | null = null) {
  if (!safeEqualText(accepted, quoteVersion(holdTokenHash, plan, applied))) {
    throw new AppError(
      "El total de tu visita cambió. Revisa el nuevo total antes de confirmar.",
      409,
      "QUOTE_CHANGED",
    );
  }
}

/** The visit a hold row describes. */
export function heldVisit(hold: { items: { position: number; serviceId: string; technicianId: string; startAt: Date; bundleId: string | null; extraIds?: string[] }[] }): VisitRef {
  return { items: hold.items.map(({ position, serviceId, technicianId, startAt, bundleId, extraIds }) => ({ position, serviceId, technicianId, startAt, bundleId, extraIds: extraIds ?? [] })) };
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
    items: hold.items.map((item) => ({
      position: item.position,
      serviceId: item.serviceId,
      technicianId: item.technicianId,
      startAt: item.startAt,
      bundleId: item.bundleId,
      extraIds: item.extraIds,
    })),
    ownHoldTokenHash: hold.tokenHash,
    lock,
    now,
  });
  return { hold, plan };
}
