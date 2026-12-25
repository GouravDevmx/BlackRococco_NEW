import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
const staff = vi.hoisted(() => ({
  user: { id: "it-race-owner", name: "Owner", email: "it-race-owner@example.test", role: "OWNER" as const, technicianId: null as string | null, mustChangePassword: false },
}));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return { ...actual, requirePermission: vi.fn(async () => staff.user), requireStaff: vi.fn(async () => staff.user) };
});

import { POST as signupPost } from "../../app/api/customer/auth/signup/route";
import { POST as verifyPost } from "../../app/api/customer/auth/verify/route";
import { POST as assignPost } from "../../app/api/admin/customer-coupons/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import { cancelAppointmentForAuthenticatedCustomer } from "../../lib/booking/appointment-service";
import { issueBirthdayCoupons, issueCoupon } from "../../lib/coupons/service";
import { getSalonSettings } from "../../lib/settings";
import { zonedParts } from "../../lib/timezone";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-race";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
let slot = 0;
let phoneSeq = 0;

function nextSlot() {
  const index = slot++;
  return { technicianId: index % 2 ? catalog.technicianBId : catalog.technicianAId, minute: 540 + 30 * Math.floor(index / 2) };
}
function phone() {
  phoneSeq += 1;
  return `+5233177${String(phoneSeq).padStart(5, "0")}`;
}
function json(method: string, body: unknown) {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
async function customer() {
  const e164 = phone();
  return db.customer.create({ data: { name: "Race Client", phone: e164, phoneE164: e164, email: `${prefix}-${e164.slice(1)}@example.test`, registeredAt: new Date() } });
}
function booking(owner: { phone: string; id?: string }, extra: Record<string, unknown> = {}, at = nextSlot()) {
  return {
    name: "Race Client",
    phone: owner.phone,
    email: `${prefix}-${owner.phone.replace(/\D/g, "")}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    layout: "SEQUENTIAL" as const,
    items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId: at.technicianId, startAt: atLocal(catalog.date, at.minute) }],
    authenticatedCustomerId: owner.id,
    ...extra,
  };
}
async function coupon(data: Record<string, unknown>) {
  return db.coupon.create({ data: { id: `${prefix}-${randomUUID()}`, name: "IT Race coupon", kind: "FIXED", value: 1000, ...data } as never });
}
function outcomes(results: PromiseSettledResult<unknown>[]) {
  const ok = results.filter((result) => result.status === "fulfilled").length;
  const codes = results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => (result.reason as { code?: string; status?: number }).code ?? String(result.reason));
  return { ok, codes };
}
/** Server errors are bugs; 4xx conflicts are the expected answer for the losers of a race. */
function noServerErrors(codes: string[]) {
  expect(codes.filter((code) => code === "INTERNAL_ERROR" || !/^[A-Z_]+$/.test(code))).toEqual([]);
}

describeDb("concurrency: simultaneous requests", () => {
  beforeAll(async () => {
    Object.assign(process.env, {
      CUSTOMER_AUTH_CHANNEL: "console",
      EXPOSE_DEV_AUTH_CODE: "true",
      NOTIFICATION_PROVIDER: "none",
      PAYMENT_PROVIDER: "manual",
      CALENDAR_PROVIDER: "none",
      NEXT_PUBLIC_APP_URL: ORIGIN,
    });
    catalog = await createTestCatalog(prefix);
    await db.staffUser.upsert({
      where: { id: staff.user.id },
      create: { id: staff.user.id, name: "Owner", email: staff.user.email, passwordHash: "x", role: "OWNER", active: true, mustChangePassword: false },
      update: {},
    });
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233177" } } });
    await db.customerAuthChallenge.deleteMany({ where: { phoneE164: { startsWith: "+5233177" } } });
    await db.customerCoupon.deleteMany({ where: { couponId: { startsWith: `${prefix}-` } } });
    await db.coupon.deleteMany({ where: { id: { startsWith: `${prefix}-` } } });
    await db.coupon.deleteMany({ where: { name: "IT Race birthday" } });
  });
  beforeEach(() => jar.clear());

  it("one wallet coupon used in two bookings at the same moment: exactly one gets it", async () => {
    const owner = await customer();
    const gift = await coupon({ value: 5000 });
    const { customerCoupon } = await db.$transaction((tx) => issueCoupon(tx, { customerId: owner.id, coupon: gift, source: "STAFF", issueKey: "staff:race" }));
    const results = await Promise.allSettled([1, 2, 3].map(() => createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: customerCoupon.id }))));
    const { ok, codes } = outcomes(results);
    expect(ok).toBe(1);
    noServerErrors(codes);
    const winner = await db.customerCoupon.findUniqueOrThrow({ where: { id: customerCoupon.id } });
    expect(winner.usedAt).not.toBeNull();
    expect(await db.appointment.count({ where: { customerId: owner.id, couponDiscountCents: { gt: 0 } } })).toBe(1);
  });

  it("promo code limited to 1 use, 6 different clients at once: exactly one gets it", async () => {
    await coupon({ code: "ITRACEONE", maxRedemptions: 1 });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => createBooking(booking({ phone: phone() }, { promoCode: "ITRACEONE" }))));
    const { ok, codes } = outcomes(results);
    expect(ok).toBe(1);
    noServerErrors(codes);
    expect(await db.customerCoupon.count({ where: { coupon: { code: "ITRACEONE" }, usedAt: { not: null } } })).toBe(1);
  });

  it("the same client sends a promo booking twice at once: one use only", async () => {
    await coupon({ code: "ITRACESELF" });
    const guest = { phone: phone() };
    const results = await Promise.allSettled([1, 2].map(() => createBooking(booking(guest, { promoCode: "ITRACESELF" }))));
    const { ok, codes } = outcomes(results);
    expect(ok).toBe(1);
    noServerErrors(codes);
  });

  it("ten clients book the same slot at once: exactly one wins, nobody gets a server error", async () => {
    const at = nextSlot();
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => createBooking(booking({ phone: phone() }, {}, at))));
    const { ok, codes } = outcomes(results);
    expect(ok).toBe(1);
    noServerErrors(codes);
  });

  it("two holds on the same slot at once: exactly one holds it", async () => {
    const at = nextSlot();
    const body = () => ({
      token: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
      layout: "SEQUENTIAL",
      items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId: at.technicianId, startAt: atLocal(catalog.date, at.minute).toISOString() }],
    });
    const responses = await Promise.all([1, 2, 3].map(() => holdsPost(json("POST", body()))));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses.filter((status) => status < 300)).toHaveLength(1);
    expect(statuses.filter((status) => status >= 500)).toHaveLength(0);
  });

  it("the same code verified five times at once: exactly one session", async () => {
    const sent = await (await signupPost(json("POST", { name: "Race", phone: phone(), acceptPrivacy: true }))).json() as { requestId: string; debugCode: string };
    const responses = await Promise.all(Array.from({ length: 5 }, () => verifyPost(json("POST", { requestId: sent.requestId, code: sent.debugCode }))));
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status >= 500)).toHaveLength(0);
  });

  it("two sign-ups for the same number verified at once: one account, one welcome gift", async () => {
    await coupon({ name: "IT Race welcome", trigger: "WELCOME", validDays: 30 });
    const target = phone();
    const a = await (await signupPost(json("POST", { name: "Race A", phone: target, acceptPrivacy: true }))).json() as { requestId: string; debugCode: string };
    const b = await (await signupPost(json("POST", { name: "Race B", phone: target, acceptPrivacy: true }))).json() as { requestId: string; debugCode: string };
    const responses = await Promise.all([a, b].map((sent) => verifyPost(json("POST", { requestId: sent.requestId, code: sent.debugCode }))));
    expect(responses.filter((response) => response.status >= 500)).toHaveLength(0);
    expect(await db.customer.count({ where: { phoneE164: target } })).toBe(1);
    expect(await db.customerCoupon.count({ where: { customer: { phoneE164: target }, source: "WELCOME" } })).toBe(1);
    await db.coupon.updateMany({ where: { name: "IT Race welcome" }, data: { active: false } });
  });

  it("ten wrong guesses at once still lock the code", async () => {
    const sent = await (await signupPost(json("POST", { name: "Race", phone: phone(), acceptPrivacy: true }))).json() as { requestId: string; debugCode: string };
    const wrong = sent.debugCode === "555555" ? "444444" : "555555";
    const responses = await Promise.all(Array.from({ length: 10 }, () => verifyPost(json("POST", { requestId: sent.requestId, code: wrong }))));
    // Losers of the same-row race may get 409 "try again"; never a 5xx and never a success.
    expect(responses.every((response) => [401, 409, 429].includes(response.status))).toBe(true);
    // Every guess that was actually checked (answered 401) was counted, so racing
    // requests cannot get free guesses. A 409 means the guess was never checked.
    const checked = responses.filter((response) => response.status === 401).length;
    const challenge = await db.customerAuthChallenge.findUniqueOrThrow({ where: { id: sent.requestId } });
    expect(challenge.attempts).toBeGreaterThanOrEqual(Math.min(6, checked));
    // Keep guessing one at a time: the code locks after 6 wrong tries at most.
    let attempts = challenge.attempts;
    while (attempts < 6) {
      const status = (await verifyPost(json("POST", { requestId: sent.requestId, code: wrong }))).status;
      if (status === 429) break; // the per-code request limit stepped in first
      attempts = (await db.customerAuthChallenge.findUniqueOrThrow({ where: { id: sent.requestId } })).attempts;
    }
    const late = await verifyPost(json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect([401, 429]).toContain(late.status);
  });

  it("twenty code requests to one number at once: at most five codes are sent", async () => {
    const target = phone();
    const responses = await Promise.all(Array.from({ length: 20 }, () => signupPost(json("POST", { name: "Spam", phone: target, acceptPrivacy: true }))));
    expect(responses.filter((response) => response.status >= 500)).toHaveLength(0);
    expect(await db.customerAuthChallenge.count({ where: { phoneE164: target } })).toBeLessThanOrEqual(5);
  });

  it("the birthday job running three times at once gives one gift", async () => {
    const settings = await getSalonSettings();
    const month = zonedParts(new Date(), settings.timezone).month;
    await db.coupon.create({ data: { name: "IT Race birthday", kind: "PERCENT", value: 15, trigger: "BIRTHDAY", validDays: 31 } });
    const e164 = phone();
    const birthday = await db.customer.create({ data: { name: "Race Birthday", phone: e164, phoneE164: e164, birthMonth: month, birthDay: 2, registeredAt: new Date() } });
    const results = await Promise.allSettled([1, 2, 3].map(() => issueBirthdayCoupons()));
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(0);
    expect(await db.customerCoupon.count({ where: { customerId: birthday.id, source: "BIRTHDAY" } })).toBe(1);
  });

  it("a double-clicked gift sent three times at once gives one coupon", async () => {
    const owner = await customer();
    const gift = await coupon({ value: 2000 });
    const requestKey = randomUUID();
    const responses = await Promise.all([1, 2, 3].map(() => assignPost(json("POST", { customerId: owner.id, couponId: gift.id, notify: false, requestKey }))));
    expect(responses.filter((response) => response.status >= 500)).toHaveLength(0);
    expect(await db.customerCoupon.count({ where: { customerId: owner.id, couponId: gift.id } })).toBe(1);
  });

  it("cancelling the same visit three times at once restores coupon and points exactly once", async () => {
    const owner = await customer();
    await db.loyaltyAccount.create({ data: { customerId: owner.id, points: 100 } });
    const gift = await coupon({ value: 3000 });
    const { customerCoupon } = await db.$transaction((tx) => issueCoupon(tx, { customerId: owner.id, coupon: gift, source: "STAFF", issueKey: "staff:cancel-race" }));
    const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: customerCoupon.id, loyaltyPointsToRedeem: 40 }));
    const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
    const results = await Promise.allSettled([1, 2, 3].map(() => cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: owner.id })));
    const { ok, codes } = outcomes(results);
    expect(ok).toBe(1);
    noServerErrors(codes);
    expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(100);
    expect(await db.loyaltyTransaction.count({ where: { appointmentId: appointment.id, type: "RESTORE" } })).toBe(1);
    expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: customerCoupon.id } })).usedAt).toBeNull();
  });
});
