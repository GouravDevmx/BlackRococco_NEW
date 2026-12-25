import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { dayOfWeekForLocalDate } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));

import { POST as holdsPost } from "../../app/api/public/holds/route";
import { POST as quotePost } from "../../app/api/public/booking-quote/route";
import { POST as appointmentsPost } from "../../app/api/public/appointments/route";
import { createBooking } from "../../lib/booking/booking-service";
import { computeBookingQuote, type BookingQuote, type QuoteChoices } from "../../lib/booking/quote";
import { normalizePhone } from "../../lib/phone";

/**
 * BR-01: the client sees the exact total and deposit before booking, the quote
 * is read-only, and the booking is refused if the accepted quote is out of date.
 */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-quote";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
const svc = {
  dep450: `${prefix}-dep450`,
  cents: `${prefix}-cents`,
  free: `${prefix}-free`,
  x1: `${prefix}-x1`,
  x2: `${prefix}-x2`,
  x3: `${prefix}-x3`,
};
const cursor: Record<string, number> = {};
const extraTechnicians = [1, 2, 3, 4].map((n) => `${prefix}-tech-x${n}`);
let technicians: string[] = [];
let phoneSeq = 0;
/** The visit each hold token was created for: what the form sends as expectedVisit. */
const visits = new Map<string, { layout: "SEQUENTIAL" | "PARALLEL"; items: { position: number; serviceId: string; technicianId: string; startAt: string }[] }>();

function phone() {
  phoneSeq += 1;
  return `+5233166${String(phoneSeq).padStart(5, "0")}`;
}

function post(body: unknown) {
  return new Request(`${ORIGIN}/api/test`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}

/** Reserves `serviceIds.length` back-to-back half-hour services with one technician. */
function block(count: number) {
  for (const technicianId of technicians) {
    const start = cursor[technicianId] ?? 540;
    if (start + count * 30 <= 1200) {
      cursor[technicianId] = start + count * 30;
      return { technicianId, start };
    }
  }
  throw new Error("Test day is full");
}

async function hold(serviceIds: string[], layout: "SEQUENTIAL" | "PARALLEL" = "SEQUENTIAL") {
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const items = layout === "SEQUENTIAL"
    ? (() => {
        const { technicianId, start } = block(serviceIds.length);
        return serviceIds.map((serviceId, position) => ({ position, serviceId, technicianId, startAt: atLocal(catalog.date, start + position * 30).toISOString() }));
      })()
    : (() => {
        const a = block(1);
        const startAt = atLocal(catalog.date, a.start).toISOString();
        const other = technicians.find((id) => id !== a.technicianId && (cursor[id] ?? 540) <= a.start)!;
        cursor[other] = Math.max(cursor[other] ?? 540, a.start + 30);
        return serviceIds.map((serviceId, position) => ({ position, serviceId, technicianId: position === 0 ? a.technicianId : other, startAt }));
      })();
  const response = await holdsPost(post({ token, layout, items }));
  if (response.status >= 300) throw new Error(`hold failed ${response.status} ${await response.text()}`);
  visits.set(token, { layout, items });
  return token;
}

function quote(holdToken: string, phoneE164: string, choices: QuoteChoices = {}, authenticatedCustomerId: string | null = null, now?: Date) {
  return computeBookingQuote({ holdToken, phone: normalizePhone(phoneE164), authenticatedCustomerId, choices }, now);
}

function book(input: {
  holdToken: string;
  phone: string;
  version: string | null | undefined;
  choices?: QuoteChoices;
  authenticatedCustomerId?: string | null;
  idempotencyKey?: string;
  managementToken?: string;
}) {
  return createBooking({
    name: "Cliente Quote",
    phone: input.phone,
    idempotencyKey: input.idempotencyKey ?? randomUUID(),
    managementToken: input.managementToken ?? `${randomUUID()}${randomUUID()}`,
    holdToken: input.holdToken,
    ...input.choices,
    authenticatedCustomerId: input.authenticatedCustomerId ?? null,
    acceptedQuoteVersion: input.version,
    requireAcceptedQuote: true,
  });
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code: string; status: number; message: string; details?: { quote?: BookingQuote } };
  }
  throw new Error("expected a rejection");
}

let couponSeq = 0;
async function promo(data: Record<string, unknown>) {
  couponSeq += 1;
  const code = `ITQ${couponSeq}${randomUUID().slice(0, 4).toUpperCase()}`;
  await db.coupon.create({ data: { id: `${prefix}-c-${code}`, name: `Promo ${couponSeq}`, code, kind: "PERCENT", value: 15, ...data } as never });
  return code;
}

async function client(points = 0) {
  const e164 = phone();
  const customer = await db.customer.create({
    data: { name: "Clienta Cuenta", phone: e164, phoneE164: e164, email: `${prefix}-${e164.slice(1)}@example.test`, registeredAt: new Date() },
  });
  if (points) await db.loyaltyAccount.create({ data: { customerId: customer.id, points } });
  return customer;
}

