import { configuredAppUrl } from "@/lib/app-url";
import { formatMoney } from "../format-money";
import type { Coupon, CouponTrigger, CustomerCouponSource, Prisma } from "@prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { customerRecipient, enqueueCustomNotification } from "../notifications/service";
import { getSalonSettings } from "../settings";
import { formatInTimeZone, zonedParts } from "../timezone";
import { couponDiscountCents, couponLabel, normalizeCouponCode, type CouponTerms } from "./math";

type Tx = Prisma.TransactionClient;

export function termsOf(coupon: Pick<Coupon, "kind" | "value" | "minSubtotalCents" | "maxDiscountCents">): CouponTerms {
  return {
    kind: coupon.kind,
    value: coupon.value,
    minSubtotalCents: coupon.minSubtotalCents,
    maxDiscountCents: coupon.maxDiscountCents,
  };
}

function couponLive(coupon: Coupon, now: Date) {
  return coupon.active && (!coupon.startsAt || coupon.startsAt <= now) && (!coupon.endsAt || coupon.endsAt > now);
}

function expiryFor(coupon: Coupon, now: Date): Date | null {
  const byDays = coupon.validDays ? new Date(now.getTime() + coupon.validDays * 86_400_000) : null;
  if (byDays && coupon.endsAt) return byDays < coupon.endsAt ? byDays : coupon.endsAt;
  return byDays ?? coupon.endsAt ?? null;
}

/**
 * Puts a coupon in a client's wallet. Idempotent per (customer, coupon, issueKey):
 * issuing the same welcome or yearly birthday coupon twice returns the first one.
 */
export async function issueCoupon(
  tx: Tx,
  input: {
    customerId: string;
    coupon: Coupon;
    source: CustomerCouponSource;
    issueKey: string;
    now?: Date;
    staffId?: string | null;
  },
) {
  const now = input.now ?? new Date();
  const key = { customerId: input.customerId, couponId: input.coupon.id, issueKey: input.issueKey };
  // ON CONFLICT DO NOTHING: two requests issuing the same gift at the same moment
  // (double click, overlapping cron runs) end with one row and no unique-key error.
  const inserted = await tx.customerCoupon.createMany({
    data: [
      {
        ...key,
        source: input.source,
        issuedAt: now,
        expiresAt: expiryFor(input.coupon, now),
        issuedByStaffId: input.staffId ?? null,
      },
    ],
    skipDuplicates: true,
  });
  const customerCoupon = await tx.customerCoupon.findUniqueOrThrow({ where: { customerId_couponId_issueKey: key } });
  return { customerCoupon, created: inserted.count === 1 };
}

