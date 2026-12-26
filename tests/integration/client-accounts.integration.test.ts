import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

// The real session code runs; only the browser's cookie jar is simulated.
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
import { createBooking } from "../../lib/booking/booking-service";
import { customerAccountsReady } from "../../lib/customer-auth";
import { processNotificationOutbox } from "../../lib/notifications/service";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-accounts";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const phones = ["+523319990001", "+523319990002", "+523319990003", "+523319990004", "+523319990005"];
let catalog: TestCatalog;

function json(method: string, body: unknown, url = `${ORIGIN}/api/test`) {
  return new Request(url, { method, headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) });
}
async function call<T = Record<string, unknown>>(handler: (request: Request) => Promise<Response>, request: Request) {
  const response = await handler(request);
  return { status: response.status, body: (await response.json()) as T & { error?: string; code?: string } };
}
type CodeBody = { requestId: string; debugCode?: string; destination: string | null };

async function signUp(name: string, phone: string, extra: Record<string, unknown> = {}) {
  const sent = await call<CodeBody>(signupPost, json("POST", { name, phone, acceptPrivacy: true, ...extra }));
  expect(sent.status).toBe(200);
  return sent.body;
}

describeDb("client accounts: sign-up, login, profile", () => {
  beforeAll(async () => {
    Object.assign(process.env, { EXPOSE_DEV_AUTH_CODE: "true", NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: ORIGIN });
    catalog = await createTestCatalog(prefix);
    await cleanup();
  });

  afterAll(async () => {
    await resetTestScope(prefix);
    await cleanup();
  });

  beforeEach(() => jar.clear());

  async function cleanup() {
    await db.customer.deleteMany({ where: { phoneE164: { in: phones } } });
    await db.customerAuthChallenge.deleteMany({ where: { phoneE164: { in: phones } } });
  }

  it("creates the account only after the WhatsApp code is verified", async () => {
    const sent = await signUp("Valeria Gómez", "33 1999 0001", { birthMonth: 3, birthDay: 14 });
    expect(sent.destination).toBe("•••• 0001");
    expect(await db.customer.count({ where: { phoneE164: phones[0] } })).toBe(0);

    const wrong = await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode === "000000" ? "111111" : "000000" }));
    expect(wrong.status).toBe(401);
    expect(await db.customer.count({ where: { phoneE164: phones[0] } })).toBe(0);

    const ok = await call<{ newAccount: boolean }>(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ newAccount: true });
    expect(jar.has("salon_customer_session")).toBe(true);

    const customer = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[0] } });
    expect(customer).toMatchObject({ name: "Valeria Gómez", birthMonth: 3, birthDay: 14 });
    expect(customer.registeredAt).not.toBeNull();
    expect(customer.phoneVerifiedAt).not.toBeNull();

    const replay = await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect(replay.status).toBe(401);

    const me = await call<{ customer: { name: string; birthMonth: number } }>(meGet, new Request(`${ORIGIN}/api/customer/me`));
    expect(me.status).toBe(200);
    expect(me.body.customer).toMatchObject({ name: "Valeria Gómez", birthMonth: 3 });

    jar.clear();
    const again = await call<CodeBody>(loginPost, json("POST", { phone: "3319990001" }));
    const relog = await call<{ newAccount: boolean }>(verifyPost, json("POST", { requestId: again.body.requestId, code: again.body.debugCode }));
    expect(relog.body.newAccount).toBe(false);
    expect(await db.customer.count({ where: { phoneE164: phones[0] } })).toBe(1);
  });

  it("does not reveal whether a number has an account", async () => {
    const unknown = await call<CodeBody>(loginPost, json("POST", { phone: "33 1999 0005" }));
    expect(unknown.status).toBe(200);
    expect(unknown.body.destination).toBeNull();
    expect(unknown.body.debugCode).toBeUndefined();
    expect(await db.customerAuthChallenge.count({ where: { phoneE164: phones[4] } })).toBe(0);
  });

  it("upgrades a guest who booked before and keeps her history", async () => {
    const booked = await createBooking({
      name: "Guest Before",
      phone: "33 1999 0002",
      email: `${prefix}-guest@example.test`,
      idempotencyKey: randomUUID(),
      managementToken: `${randomUUID()}${randomUUID()}`,
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 540) }],
      createdByStaffId: catalog.staffId,
    });
    const guest = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[1] } });
    expect(guest.registeredAt).toBeNull();

    const sent = await signUp("Daniela Ruiz", "3319990002");
    const ok = await call<{ newAccount: boolean }>(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect(ok.body.newAccount).toBe(true);
    const upgraded = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[1] } });
    expect(upgraded.id).toBe(guest.id);
    expect(upgraded.name).toBe("Daniela Ruiz");

    const me = await call<{ appointments: { reference: string }[] }>(meGet, new Request(`${ORIGIN}/api/customer/me`));
    expect(me.body.appointments.map((item) => item.reference)).toContain(booked.appointment.reference);
  });

  it("saves her name, allergies and birthday, and refuses impossible dates or a missing session", async () => {
    const sent = await signUp("Ana Torres", "3319990003");
    await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    const profile = { name: "Ana Torres", allergies: "Acrilatos", birthMonth: 7, birthDay: 2 };
    const saved = await call(profilePatch, json("PATCH", profile));
    expect(saved.status).toBe(200);
    expect(await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[2] } })).toMatchObject(profile);
    const cleared = await call(profilePatch, json("PATCH", { ...profile, allergies: "", birthMonth: null, birthDay: null }));
    expect(cleared.status).toBe(200);
    expect(await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[2] } })).toMatchObject({ allergies: null, birthMonth: null });
    expect((await call(profilePatch, json("PATCH", { ...profile, birthMonth: 2, birthDay: 31 }))).status).toBe(400);
    expect((await call(profilePatch, json("PATCH", { ...profile, birthDay: null }))).status).toBe(400);
    jar.clear();
    expect((await call(profilePatch, json("PATCH", profile))).status).toBe(401);
  });

  it("sends the login code to WhatsApp in the shape Meta's authentication templates require", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const saved = { ...process.env };
    Object.assign(process.env, {
      NOTIFICATION_PROVIDER: "whatsapp",
      EXPOSE_DEV_AUTH_CODE: "false",
      WHATSAPP_ACCESS_TOKEN: "test-token",
      WHATSAPP_PHONE_NUMBER_ID: "1234567890",
      WHATSAPP_GRAPH_VERSION: "v23.0",
      WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE: "br_login_code",
    });
    try {
      expect(customerAccountsReady()).toBe(true);
      const sent = await call<CodeBody>(loginPost, json("POST", { phone: phones[0] }));
      expect(sent.status).toBe(200);
      await processNotificationOutbox(5);
      const call0 = fetchMock.mock.calls.find(([url]) => String(url).includes("graph.facebook.com"));
      expect(call0).toBeTruthy();
      const body = JSON.parse(String(call0![1]!.body)) as {
        to: string;
        template: { name: string; language: { code: string }; components: { type: string; sub_type?: string; parameters: { text: string }[] }[] };
      };
      expect(body.to).toBe("523319990001");
      expect(body.template.name).toBe("br_login_code");
      const bodyParams = body.template.components.find((item) => item.type === "body")!.parameters;
      const button = body.template.components.find((item) => item.type === "button")!;
      expect(bodyParams).toHaveLength(1);
      expect(bodyParams[0].text).toMatch(/^\d{6}$/);
      expect(button).toMatchObject({ sub_type: "url" });
      expect(button.parameters[0].text).toBe(bodyParams[0].text);
    } finally {
      vi.unstubAllGlobals();
      process.env = saved;
    }
  });
  it("until WhatsApp sending is connected, accounts say so at once instead of promising a code", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "whatsapp", EXPOSE_DEV_AUTH_CODE: "false" });
    for (const name of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE"]) delete process.env[name];
    process.env.WHATSAPP_GRAPH_VERSION = "v23.0";
    try {
      const challengesBefore = await db.customerAuthChallenge.count();
      const outboxBefore = await db.notificationOutbox.count({ where: { type: "CUSTOMER_LOGIN_CODE" } });
      expect(customerAccountsReady()).toBe(false);
      const refused = await call<{ code: string; error: string }>(loginPost, json("POST", { phone: phones[0] }));
      expect(refused.status).toBe(503);
      expect(refused.body.code).toBe("CUSTOMER_AUTH_CHANNEL_UNAVAILABLE");
      expect(refused.body.error).toMatch(/Puedes reservar sin cuenta/);
      expect(await db.customerAuthChallenge.count()).toBe(challengesBefore);
      expect(await db.notificationOutbox.count({ where: { type: "CUSTOMER_LOGIN_CODE" } })).toBe(outboxBefore);
      // Token and number but no approved login template yet: still not ready.
      Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "1234567890" });
      expect((await call(loginPost, json("POST", { phone: phones[0] }))).status).toBe(503);
      // Messages sent by staff from the app (today's setup): no automatic codes, so no accounts yet.
      process.env.NOTIFICATION_PROVIDER = "app";
      expect(customerAccountsReady()).toBe(false);
      expect((await call(signupPost, json("POST", { name: "Ana", phone: phones[4], acceptPrivacy: true }))).status).toBe(503);
    } finally {
      process.env = saved;
    }
  });
});
