import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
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
  user: { id: "it-edge-owner", name: "Owner", email: "it-edge-owner@example.test", role: "OWNER" as const, technicianId: null as string | null, mustChangePassword: false },
}));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return { ...actual, requirePermission: vi.fn(async () => staff.user), requireStaff: vi.fn(async () => staff.user) };
});
vi.mock("@/lib/uploads/images", () => ({
  uploadImage: vi.fn(async () => ({ url: `https://res.cloudinary.com/demo/image/upload/${randomUUID()}.jpg` })),
}));

import { POST as signupPost } from "../../app/api/customer/auth/signup/route";
import { POST as loginPost } from "../../app/api/customer/auth/request/route";
import { POST as verifyPost } from "../../app/api/customer/auth/verify/route";
import { GET as meGet } from "../../app/api/customer/me/route";
import { PATCH as profilePatch } from "../../app/api/customer/profile/route";
import { POST as customerCancelPost } from "../../app/api/customer/appointments/cancel/route";
import { POST as promoPost } from "../../app/api/public/coupons/route";
import { POST as assignPost } from "../../app/api/admin/customer-coupons/route";
import { POST as photoPost } from "../../app/api/admin/appointments/photos/route";
import { createBooking } from "../../lib/booking/booking-service";
import { cancelAppointmentForAuthenticatedCustomer } from "../../lib/booking/appointment-service";
import { issueCoupon } from "../../lib/coupons/service";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-edge";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
let slot = 0;

/** Unique 30-minute slots for the 30-minute service, alternating specialists. */
function nextSlot() {
  const index = slot++;
  return { technicianId: index % 2 ? catalog.technicianBId : catalog.technicianAId, minute: 540 + 30 * Math.floor(index / 2) };
}
function json(method: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}`, ...headers },
    body: JSON.stringify(body),
  });
}
async function call<T = Record<string, unknown>>(handler: (request: Request) => Promise<Response>, request: Request) {
  const response = await handler(request);
  return { status: response.status, body: (await response.json()) as T & { error?: string; code?: string } };
}
let phoneSeq = 0;
function phone() {
  phoneSeq += 1;
  return `+5233188${String(phoneSeq).padStart(5, "0")}`;
}
async function customer(options: { registered?: boolean; points?: number } = {}) {
  const e164 = phone();
  const record = await db.customer.create({
    data: { name: "Edge Client", phone: e164, phoneE164: e164, email: `${prefix}-${e164.slice(1)}@example.test`, registeredAt: options.registered === false ? null : new Date() },
  });
  if (options.points) await db.loyaltyAccount.create({ data: { customerId: record.id, points: options.points } });
  return record;
}
function booking(owner: { phone: string; id?: string }, extra: Record<string, unknown> = {}, serviceId = catalog.depositServiceId) {
  const { technicianId, minute } = nextSlot();
  return {
    name: "Edge Client",
    phone: owner.phone,
    email: `${prefix}-${owner.phone.replace(/\D/g, "")}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    layout: "SEQUENTIAL" as const,
    items: [{ position: 0, serviceId, technicianId, startAt: atLocal(catalog.date, minute) }],
    authenticatedCustomerId: owner.id,
    ...extra,
  };
}
async function coupon(data: Record<string, unknown>) {
  return db.coupon.create({ data: { id: `${prefix}-${randomUUID()}`, name: "IT Edge coupon", kind: "PERCENT", value: 10, ...data } as never });
}
async function walletCoupon(customerId: string, data: Record<string, unknown> = {}, expiresAt: Date | null = null) {
  const record = await coupon(data);
  const { customerCoupon } = await db.$transaction((tx) => issueCoupon(tx, { customerId, coupon: record, source: "STAFF", issueKey: `staff:${randomUUID()}` }));
  if (expiresAt) await db.customerCoupon.update({ where: { id: customerCoupon.id }, data: { expiresAt } });
  return customerCoupon;
}
async function signIn(e164: string) {
  jar.clear();
  const sent = await call<{ requestId: string; debugCode: string }>(loginPost, json("POST", { identifier: e164 }));
  await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: sent.body.debugCode }));
}