/** The most recent active coupon configured for an automatic trigger (welcome or birthday). */
export async function triggerCoupon(tx: Tx, trigger: CouponTrigger, now = new Date()) {
  const candidates = await tx.coupon.findMany({
    where: { trigger, active: true },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  return candidates.find((coupon) => couponLive(coupon, now)) ?? null;
}

export async function issueWelcomeCoupon(tx: Tx, customerId: string, now = new Date()) {
  const coupon = await triggerCoupon(tx, "WELCOME", now);
  if (!coupon) return null;
  const { customerCoupon } = await issueCoupon(tx, { customerId, coupon, source: "WELCOME", issueKey: "welcome", now });
  return customerCoupon;
}

/** Tells the client by WhatsApp (or the configured channel) that a coupon is waiting. */
export async function notifyCouponIssued(customerCouponId: string) {
  const record = await db.customerCoupon.findUnique({
    where: { id: customerCouponId },
    include: { coupon: true, customer: true },
  });
  if (!record) return;
  const destination = customerRecipient(record.customer);
  if (!destination) return;
  const settings = await getSalonSettings();
  const label = couponLabel(termsOf(record.coupon), settings.locale, settings.currency);
  const expires = record.expiresAt
    ? formatInTimeZone(record.expiresAt, settings.timezone, settings.locale, { dateStyle: "long" })
    : "sin fecha límite";
  const site = configuredAppUrl() ?? "";
  const firstName = record.customer.name.split(" ")[0] || record.customer.name;
  await enqueueCustomNotification({
    type: "COUPON_AVAILABLE",
    channel: destination.channel,
    recipient: destination.recipient,
    subject: `${settings.name}: tienes un regalo`,
    message: `Hola ${firstName}, tienes ${record.coupon.name} (${label}) en ${settings.name}. Úsalo antes de: ${expires}. Reserva en ${site}/booking`,
    dedupeKey: `coupon-issued:${record.id}`,
    payload: { parameters: [firstName, `${record.coupon.name} (${label})`, expires, `${site}/customer`] },
  });
}

export type ResolvedCoupon = { customerCouponId: string; discountCents: number; couponName: string };

/**
 * Validates and claims a coupon for a booking inside the booking transaction.
 * Wallet coupons need the client's session; public promo codes work for guests
 * too and are limited to one use per client (identified by phone).
 */
export async function claimCouponForBooking(
  tx: Tx,
  input: {
    /** Null only for a price preview of someone who is not a client yet. */
    customerId: string | null;
    authenticatedCustomerId?: string | null;
    customerCouponId?: string | null;
    promoCode?: string | null;
    subtotalCents: number;
    now: Date;
    /** False for a price preview: same checks and math, nothing is claimed or created. */
    commit?: boolean;
  },
): Promise<ResolvedCoupon | null> {
  const { now } = input;
  const commit = input.commit ?? true;
  // One coupon per visit: a wallet coupon and a promo code together is ambiguous.
  if (input.customerCouponId && input.promoCode) {
    throw new AppError("Usa un solo cupón por visita.", 400, "ONE_COUPON_PER_VISIT");
  }
  if (input.customerCouponId) {
    if (!input.authenticatedCustomerId || !input.customerId || input.authenticatedCustomerId !== input.customerId) {
      throw new AppError("Inicia sesión en tu cuenta para usar tus cupones.", 401, "CUSTOMER_SESSION_REQUIRED");
    }
    const owned = await tx.customerCoupon.findFirst({
      where: { id: input.customerCouponId, customerId: input.customerId },
      include: { coupon: true },
    });
    if (!owned || owned.revokedAt || owned.usedAt || (owned.expiresAt && owned.expiresAt <= now)) {
      throw new AppError("Ese cupón ya no está disponible.", 409, "COUPON_UNAVAILABLE");
    }
    const discountCents = couponDiscountCents(termsOf(owned.coupon), input.subtotalCents);
    if (discountCents <= 0) throw minimumError(owned.coupon);
    if (!commit) return { customerCouponId: owned.id, discountCents, couponName: owned.coupon.name };
    const claimed = await tx.customerCoupon.updateMany({
      where: { id: owned.id, usedAt: null, revokedAt: null },
      data: { usedAt: now, discountCents },
    });
    if (claimed.count !== 1) throw new AppError("Ese cupón ya se usó en otra reserva.", 409, "COUPON_UNAVAILABLE");
    return { customerCouponId: owned.id, discountCents, couponName: owned.coupon.name };
  }

  if (!input.promoCode) return null;
  const code = normalizeCouponCode(input.promoCode);
  const coupon = await tx.coupon.findUnique({ where: { code } });
  if (!coupon || !couponLive(coupon, now)) {
    throw new AppError("Ese código no es válido o ya venció.", 404, "COUPON_CODE_INVALID");
  }
  if (coupon.maxRedemptions !== null) {
    const used = await tx.customerCoupon.count({ where: { couponId: coupon.id, usedAt: { not: null } } });
    if (used >= coupon.maxRedemptions) {
      throw new AppError("Este código ya alcanzó su límite de usos.", 409, "COUPON_LIMIT_REACHED");
    }
  }
  const discountCents = couponDiscountCents(termsOf(coupon), input.subtotalCents);
  if (discountCents <= 0) throw minimumError(coupon);
  const existing = input.customerId
    ? await tx.customerCoupon.findUnique({
        where: { customerId_couponId_issueKey: { customerId: input.customerId, couponId: coupon.id, issueKey: "promo" } },
      })
    : null;
  if (existing?.usedAt || existing?.revokedAt) {
    throw new AppError("Ya usaste este código en una visita anterior.", 409, "COUPON_ALREADY_USED");
  }
  if (!commit || !input.customerId) {
    if (commit) throw new AppError("Falta el cliente de la reserva.", 500, "COUPON_CUSTOMER_REQUIRED");
    return { customerCouponId: existing?.id ?? "", discountCents, couponName: coupon.name };
  }
  const record = existing
    ? await tx.customerCoupon.update({ where: { id: existing.id }, data: { usedAt: now, discountCents } })
    : await tx.customerCoupon.create({
        data: {
          customerId: input.customerId,
          couponId: coupon.id,
          source: "PROMO",
          issueKey: "promo",
          issuedAt: now,
          expiresAt: coupon.endsAt,
          usedAt: now,
          discountCents,
        },
      });
  return { customerCouponId: record.id, discountCents, couponName: coupon.name };
}

function minimumError(coupon: Coupon) {
  if (coupon.minSubtotalCents > 0) {
    const amount = formatMoney(coupon.minSubtotalCents);
    return new AppError(`Este cupón aplica en visitas desde ${amount}.`, 409, "COUPON_MINIMUM_NOT_MET");
  }
  return new AppError("Este cupón no aplica a esta visita.", 409, "COUPON_NOT_APPLICABLE");
}

export async function attachCouponToAppointment(tx: Tx, customerCouponId: string, appointmentId: string) {
  await tx.customerCoupon.update({ where: { id: customerCouponId }, data: { appointmentId } });
}

/** Gives a used coupon back when its visit is cancelled or expires unpaid. Safe to call twice. */
export async function restoreCustomerCoupon(tx: Tx, appointmentId: string) {
  const record = await tx.customerCoupon.findUnique({ where: { appointmentId } });
  if (!record) return false;
  await tx.customerCoupon.update({
    where: { id: record.id },
    data: { usedAt: null, appointmentId: null, discountCents: 0 },
  });
  return true;
}

/**
 * Issues this year's birthday coupon to registered clients whose birthday falls
 * in the current month (salon timezone). Runs from the maintenance job; safe to
 * repeat because the issue key includes the year.
 */
export async function issueBirthdayCoupons(now = new Date(), limit = 200) {
  const settings = await getSalonSettings();
  const local = zonedParts(now, settings.timezone);
  const coupon = await triggerCoupon(db, "BIRTHDAY", now);
  if (!coupon) return { issued: 0 };
  const issueKey = `birthday:${local.year}`;
  const customers = await db.customer.findMany({
    where: {
      registeredAt: { not: null },
      birthMonth: local.month,
      coupons: { none: { couponId: coupon.id, issueKey } },
    },
    select: { id: true },
    take: limit,
  });
  let issued = 0;
  for (const customer of customers) {
    const { customerCoupon, created } = await db.$transaction((tx) =>
      issueCoupon(tx, { customerId: customer.id, coupon, source: "BIRTHDAY", issueKey, now }),
    );
    if (created) {
      issued += 1;
      await notifyCouponIssued(customerCoupon.id).catch(() => undefined);
    }
  }
  return { issued };
}

export async function walletForCustomer(customerId: string, now = new Date()) {
  const records = await db.customerCoupon.findMany({
    where: { customerId, revokedAt: null },
    orderBy: [{ usedAt: "asc" }, { expiresAt: "asc" }, { issuedAt: "desc" }],
    include: { coupon: true, appointment: { select: { reference: true, startAt: true } } },
    take: 50,
  });
  return records.map((record) => {
    const expired = !record.usedAt && Boolean(record.expiresAt && record.expiresAt <= now);
    return {
      id: record.id,
      name: record.coupon.name,
      description: record.coupon.description,
      source: record.source,
      terms: termsOf(record.coupon),
      issuedAt: record.issuedAt.toISOString(),
      expiresAt: record.expiresAt?.toISOString() ?? null,
      usedAt: record.usedAt?.toISOString() ?? null,
      discountCents: record.discountCents,
      usedOn: record.appointment ? { reference: record.appointment.reference, startAt: record.appointment.startAt.toISOString() } : null,
      status: record.usedAt ? "USED" : expired ? "EXPIRED" : "AVAILABLE",
    };
  });
}
