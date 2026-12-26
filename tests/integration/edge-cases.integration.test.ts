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

import { POST as signupPost } from "../../app/api/customer/auth/signup/route";
import { POST as loginPost } from "../../app/api/customer/auth/request/route";
import { POST as verifyPost } from "../../app/api/customer/auth/verify/route";
import { GET as meGet } from "../../app/api/customer/me/route";
import { PATCH as profilePatch } from "../../app/api/customer/profile/route";
import { POST as customerCancelPost } from "../../app/api/customer/appointments/cancel/route";
import { createBooking } from "../../lib/booking/booking-service";
import { cancelAppointmentForAuthenticatedCustomer } from "../../lib/booking/appointment-service";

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
async function customer() {
  const e164 = phone();
  return db.customer.create({
    data: { name: "Edge Client", phone: e164, phoneE164: e164, email: `${prefix}-${e164.slice(1)}@example.test`, registeredAt: new Date() },
  });
}
function booking(owner: { phone: string }, serviceId = catalog.depositServiceId) {
  const { technicianId, minute } = nextSlot();
  return {
    name: "Edge Client",
    phone: owner.phone,
    email: `${prefix}-${owner.phone.replace(/\D/g, "")}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    items: [{ position: 0, serviceId, technicianId, startAt: atLocal(catalog.date, minute) }],
    createdByStaffId: catalog.staffId,
  };
}
const profile = (patch: Record<string, unknown> = {}) => ({ name: "Edge Client", allergies: null, birthMonth: null, birthDay: null, ...patch });
async function signIn(e164: string) {
  jar.clear();
  const sent = await call<{ requestId: string; debugCode: string }>(loginPost, json("POST", { phone: e164 }));
  await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: sent.body.debugCode }));
}

describeDb("negative, boundary, duplicate and access-control cases", () => {
  beforeAll(async () => {
    Object.assign(process.env, { EXPOSE_DEV_AUTH_CODE: "true", NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: ORIGIN });
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233188" } } });
    await db.customerAuthChallenge.deleteMany({ where: { phoneE164: { startsWith: "+5233188" } } });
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

  describe("duplicate requests and cancellation", () => {
    it("the same booking request sent twice creates one visit", async () => {
      const owner = await customer();
      const input = booking({ phone: owner.phoneE164! });
      const first = await createBooking(input);
      const second = await createBooking(input);
      expect(second.appointment.reference).toBe(first.appointment.reference);
      expect(second.created).toBe(false);
      expect(await db.appointment.count({ where: { customerId: owner.id } })).toBe(1);
    });

    it("cancelling twice is refused the second time", async () => {
      const owner = await customer();
      const created = await createBooking(booking({ phone: owner.phoneE164! }));
      const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
      await cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: owner.id });
      await expect(cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: owner.id })).rejects.toMatchObject({ status: 409 });
      expect(await db.appointmentStatusHistory.count({ where: { appointmentId: appointment.id, toStatus: "CANCELLED" } })).toBe(1);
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

    it("profile updates ignore fields a client must not change", async () => {
      const owner = await customer();
      await signIn(owner.phoneE164!);
      const response = await call(profilePatch, json("PATCH", { ...profile({ name: "Nombre Nuevo" }), phoneE164: "+520000000000", registeredAt: null, id: "other" }));
      expect(response.status).toBe(200);
      const after = await db.customer.findUniqueOrThrow({ where: { id: owner.id } });
      expect(after).toMatchObject({ name: "Nombre Nuevo", phoneE164: owner.phoneE164 });
      expect(after.registeredAt).not.toBeNull();
    });

    it("rejects allergy notes over 500 characters", async () => {
      const owner = await customer();
      await signIn(owner.phoneE164!);
      expect((await call(profilePatch, json("PATCH", profile({ allergies: "x".repeat(501) })))).status).toBe(400);
      expect((await call(profilePatch, json("PATCH", profile({ allergies: "x".repeat(500) })))).status).toBe(200);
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
      expect((await call(profilePatch, json("PATCH", profile(), evil))).status).toBe(403);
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
        const response = await call(loginPost, json("POST", { phone: owner.phoneE164 }, { "x-forwarded-for": `198.51.100.${attempt}`, "user-agent": `bot-${attempt}` }));
        statuses.push(response.status);
      }
      expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0);
    });
  });
});