async function walletCoupon(customerId: string, data: Record<string, unknown> = {}) {
  couponSeq += 1;
  const coupon = await db.coupon.create({ data: { id: `${prefix}-w-${couponSeq}-${randomUUID().slice(0, 6)}`, name: `Regalo ${couponSeq}`, kind: "FIXED", value: 5000, ...data } as never });
  return db.customerCoupon.create({ data: { customerId, couponId: coupon.id, source: "STAFF", issueKey: `staff:${randomUUID()}` } });
}

async function packageFor(customerId: string, serviceId: string, uses = 1, window?: { startsAt?: Date; expiresAt?: Date }) {
  const offer = await db.offerPlan.create({
    data: { id: `${prefix}-offer-${randomUUID().slice(0, 8)}`, type: "PACKAGE", name: "Paquete prueba", priceCents: 30000, services: { create: { serviceId, quantity: uses } } },
  });
  return db.customerPlan.create({
    data: {
      customerId,
      offerPlanId: offer.id,
      status: "ACTIVE",
      startsAt: window?.startsAt ?? new Date(Date.now() - 60_000),
      expiresAt: window?.expiresAt ?? new Date(Date.now() + 30 * 86_400_000),
      credits: { create: { serviceId, totalUses: uses, remainingUses: uses } },
    },
  });
}

async function snapshot() {
  const [customers, customerCoupons, usedCoupons, loyalty, payments, appointments] = await Promise.all([
    db.customer.count(),
    db.customerCoupon.count(),
    db.customerCoupon.count({ where: { usedAt: { not: null } } }),
    db.loyaltyTransaction.count(),
    db.payment.count(),
    db.appointment.count(),
  ]);
  return { customers, customerCoupons, usedCoupons, loyalty, payments, appointments };
}