describeDb("negative, boundary, duplicate and access-control cases", () => {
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
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233188" } } });
    await db.customerAuthChallenge.deleteMany({ where: { phoneE164: { startsWith: "+5233188" } } });
    await db.customerCoupon.deleteMany({ where: { couponId: { startsWith: `${prefix}-` } } });
    await db.coupon.deleteMany({ where: { id: { startsWith: `${prefix}-` } } });
  });
  beforeEach(() => jar.clear());

  describe("sign-up input", () => {
    it.each([
      ["missing privacy consent", { name: "Ana", phone: "3318800001" }],
      ["one-letter name", { name: "A", phone: "3318800001", acceptPrivacy: true }],
      ["101-character name", { name: "A".repeat(101), phone: "3318800001", acceptPrivacy: true }],
      ["30 February", { name: "Ana", phone: "3318800001", acceptPrivacy: true, birthMonth: 2, birthDay: 30 }],
      ["31 April", { name: "Ana", phone: "3318800001", acceptPrivacy: true, birthMonth: 4, birthDay: 31 }],
      ["month without day", { name: "Ana", phone: "3318800001", acceptPrivacy: true, birthMonth: 5 }],
      ["month 13", { name: "Ana", phone: "3318800001", acceptPrivacy: true, birthMonth: 13, birthDay: 1 }],
    ])("rejects %s", async (_label, body) => {
      const response = await call(signupPost, json("POST", body));
      expect(response.status).toBe(400);
    });

    it("rejects a phone number that is too short", async () => {
      const response = await call(signupPost, json("POST", { name: "Ana", phone: "1234567", acceptPrivacy: true }));
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("INVALID_PHONE");
    });

    it("accepts 29 February and 100-character names (upper boundaries)", async () => {
      const response = await call(signupPost, json("POST", { name: "B".repeat(100), phone: phone(), acceptPrivacy: true, birthMonth: 2, birthDay: 29 }));
      expect(response.status).toBe(200);
    });
  });

  describe("code verification", () => {
    it("rejects malformed codes and unknown requests", async () => {
      expect((await call(verifyPost, json("POST", { requestId: "x".repeat(20), code: "12ab56" }))).status).toBe(400);
      expect((await call(verifyPost, json("POST", { requestId: "x".repeat(20), code: "12345" }))).status).toBe(400);
      expect((await call(verifyPost, json("POST", { requestId: "nonexistent-request-id", code: "123456" }))).status).toBe(401);
    });

    it("rejects an expired code even when it is correct", async () => {
      const sent = await call<{ requestId: string; debugCode: string }>(signupPost, json("POST", { name: "Ana", phone: phone(), acceptPrivacy: true }));
      await db.customerAuthChallenge.update({ where: { id: sent.body.requestId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: sent.body.debugCode }))).status).toBe(401);
    });

    it("locks a code after 6 wrong attempts, even if the 7th is correct", async () => {
      const sent = await call<{ requestId: string; debugCode: string }>(signupPost, json("POST", { name: "Ana", phone: phone(), acceptPrivacy: true }));
      const wrong = sent.body.debugCode === "999999" ? "888888" : "999999";
      for (let attempt = 0; attempt < 6; attempt += 1) {
        expect((await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: wrong }))).status).toBe(401);
      }
      expect((await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: sent.body.debugCode }))).status).toBe(401);
    });
  });

  describe("coupon amounts and limits", () => {
    it("100% coupon makes the visit free, needs no deposit and confirms immediately", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "PERCENT", value: 100 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      expect(appointment).toMatchObject({ couponDiscountCents: 30000, discountCents: 30000, bookedDepositCents: 0, status: "CONFIRMED", paymentStatus: "NOT_REQUIRED" });
    });

    it("a fixed coupon larger than the visit only discounts the visit price", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 99_999 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      expect(created.appointment.couponDiscountCents).toBe(30000);
      expect(created.appointment.netPriceCents).toBe(0);
    });

    it("deposit never exceeds what is left to pay after the coupon", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 25000 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      expect(appointment.bookedDepositCents).toBe(5000);
    });

    it("minimum spend: exactly equal works, one cent more is refused", async () => {
      const owner = await customer();
      const atMinimum = await walletCoupon(owner.id, { kind: "FIXED", value: 1000, minSubtotalCents: 30000 });
      await expect(createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: atMinimum.id }))).resolves.toBeTruthy();
      const aboveMinimum = await walletCoupon(owner.id, { kind: "FIXED", value: 1000, minSubtotalCents: 30001 });
      await expect(createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: aboveMinimum.id }))).rejects.toMatchObject({ code: "COUPON_MINIMUM_NOT_MET" });
      expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: aboveMinimum.id } })).usedAt).toBeNull();
    });

    it("percentage is capped at the maximum discount", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "PERCENT", value: 50, maxDiscountCents: 4000 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      expect(created.appointment.couponDiscountCents).toBe(4000);
    });

    it("refuses expired and revoked wallet coupons", async () => {
      const owner = await customer();
      const expired = await walletCoupon(owner.id, {}, new Date(Date.now() - 1000));
      await expect(createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: expired.id }))).rejects.toMatchObject({ code: "COUPON_UNAVAILABLE" });
      const revoked = await walletCoupon(owner.id);
      await db.customerCoupon.update({ where: { id: revoked.id }, data: { revokedAt: new Date() } });
      await expect(createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: revoked.id }))).rejects.toMatchObject({ code: "COUPON_UNAVAILABLE" });
    });

    it("refuses promo codes that have not started, have ended or are paused", async () => {
      const guest = { phone: phone() };
      await coupon({ code: "ITEDGEFUTURE", kind: "FIXED", value: 1000, startsAt: new Date(Date.now() + 86_400_000) });
      await coupon({ code: "ITEDGEPAST", kind: "FIXED", value: 1000, startsAt: new Date(Date.now() - 172_800_000), endsAt: new Date(Date.now() - 86_400_000) });
      await coupon({ code: "ITEDGEPAUSED", kind: "FIXED", value: 1000, active: false });
      for (const code of ["ITEDGEFUTURE", "ITEDGEPAST", "ITEDGEPAUSED", "NOEXISTE"]) {
        await expect(createBooking(booking(guest, { promoCode: code }))).rejects.toMatchObject({ code: "COUPON_CODE_INVALID" });
        expect((await call(promoPost, json("POST", { code }))).status).toBe(404);
      }
    });

    it("rolls back the coupon when another part of the booking fails", async () => {
      const owner = await customer({ points: 500 });
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 28000 });
      // 300.00 visit − 280.00 coupon leaves 20.00; 100 points (= 100.00) exceeds it.
      await expect(
        createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id, loyaltyPointsToRedeem: 100 })),
      ).rejects.toMatchObject({ code: "LOYALTY_POINTS_UNAVAILABLE" });
      const after = await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } });
      expect(after.usedAt).toBeNull();
      expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(500);
    });

    it("coupon and points combine up to, but never beyond, the visit price", async () => {
      const owner = await customer({ points: 500 });
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 28000 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id, loyaltyPointsToRedeem: 20 }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      expect(appointment).toMatchObject({ couponDiscountCents: 28000, loyaltyDiscountCents: 2000, discountCents: 30000, bookedDepositCents: 0 });
    });
  });

  describe("duplicate requests and cancellation", () => {
    it("the same booking request sent twice creates one visit and uses the coupon once", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 5000 });
      const input = booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id });
      const first = await createBooking(input);
      const second = await createBooking(input);
      expect(second.appointment.reference).toBe(first.appointment.reference);
      expect(second.created).toBe(false);
      expect(await db.appointment.count({ where: { customerId: owner.id } })).toBe(1);
      expect(await db.customerCoupon.count({ where: { customerId: owner.id, usedAt: { not: null } } })).toBe(1);
    });

    it("cancelling twice is refused the second time and restores benefits only once", async () => {
      const owner = await customer({ points: 100 });
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 5000 });
      const created = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id, loyaltyPointsToRedeem: 50 }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      await cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: owner.id });
      await expect(cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: owner.id })).rejects.toMatchObject({ status: 409 });
      expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(100);
      expect(await db.loyaltyTransaction.count({ where: { appointmentId: appointment.id, type: "RESTORE" } })).toBe(1);
      expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } })).usedAt).toBeNull();
    });

    it("a coupon given back after cancelling can be used again", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id, { kind: "FIXED", value: 5000 });
      const first = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      const firstAppointment = await db.appointment.findUniqueOrThrow({ where: { reference: first.appointment.reference } });
      await cancelAppointmentForAuthenticatedCustomer({ appointmentId: firstAppointment.id, customerId: owner.id });
      const second = await createBooking(booking({ phone: owner.phoneE164!, id: owner.id }, { customerCouponId: wallet.id }));
      expect(second.appointment.couponDiscountCents).toBe(5000);
    });

    it("a double-clicked 'Regalar' gives the client one coupon, not two", async () => {
      const owner = await customer();
      const gift = await coupon({ kind: "FIXED", value: 10000 });
      const requestKey = randomUUID();
      const body = { customerId: owner.id, couponId: gift.id, notify: false, requestKey };
      const [a, b] = [await call(assignPost, json("POST", body)), await call(assignPost, json("POST", body))];
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(await db.customerCoupon.count({ where: { customerId: owner.id, couponId: gift.id } })).toBe(1);
    });

    it("refuses a 13th photo on one visit", async () => {
      const owner = await customer();
      const created = await createBooking(booking({ phone: owner.phoneE164! }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      await db.appointmentPhoto.createMany({ data: Array.from({ length: 12 }, () => ({ appointmentId: appointment.id, imageUrl: "https://res.cloudinary.com/demo/x.jpg" })) });
      const form = new FormData();
      form.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "x.jpg", { type: "image/jpeg" }));
      form.set("appointmentId", appointment.id);
      const response = await photoPost(new Request(`${ORIGIN}/api/admin/appointments/photos`, { method: "POST", headers: { origin: ORIGIN }, body: form }));
      expect(response.status).toBe(409);
    });
  });

  describe("access control and tampering", () => {
    it("a client cannot cancel another client's visit", async () => {
      const victim = await customer();
      const attacker = await customer();
      const created = await createBooking(booking({ phone: victim.phoneE164! }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      await signIn(attacker.phoneE164!);
      const response = await call(customerCancelPost, json("POST", { appointmentId: appointment.id }));
      expect(response.status).toBe(404);
      expect((await db.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).status).not.toBe("CANCELLED");
    });

    it("a client cannot spend another client's coupon", async () => {
      const victim = await customer();
      const attacker = await customer();
      const wallet = await walletCoupon(victim.id);
      await expect(createBooking(booking({ phone: attacker.phoneE164!, id: attacker.id }, { customerCouponId: wallet.id }))).rejects.toMatchObject({ code: "COUPON_UNAVAILABLE" });
      expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } })).usedAt).toBeNull();
    });

    it("a guest cannot spend a wallet coupon without logging in, even with the owner's phone", async () => {
      const owner = await customer();
      const wallet = await walletCoupon(owner.id);
      await expect(createBooking(booking({ phone: owner.phoneE164! }, { customerCouponId: wallet.id }))).rejects.toMatchObject({ code: "CUSTOMER_SESSION_REQUIRED" });
    });

    it("profile updates ignore fields a client must not change", async () => {
      const owner = await customer();
      await signIn(owner.phoneE164!);
      const response = await call(profilePatch, json("PATCH", { name: "Nombre Nuevo", phoneE164: "+520000000000", registeredAt: null, id: "other" }));
      expect(response.status).toBe(200);
      const after = await db.customer.findUniqueOrThrow({ where: { id: owner.id } });
      expect(after).toMatchObject({ name: "Nombre Nuevo", phoneE164: owner.phoneE164 });
      expect(after.registeredAt).not.toBeNull();
    });

    it("rejects allergy notes over 500 characters", async () => {
      const owner = await customer();
      await signIn(owner.phoneE164!);
      expect((await call(profilePatch, json("PATCH", { allergies: "x".repeat(501) }))).status).toBe(400);
      expect((await call(profilePatch, json("PATCH", { allergies: "x".repeat(500) }))).status).toBe(200);
    });

    it("rejects forged, tampered and orphaned session cookies", async () => {
      const owner = await customer();
      const forged = await new SignJWT({ scope: "customer:portal" })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(owner.id)
        .setExpirationTime("1d")
        .sign(new TextEncoder().encode("a-completely-different-secret-value-123456"));
      jar.set("salon_customer_session", forged);
      expect((await call(meGet, new Request(`${ORIGIN}/api/customer/me`))).status).toBe(401);

      await signIn(owner.phoneE164!);
      const real = jar.get("salon_customer_session")!;
      const [header, payload, signature] = real.split(".");
      const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), sub: "someone-else" })).toString("base64url");
      jar.set("salon_customer_session", `${header}.${tampered}.${signature}`);
      expect((await call(meGet, new Request(`${ORIGIN}/api/customer/me`))).status).toBe(401);

      jar.set("salon_customer_session", real);
      await db.customer.delete({ where: { id: owner.id } });
      expect((await call(meGet, new Request(`${ORIGIN}/api/customer/me`))).status).toBe(401);
    });

    it("rejects sign-up and profile writes from another website", async () => {
      const evil = { origin: "https://evil.example" };
      expect((await call(signupPost, json("POST", { name: "Ana", phone: phone(), acceptPrivacy: true }, evil))).status).toBe(403);
      expect((await call(profilePatch, json("PATCH", { allergies: "x" }, evil))).status).toBe(403);
    });

    it("treats injection-style promo codes as plain invalid input", async () => {
      for (const code of ["' OR 1=1 --", "NAVIDAD15'; DROP TABLE \"Coupon\";--", "<script>alert(1)</script>"]) {
        const response = await call(promoPost, json("POST", { code }));
        expect([400, 404]).toContain(response.status);
      }
      expect(await db.coupon.count()).toBeGreaterThan(0);
    });
  });

  describe("rate limits cannot be bypassed by changing headers", () => {
    it("stops repeated sign-up codes to one number even with a new IP and browser each time", async () => {
      const target = phone();
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const response = await call(
          signupPost,
          json("POST", { name: "Spam", phone: target, acceptPrivacy: true }, { "x-forwarded-for": `203.0.113.${attempt}`, "user-agent": `bot-${attempt}` }),
        );
        statuses.push(response.status);
      }
      expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0);
      expect(await db.customerAuthChallenge.count({ where: { phoneE164: target } })).toBeLessThanOrEqual(5);
    });

    it("stops repeated login codes to one number the same way", async () => {
      const owner = await customer();
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const response = await call(loginPost, json("POST", { identifier: owner.phoneE164 }, { "x-forwarded-for": `198.51.100.${attempt}`, "user-agent": `bot-${attempt}` }));
        statuses.push(response.status);
      }
      expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0);
    });
  });
});