describeDb("BR-01 booking quote", () => {
  beforeAll(async () => {
    Object.assign(process.env, { PAYMENT_PROVIDER: "manual", NOTIFICATION_PROVIDER: "none", CALENDAR_PROVIDER: "none", NEXT_PUBLIC_APP_URL: ORIGIN });
    catalog = await createTestCatalog(prefix);
    await db.service.createMany({
      data: [
        { id: svc.dep450, name: "Manicure con anticipo", category: "Manos", priceCents: 45000, durationMinutes: 30, depositCents: 15000 },
        { id: svc.cents, name: "Servicio con centavos", category: "Manos", priceCents: 45050, durationMinutes: 30, depositCents: 0 },
        { id: svc.free, name: "Valoración sin costo", category: "Manos", priceCents: 0, durationMinutes: 30, depositCents: 0 },
        ...[svc.x1, svc.x2, svc.x3].map((id, index) => ({ id, name: `Extra ${index + 1}`, category: "Extras", priceCents: 1000, durationMinutes: 30, depositCents: 0 })),
      ],
    });
    // More specialists on the test day, so every test gets its own free time.
    await db.technician.createMany({ data: extraTechnicians.map((id, index) => ({ id, name: `Especialista ${index + 1}` })) });
    const dayOfWeek = dayOfWeekForLocalDate(catalog.date);
    await db.workSchedule.createMany({
      data: extraTechnicians.map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeek}`, technicianId, dayOfWeek, startMinutes: 540, endMinutes: 1200 })),
    });
    technicians = [catalog.technicianAId, catalog.technicianBId, ...extraTechnicians];
    await db.technicianService.createMany({
      data: technicians.flatMap((technicianId) => Object.values(svc).map((serviceId) => ({ technicianId, serviceId }))),
    });
  });
  afterAll(async () => {
    await db.customerCoupon.deleteMany({ where: { couponId: { startsWith: `${prefix}-` } } });
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233166" } } });
    await db.coupon.deleteMany({ where: { id: { startsWith: `${prefix}-` } } });
  });

  describe("amounts", () => {
    it("MXN $450 with a 15% promo and a $150 deposit: $67.50 off, $382.50 total, $150 now, $232.50 at the salon", async () => {
      const code = await promo({ value: 15 });
      const token = await hold([svc.dep450]);
      const guest = phone();
      const q = await quote(token, guest, { promoCode: code.toLowerCase() });
      expect(q).toMatchObject({ currency: "MXN", subtotalCents: 45000, couponDiscountCents: 6750, totalCents: 38250, depositCents: 15000, balanceCents: 23250 });
      expect(q.version).toMatch(/^[A-Za-z0-9_-]{30,}$/);
      const created = await book({ holdToken: token, phone: guest, version: q.version, choices: { promoCode: code } });
      const stored = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { payments: true } });
      expect(stored.bookedPriceCents - stored.discountCents).toBe(38250);
      expect(stored.bookedDepositCents).toBe(15000);
      expect(stored.payments).toHaveLength(1);
      expect(stored.payments[0].amountCents).toBe(15000);
      expect(created.appointment.netPriceCents).toBe(38250);
    });

    it("total of $80 with a listed $150 deposit: deposit $80, balance $0", async () => {
      const code = await promo({ kind: "FIXED", value: 37000 });
      const token = await hold([svc.dep450]);
      const guest = phone();
      const q = await quote(token, guest, { promoCode: code });
      expect(q).toMatchObject({ totalCents: 8000, depositCents: 8000, balanceCents: 0 });
      const created = await book({ holdToken: token, phone: guest, version: q.version, choices: { promoCode: code } });
      const stored = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { payments: true } });
      expect(stored.payments[0].amountCents).toBe(8000);
    });

    it("a discount down to exactly zero: no deposit, no payment, confirmed on submit", async () => {
      const code = await promo({ value: 100 });
      const token = await hold([svc.dep450]);
      const guest = phone();
      const q = await quote(token, guest, { promoCode: code });
      expect(q).toMatchObject({ totalCents: 0, depositCents: 0, balanceCents: 0 });
      const created = await book({ holdToken: token, phone: guest, version: q.version, choices: { promoCode: code } });
      const stored = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { payments: true } });
      expect(stored.status).toBe("CONFIRMED");
      expect(stored.paymentStatus).toBe("NOT_REQUIRED");
      expect(stored.payments).toHaveLength(0);
    });

    it("a free service: zero total, confirmed, no payment", async () => {
      const token = await hold([svc.free]);
      const guest = phone();
      const q = await quote(token, guest);
      expect(q).toMatchObject({ subtotalCents: 0, totalCents: 0, depositCents: 0 });
      const created = await book({ holdToken: token, phone: guest, version: q.version });
      expect(created.appointment.status).toBe("CONFIRMED");
    });

    it("$450.50 with 15%: the server rounds the discount down to the cent and every layer agrees", async () => {
      const code = await promo({ value: 15 });
      const token = await hold([svc.cents]);
      const guest = phone();
      const q = await quote(token, guest, { promoCode: code });
      // 15% of 45050 = 6757.5 → 6757 (existing rule: floor)
      expect(q).toMatchObject({ subtotalCents: 45050, couponDiscountCents: 6757, totalCents: 38293, depositCents: 0, balanceCents: 38293 });
      const created = await book({ holdToken: token, phone: guest, version: q.version, choices: { promoCode: code } });
      expect(created.appointment.netPriceCents).toBe(q.totalCents);
      expect(created.appointment.couponDiscountCents).toBe(q.couponDiscountCents);
    });

    it("package credit, then coupon on the post-package subtotal, then points on the rest", async () => {
      const owner = await client(100);
      const plan = await packageFor(owner.id, svc.dep450);
      const token = await hold([svc.dep450, svc.cents]);
      // Pre-package subtotal is 90050; post-package is 45050. A 45051 minimum must not qualify.
      const tooHigh = await promo({ value: 10, minSubtotalCents: 45051 });
      const failed = await rejection(quote(token, owner.phoneE164!, { customerPlanId: plan.id, promoCode: tooHigh }, owner.id));
      expect(failed.code).toBe("COUPON_MINIMUM_NOT_MET");
      const exact = await promo({ value: 10, minSubtotalCents: 45050 });
      const choices = { customerPlanId: plan.id, promoCode: exact, loyaltyPointsToRedeem: 30 };
      const q = await quote(token, owner.phoneE164!, choices, owner.id);
      expect(q).toMatchObject({
        subtotalCents: 90050,
        planDiscountCents: 45000,
        couponDiscountCents: 4505,
        loyaltyDiscountCents: 3000,
        totalCents: 37545,
        depositCents: 15000,
        balanceCents: 22545,
      });
      const created = await book({ holdToken: token, phone: owner.phoneE164!, version: q.version, choices, authenticatedCustomerId: owner.id });
      expect(created.appointment.netPriceCents).toBe(37545);
      const credit = await db.customerPlanCredit.findFirstOrThrow({ where: { customerPlanId: plan.id } });
      expect(credit.remainingUses).toBe(0);
      expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(70);
    });

    it("coupon minimum one cent below, at and above; fixed, percent, 100% and capped", async () => {
      const token = await hold([svc.dep450]);
      const guest = phone();
      expect((await rejection(quote(token, guest, { promoCode: await promo({ minSubtotalCents: 45001 }) }))).code).toBe("COUPON_MINIMUM_NOT_MET");
      expect((await quote(token, guest, { promoCode: await promo({ minSubtotalCents: 45000 }) })).couponDiscountCents).toBe(6750);
      expect((await quote(token, guest, { promoCode: await promo({ minSubtotalCents: 44999 }) })).couponDiscountCents).toBe(6750);
      expect((await quote(token, guest, { promoCode: await promo({ kind: "FIXED", value: 12550, minSubtotalCents: 45000 }) })).totalCents).toBe(32450);
      expect((await quote(token, guest, { promoCode: await promo({ value: 100 }) })).totalCents).toBe(0);
      expect((await quote(token, guest, { promoCode: await promo({ value: 50, maxDiscountCents: 10000 }) })).couponDiscountCents).toBe(10000);
      expect((await quote(token, guest, { promoCode: await promo({ kind: "FIXED", value: 99999 }) })).totalCents).toBe(0);
    });
  });

  describe("time boundaries (T−1 ms, T, T+1 ms)", () => {
    it("coupon start is inclusive and end is exclusive", async () => {
      const T = new Date(Date.now() + 60_000);
      const token = await hold([svc.dep450]);
      const guest = phone();
      const starts = await promo({ startsAt: T });
      expect((await rejection(quote(token, guest, { promoCode: starts }, null, new Date(T.getTime() - 1)))).code).toBe("COUPON_CODE_INVALID");
      expect((await quote(token, guest, { promoCode: starts }, null, T)).couponDiscountCents).toBe(6750);
      expect((await quote(token, guest, { promoCode: starts }, null, new Date(T.getTime() + 1))).couponDiscountCents).toBe(6750);
      const ends = await promo({ endsAt: T });
      expect((await quote(token, guest, { promoCode: ends }, null, new Date(T.getTime() - 1))).couponDiscountCents).toBe(6750);
      expect((await rejection(quote(token, guest, { promoCode: ends }, null, T))).code).toBe("COUPON_CODE_INVALID");
      expect((await rejection(quote(token, guest, { promoCode: ends }, null, new Date(T.getTime() + 1)))).code).toBe("COUPON_CODE_INVALID");
    });

    it("package start is inclusive and expiry is exclusive", async () => {
      const T = new Date(Date.now() + 60_000);
      const owner = await client();
      const token = await hold([svc.dep450]);
      const startsLater = await packageFor(owner.id, svc.dep450, 1, { startsAt: T });
      expect((await rejection(quote(token, owner.phoneE164!, { customerPlanId: startsLater.id }, owner.id, new Date(T.getTime() - 1)))).code).toBe("CUSTOMER_PLAN_INACTIVE");
      expect((await quote(token, owner.phoneE164!, { customerPlanId: startsLater.id }, owner.id, T)).planDiscountCents).toBe(45000);
      const expires = await packageFor(owner.id, svc.dep450, 1, { expiresAt: T });
      expect((await quote(token, owner.phoneE164!, { customerPlanId: expires.id }, owner.id, new Date(T.getTime() - 1))).planDiscountCents).toBe(45000);
      expect((await rejection(quote(token, owner.phoneE164!, { customerPlanId: expires.id }, owner.id, T))).code).toBe("CUSTOMER_PLAN_INACTIVE");
      expect((await rejection(quote(token, owner.phoneE164!, { customerPlanId: expires.id }, owner.id, new Date(T.getTime() + 1)))).code).toBe("CUSTOMER_PLAN_INACTIVE");
    });

    it("a hold is usable until its expiry instant and not at it", async () => {
      const token = await hold([svc.dep450]);
      const { expiresAt } = await db.bookingHold.findFirstOrThrow({ orderBy: { createdAt: "desc" }, where: { items: { some: { serviceId: svc.dep450 } } } });
      const guest = phone();
      expect((await quote(token, guest, {}, null, new Date(expiresAt.getTime() - 1))).totalCents).toBe(45000);
      expect((await rejection(quote(token, guest, {}, null, expiresAt))).code).toBe("HOLD_EXPIRED");
      expect((await rejection(quote(token, guest, {}, null, new Date(expiresAt.getTime() + 1)))).code).toBe("HOLD_EXPIRED");
    });
  });

  describe("points", () => {
    it("0 opts out, below minimum fails, exact minimum passes, more than the balance or the remaining price fails, nothing is spent", async () => {
      const owner = await client(60);
      const token = await hold([svc.dep450]);
      const at = (points: number) => quote(token, owner.phoneE164!, { loyaltyPointsToRedeem: points }, owner.id);
      expect((await at(0)).loyaltyDiscountCents).toBe(0);
      expect((await rejection(at(19))).code).toBe("LOYALTY_MINIMUM_NOT_MET");
      expect((await at(20)).loyaltyDiscountCents).toBe(2000);
      expect((await rejection(at(61))).code).toBe("LOYALTY_POINTS_UNAVAILABLE");
      expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(60);
      const rich = await client(1000);
      const richToken = await hold([svc.dep450]);
      expect((await rejection(quote(richToken, rich.phoneE164!, { loyaltyPointsToRedeem: 451 }, rich.id))).code).toBe("LOYALTY_POINTS_UNAVAILABLE");
      expect((await quote(richToken, rich.phoneE164!, { loyaltyPointsToRedeem: 450 }, rich.id)).totalCents).toBe(0);
    });

    it("fractions, negatives and out-of-range values are rejected by the API", async () => {
      const token = await hold([svc.dep450]);
      for (const loyaltyPointsToRedeem of [1.5, -1, 2_000_000]) {
        const response = await quotePost(post({ holdToken: token, phone: "3316699901", loyaltyPointsToRedeem, expectedVisit: visits.get(token) }));
        expect(response.status).toBe(400);
      }
    });

    it("a guest cannot use points", async () => {
      const token = await hold([svc.dep450]);
      expect((await rejection(quote(token, phone(), { loyaltyPointsToRedeem: 20 }))).code).toBe("CUSTOMER_SESSION_REQUIRED");
    });
  });

  describe("eligibility, with no state change", () => {
    it("rejects private or foreign benefits, a used promo, and two coupons at once", async () => {
      const owner = await client();
      const other = await client();
      const ownWallet = await walletCoupon(owner.id);
      const otherWallet = await walletCoupon(other.id);
      const otherPlan = await packageFor(other.id, svc.dep450);
      const token = await hold([svc.dep450]);
      const before = await snapshot();
      // Guest with a private wallet coupon.
      expect((await rejection(quote(token, phone(), { customerCouponId: ownWallet.id }))).code).toBe("CUSTOMER_SESSION_REQUIRED");
      // Signed in, but another client's coupon or package.
      expect((await rejection(quote(token, owner.phoneE164!, { customerCouponId: otherWallet.id }, owner.id))).code).toBe("COUPON_UNAVAILABLE");
      expect((await rejection(quote(token, owner.phoneE164!, { customerPlanId: otherPlan.id }, owner.id))).code).toBe("CUSTOMER_PLAN_FORBIDDEN");
      // Signed in as one client but booking with another client's phone.
      expect((await rejection(quote(token, other.phoneE164!, { customerCouponId: ownWallet.id }, owner.id))).code).toBe("CUSTOMER_SESSION_REQUIRED");
      // One coupon per visit.
      const code = await promo({});
      expect((await rejection(quote(token, owner.phoneE164!, { customerCouponId: ownWallet.id, promoCode: code }, owner.id))).code).toBe("ONE_COUPON_PER_VISIT");
      // Own wallet coupon works.
      expect((await quote(token, owner.phoneE164!, { customerCouponId: ownWallet.id }, owner.id)).couponDiscountCents).toBe(5000);
      expect(await snapshot()).toEqual(before);
    });

    it("a promo already used is caught at quote time", async () => {
      const code = await promo({});
      const guest = phone();
      const first = await hold([svc.dep450]);
      const q = await quote(first, guest, { promoCode: code });
      await book({ holdToken: first, phone: guest, version: q.version, choices: { promoCode: code } });
      const second = await hold([svc.dep450]);
      expect((await rejection(quote(second, guest, { promoCode: code }))).code).toBe("COUPON_ALREADY_USED");
    });

    it("the quote itself creates, claims and spends nothing and does not extend the hold", async () => {
      const owner = await client(100);
      const wallet = await walletCoupon(owner.id);
      const plan = await packageFor(owner.id, svc.dep450);
      const token = await hold([svc.dep450]);
      const holdBefore = await db.bookingHold.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
      const before = await snapshot();
      await quote(token, phone(), {});
      await quote(token, owner.phoneE164!, { customerCouponId: wallet.id, loyaltyPointsToRedeem: 20, customerPlanId: plan.id }, owner.id).catch(() => undefined);
      expect(await snapshot()).toEqual(before);
      expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } })).usedAt).toBeNull();
      expect((await db.customerPlanCredit.findFirstOrThrow({ where: { customerPlanId: plan.id } })).remainingUses).toBe(1);
      expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(100);
      expect((await db.bookingHold.findUniqueOrThrow({ where: { id: holdBefore.id } })).expiresAt).toEqual(holdBefore.expiresAt);
    });
  });

  describe("selection size", () => {
    it("quotes one and six services, sequential and parallel; empty and seven are validation errors", async () => {
      const one = await hold([svc.dep450]);
      expect((await quote(one, phone())).subtotalCents).toBe(45000);
      // Each service once per visit (existing rule), six different ones back to back.
      const six = await hold([svc.dep450, svc.cents, svc.free, svc.x1, svc.x2, svc.x3]);
      expect((await quote(six, phone())).subtotalCents).toBe(93050);
      const repeated = await holdsPost(post({
        token: "r".repeat(64),
        layout: "SEQUENTIAL",
        items: [0, 1].map((position) => ({ position, serviceId: svc.free, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, 1140 + position * 30).toISOString() })),
      }));
      expect(repeated.status).toBe(400);
      const parallel = await hold([svc.dep450, svc.cents], "PARALLEL");
      expect((await quote(parallel, phone())).subtotalCents).toBe(90050);
      const empty = await holdsPost(post({ token: "e".repeat(64), layout: "SEQUENTIAL", items: [] }));
      expect(empty.status).toBe(400);
      const seven = await holdsPost(post({
        token: "s".repeat(64),
        layout: "SEQUENTIAL",
        items: Array.from({ length: 7 }, (_, position) => ({ position, serviceId: svc.free, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 540 + position * 30).toISOString() })),
      }));
      expect(seven.status).toBe(400);
      const malformed = await quotePost(post({ holdToken: 12, phone: [] }));
      expect(malformed.status).toBe(400);
    });
  });

  describe("accepting the quote at booking time", () => {
    it("a missing or outdated version books nothing and returns the current quote", async () => {
      const token = await hold([svc.dep450]);
      const guest = phone();
      const before = await snapshot();
      const missing = await rejection(book({ holdToken: token, phone: guest, version: null }));
      expect(missing.code).toBe("QUOTE_CHANGED");
      expect(missing.details?.quote?.totalCents).toBe(45000);
      expect((await rejection(book({ holdToken: token, phone: guest, version: "x".repeat(43) }))).code).toBe("QUOTE_CHANGED");
      expect(await snapshot()).toEqual(before);
      const created = await book({ holdToken: token, phone: guest, version: missing.details!.quote!.version });
      expect(created.created).toBe(true);
    });

    it("a price, deposit or points change after the quote refuses the old acceptance and rolls everything back", async () => {
      const owner = await client(100);
      const plan = await packageFor(owner.id, svc.dep450);
      const code = await promo({ value: 10 });
      const token = await hold([svc.dep450, svc.cents]);
      const choices = { customerPlanId: plan.id, promoCode: code, loyaltyPointsToRedeem: 20 };
      const q = await quote(token, owner.phoneE164!, choices, owner.id);
      await db.service.update({ where: { id: svc.cents }, data: { priceCents: 46000 } });
      try {
        const changed = await rejection(book({ holdToken: token, phone: owner.phoneE164!, version: q.version, choices, authenticatedCustomerId: owner.id }));
        expect(changed.code).toBe("QUOTE_CHANGED");
        expect(changed.details?.quote?.subtotalCents).toBe(91000);
        // The coupon claim, package credit and points taken before the check were rolled back.
        expect(await db.customerCoupon.count({ where: { coupon: { code }, usedAt: { not: null } } })).toBe(0);
        expect((await db.customerPlanCredit.findFirstOrThrow({ where: { customerPlanId: plan.id } })).remainingUses).toBe(1);
        expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(100);
        expect(await db.appointment.count({ where: { customerId: owner.id } })).toBe(0);
        // Accepting the revised quote books it.
        const created = await book({ holdToken: token, phone: owner.phoneE164!, version: changed.details!.quote!.version, choices, authenticatedCustomerId: owner.id });
        expect(created.appointment.netPriceCents).toBe(changed.details!.quote!.totalCents);
      } finally {
        await db.service.update({ where: { id: svc.cents }, data: { priceCents: 45050 } });
      }

      const depositToken = await hold([svc.dep450]);
      const guest = phone();
      const dq = await quote(depositToken, guest);
      await db.service.update({ where: { id: svc.dep450 }, data: { depositCents: 20000 } });
      try {
        expect((await rejection(book({ holdToken: depositToken, phone: guest, version: dq.version }))).code).toBe("QUOTE_CHANGED");
      } finally {
        await db.service.update({ where: { id: svc.dep450 }, data: { depositCents: 15000 } });
      }

      const spender = await client(40);
      const pointsToken = await hold([svc.dep450]);
      const pq = await quote(pointsToken, spender.phoneE164!, { loyaltyPointsToRedeem: 30 }, spender.id);
      await db.loyaltyAccount.update({ where: { customerId: spender.id }, data: { points: 20 } });
      expect((await rejection(book({ holdToken: pointsToken, phone: spender.phoneE164!, version: pq.version, choices: { loyaltyPointsToRedeem: 30 }, authenticatedCustomerId: spender.id }))).code).toBe("LOYALTY_POINTS_UNAVAILABLE");
    });

    it("acceptance is bound to the identity and the benefit choices", async () => {
      const code = await promo({});
      const token = await hold([svc.dep450]);
      const guest = phone();
      const withPromo = await quote(token, guest, { promoCode: code });
      // Same version, but without the promo or with another phone, is refused.
      expect((await rejection(book({ holdToken: token, phone: guest, version: withPromo.version }))).code).toBe("QUOTE_CHANGED");
      expect((await rejection(book({ holdToken: token, phone: phone(), version: withPromo.version, choices: { promoCode: code } }))).code).toBe("QUOTE_CHANGED");
      // The version from another hold is refused too.
      const otherToken = await hold([svc.dep450]);
      expect((await rejection(book({ holdToken: otherToken, phone: guest, version: withPromo.version, choices: { promoCode: code } }))).code).toBe("QUOTE_CHANGED");
    });

    it("same-key replay returns the booking even after the hold is consumed and the quote is stale", async () => {
      const token = await hold([svc.dep450]);
      const guest = phone();
      const q = await quote(token, guest);
      const idempotencyKey = randomUUID();
      const managementToken = `${randomUUID()}${randomUUID()}`;
      const first = await book({ holdToken: token, phone: guest, version: q.version, idempotencyKey, managementToken });
      const replay = await book({ holdToken: token, phone: guest, version: "stale-version-stale-version", idempotencyKey, managementToken });
      expect(replay.created).toBe(false);
      expect(replay.appointment.reference).toBe(first.appointment.reference);
      const stored = await db.appointment.findMany({ where: { idempotencyKey }, include: { payments: true } });
      expect(stored).toHaveLength(1);
      expect(stored[0].payments).toHaveLength(1);
    });

    it("double submit at the same moment creates one appointment and one deposit", async () => {
      const token = await hold([svc.dep450]);
      const guest = phone();
      const q = await quote(token, guest);
      const idempotencyKey = randomUUID();
      const managementToken = `${randomUUID()}${randomUUID()}`;
      const results = await Promise.allSettled([1, 2, 3].map(() => book({ holdToken: token, phone: guest, version: q.version, idempotencyKey, managementToken })));
      const ok = results.filter((result) => result.status === "fulfilled");
      expect(ok.length).toBeGreaterThanOrEqual(1);
      const stored = await db.appointment.findMany({ where: { idempotencyKey }, include: { payments: true } });
      expect(stored).toHaveLength(1);
      expect(stored[0].payments).toHaveLength(1);
    });

    it("the public route requires the accepted version and answers QUOTE_CHANGED with the quote", async () => {
      const token = await hold([svc.dep450]);
      const guest = "3316699902";
      const response = await appointmentsPost(post({
        name: "Ruta Pública",
        phone: guest,
        idempotencyKey: randomUUID(),
        managementToken: `${randomUUID()}${randomUUID()}`,
        holdToken: token,
        expectedVisit: visits.get(token),
        policyAccepted: true,
      }));
      expect(response.status).toBe(409);
      const body = (await response.json()) as { code: string; details: { quote: BookingQuote } };
      expect(body.code).toBe("QUOTE_CHANGED");
      expect(body.details.quote.totalCents).toBe(45000);
    });
  });

  describe("competition for limited benefits", () => {
    it("two clients race for the last promo use: one books, the loser keeps her points", async () => {
      const code = await promo({ maxRedemptions: 1 });
      const [a, b] = [await client(50), await client(50)];
      const [ta, tb] = [await hold([svc.dep450]), await hold([svc.dep450])];
      const choices = { promoCode: code, loyaltyPointsToRedeem: 20 };
      const [qa, qb] = [await quote(ta, a.phoneE164!, choices, a.id), await quote(tb, b.phoneE164!, choices, b.id)];
      const results = await Promise.allSettled([
        book({ holdToken: ta, phone: a.phoneE164!, version: qa.version, choices, authenticatedCustomerId: a.id }),
        book({ holdToken: tb, phone: b.phoneE164!, version: qb.version, choices, authenticatedCustomerId: b.id }),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const points = await db.loyaltyAccount.findMany({ where: { customerId: { in: [a.id, b.id] } }, orderBy: { points: "asc" } });
      expect(points.map((account) => account.points)).toEqual([30, 50]);
      expect(await db.customerCoupon.count({ where: { coupon: { code }, usedAt: { not: null } } })).toBe(1);
    });

    it("two bookings race for one package credit: one gets it, the credit never goes negative", async () => {
      const owner = await client();
      const plan = await packageFor(owner.id, svc.dep450, 1);
      const [t1, t2] = [await hold([svc.dep450]), await hold([svc.dep450])];
      const choices = { customerPlanId: plan.id };
      const [q1, q2] = [await quote(t1, owner.phoneE164!, choices, owner.id), await quote(t2, owner.phoneE164!, choices, owner.id)];
      const results = await Promise.allSettled([
        book({ holdToken: t1, phone: owner.phoneE164!, version: q1.version, choices, authenticatedCustomerId: owner.id }),
        book({ holdToken: t2, phone: owner.phoneE164!, version: q2.version, choices, authenticatedCustomerId: owner.id }),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect((await db.customerPlanCredit.findFirstOrThrow({ where: { customerPlanId: plan.id } })).remainingUses).toBe(0);
    });
  });
  describe("the quote and the booking are bound to the visit on screen (1.4.1)", () => {
    const later = (visit: NonNullable<ReturnType<typeof visits.get>>, minutes: number) => ({
      ...visit,
      items: visit.items.map((item) => ({ ...item, startAt: new Date(new Date(item.startAt).getTime() + minutes * 60_000).toISOString() })),
    });

    it("the quote names the held visit, and a different expected visit is refused", async () => {
      const token = await hold([svc.dep450]);
      const visit = visits.get(token)!;
      const q = await computeBookingQuote({ holdToken: token, phone: normalizePhone(phone()), authenticatedCustomerId: null, choices: {}, expectedVisit: visit });
      expect(q.layout).toBe("SEQUENTIAL");
      expect(q.items).toEqual(visit.items);
      for (const wrong of [
        later(visit, 30), // another time
        { ...visit, items: visit.items.map((item) => ({ ...item, technicianId: catalog.technicianBId })) }, // another specialist
        { ...visit, items: visit.items.map((item) => ({ ...item, serviceId: svc.free })) }, // another service
        { ...visit, items: [...visit.items, { ...visit.items[0], position: 1 }] }, // an extra service
      ]) {
        const error = await rejection(computeBookingQuote({ holdToken: token, phone: normalizePhone(phone()), authenticatedCustomerId: null, choices: {}, expectedVisit: wrong }));
        expect(error.code).toBe("HOLD_MISMATCH");
      }
    });

    it("the public quote route requires the expected visit and answers HOLD_MISMATCH for another one", async () => {
      const token = await hold([svc.dep450]);
      expect((await quotePost(post({ holdToken: token, phone: "3316699902" }))).status).toBe(400);
      const mismatch = await quotePost(post({ holdToken: token, phone: "3316699902", expectedVisit: later(visits.get(token)!, 30) }));
      expect(mismatch.status).toBe(409);
      expect(((await mismatch.json()) as { code: string }).code).toBe("HOLD_MISMATCH");
      const ok = await quotePost(post({ holdToken: token, phone: "3316699902", expectedVisit: visits.get(token) }));
      expect(ok.status).toBe(200);
    });

    it("if the hold moved after the client chose, the booking is refused and nothing is saved", async () => {
      const guest = phone();
      const token = await hold([svc.dep450]);
      const shown = visits.get(token)!;
      const q = await computeBookingQuote({ holdToken: token, phone: normalizePhone(guest), authenticatedCustomerId: null, choices: {}, expectedVisit: shown });
      // The same token now holds another time (what a reordered hold reply used to cause).
      const moved = later(shown, 30);
      cursor[shown.items[0].technicianId] += 30; // keep later tests off the moved slot
      const free = await db.appointmentItem.count({ where: { technicianId: moved.items[0].technicianId, startAt: new Date(moved.items[0].startAt) } });
      expect(free).toBe(0);
      const response = await holdsPost(post({ token, layout: moved.layout, items: moved.items }));
      expect(response.status).toBe(201);
      const before = await db.appointment.count({ where: { customer: { phoneE164: guest } } });
      const error = await rejection(createBooking({
        name: "Cliente Quote", phone: guest, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`,
        holdToken: token, acceptedQuoteVersion: q.version, requireAcceptedQuote: true, expectedVisit: shown,
      }));
      expect(error.code).toBe("HOLD_MISMATCH");
      expect(await db.appointment.count({ where: { customer: { phoneE164: guest } } })).toBe(before);
      // Even naming the moved visit, the old price acceptance does not carry over.
      const stale = await rejection(createBooking({
        name: "Cliente Quote", phone: guest, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`,
        holdToken: token, acceptedQuoteVersion: q.version, requireAcceptedQuote: true, expectedVisit: moved,
      }));
      expect(stale.code).toBe("QUOTE_CHANGED");
      expect(await db.appointment.count({ where: { customer: { phoneE164: guest } } })).toBe(before);
    });

    it("the public booking route requires the expected visit and saves exactly that time", async () => {
      const guest = phone();
      const token = await hold([svc.dep450]);
      const visit = visits.get(token)!;
      const body = { name: "Ruta Pública", phone: guest, holdToken: token, policyAccepted: true };
      const q = await computeBookingQuote({ holdToken: token, phone: normalizePhone(guest), authenticatedCustomerId: null, choices: {}, expectedVisit: visit });
      const missing = await appointmentsPost(post({ ...body, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, acceptedQuoteVersion: q.version }));
      expect(missing.status).toBe(400);
      const created = await appointmentsPost(post({ ...body, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, acceptedQuoteVersion: q.version, expectedVisit: visit }));
      expect(created.status).toBe(201);
      const { appointment } = (await created.json()) as { appointment: { reference: string } };
      const saved = await db.appointment.findUniqueOrThrow({ where: { reference: appointment.reference }, include: { items: { orderBy: { position: "asc" } } } });
      expect(saved.items.map((item) => [item.position, item.serviceId, item.technicianId, item.startAt.toISOString()]))
        .toEqual(visit.items.map((item) => [item.position, item.serviceId, item.technicianId, item.startAt]));
    });
  });
});
