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

const staff = vi.hoisted(() => ({
  user: { id: "it-accounts-owner", name: "Owner", email: "it-accounts-owner@example.test", role: "OWNER" as "OWNER" | "TECHNICIAN", technicianId: null as string | null, mustChangePassword: false },
}));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return { ...actual, requirePermission: vi.fn(async () => staff.user), requireStaff: vi.fn(async () => staff.user) };
});
// Cloudinary is an external service; the upload returns a stable HTTPS URL.
vi.mock("@/lib/uploads/images", () => ({
  uploadImage: vi.fn(async () => ({ url: `https://res.cloudinary.com/demo/image/upload/${randomUUID()}.jpg` })),
}));

import { POST as signupPost } from "../../app/api/customer/auth/signup/route";
import { POST as loginPost } from "../../app/api/customer/auth/request/route";
import { POST as verifyPost } from "../../app/api/customer/auth/verify/route";
import { GET as meGet } from "../../app/api/customer/me/route";
import { PATCH as profilePatch } from "../../app/api/customer/profile/route";
import { POST as promoPost } from "../../app/api/public/coupons/route";
import { GET as couponsGet, PATCH as couponsPatch, POST as couponsPost } from "../../app/api/admin/coupons/route";
import { PATCH as revokePatch, POST as assignPost } from "../../app/api/admin/customer-coupons/route";
import { POST as drinksPost } from "../../app/api/admin/drinks/route";
import { DELETE as photoDelete, POST as photoPost } from "../../app/api/admin/appointments/photos/route";
import { issueBirthdayCoupons } from "../../lib/coupons/service";
import { createBooking } from "../../lib/booking/booking-service";
import { processNotificationOutbox } from "../../lib/notifications/service";
import { getSalonSettings } from "../../lib/settings";
import { zonedParts } from "../../lib/timezone";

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

describeDb("client accounts: sign-up, login, profile, coupons, photos", () => {
  beforeAll(async () => {
    process.env.CUSTOMER_AUTH_CHANNEL = "console";
    process.env.EXPOSE_DEV_AUTH_CODE = "true";
    process.env.NOTIFICATION_PROVIDER = "none";
    process.env.PAYMENT_PROVIDER = "manual";
    process.env.CALENDAR_PROVIDER = "none";
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    catalog = await createTestCatalog(prefix);
    await cleanup();
    await db.staffUser.upsert({
      where: { id: staff.user.id },
      create: { id: staff.user.id, name: "Owner", email: staff.user.email, passwordHash: "not-used", role: "OWNER", active: true, mustChangePassword: false },
      update: {},
    });
  });

  afterAll(async () => {
    await resetTestScope(prefix);
    await cleanup();
  });

  beforeEach(() => jar.clear());

  async function cleanup() {
    await db.customer.deleteMany({ where: { phoneE164: { in: phones } } });
    await db.customerAuthChallenge.deleteMany({ where: { phoneE164: { in: phones } } });
    await db.customerCoupon.deleteMany({ where: { coupon: { name: { startsWith: "IT " } } } });
    await db.coupon.deleteMany({ where: { name: { startsWith: "IT " } } });
    await db.drinkOption.deleteMany({ where: { name: { startsWith: "IT " } } });
  }

  it("creates the account only after the WhatsApp code is verified and gives the welcome gift once", async () => {
    const created = await call(couponsPost, json("POST", { name: "IT Bienvenida", kind: "PERCENT", value: 10, trigger: "WELCOME", validDays: 60 }));
    expect(created.status).toBe(201);

    const sent = await signUp("Valeria Gómez", "33 1999 0001", { birthMonth: 3, birthDay: 14 });
    expect(sent.destination).toBe("•••• 0001");
    expect(await db.customer.count({ where: { phoneE164: phones[0] } })).toBe(0);

    const wrong = await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode === "000000" ? "111111" : "000000" }));
    expect(wrong.status).toBe(401);
    expect(await db.customer.count({ where: { phoneE164: phones[0] } })).toBe(0);

    const ok = await call<{ newAccount: boolean; welcomeCoupon: boolean }>(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ newAccount: true, welcomeCoupon: true });
    expect(jar.has("salon_customer_session")).toBe(true);

    const customer = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[0] } });
    expect(customer).toMatchObject({ name: "Valeria Gómez", birthMonth: 3, birthDay: 14 });
    expect(customer.registeredAt).not.toBeNull();
    expect(customer.phoneVerifiedAt).not.toBeNull();

    const replay = await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));
    expect(replay.status).toBe(401);

    const me = await call<{ coupons: { name: string; status: string }[]; customer: { birthMonth: number } }>(meGet, new Request(`${ORIGIN}/api/customer/me`));
    expect(me.status).toBe(200);
    expect(me.body.customer.birthMonth).toBe(3);
    expect(me.body.coupons).toEqual([expect.objectContaining({ name: "IT Bienvenida", status: "AVAILABLE" })]);

    jar.clear();
    const again = await call<CodeBody>(loginPost, json("POST", { identifier: "3319990001" }));
    const relog = await call<{ newAccount: boolean }>(verifyPost, json("POST", { requestId: again.body.requestId, code: again.body.debugCode }));
    expect(relog.body.newAccount).toBe(false);
    expect(await db.customerCoupon.count({ where: { customerId: customer.id } })).toBe(1);
  });

  it("does not reveal whether a number has an account", async () => {
    const unknown = await call<CodeBody>(loginPost, json("POST", { identifier: "33 1999 0005" }));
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
      layout: "SEQUENTIAL",
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 540) }],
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

  it("saves allergies and drink, and locks the birthday once set", async () => {
    const drink = await call<{ drink: { id: string } }>(drinksPost, json("POST", { name: "IT Prosecco" }));
    expect(drink.status).toBe(201);
    const hidden = await call<{ drink: { id: string } }>(drinksPost, json("POST", { name: "IT Hidden", active: false }));

    const sent = await signUp("Ana Torres", "3319990003");
    await call(verifyPost, json("POST", { requestId: sent.requestId, code: sent.debugCode }));

    const saved = await call(profilePatch, json("PATCH", { allergies: "Acrilatos", drinkOptionId: drink.body.drink.id, birthMonth: 7, birthDay: 2 }));
    expect(saved.status).toBe(200);
    const customer = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[2] } });
    expect(customer).toMatchObject({ allergies: "Acrilatos", drinkOptionId: drink.body.drink.id, birthMonth: 7, birthDay: 2 });

    const locked = await call(profilePatch, json("PATCH", { birthMonth: 8, birthDay: 1 }));
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe("BIRTHDAY_LOCKED");

    const unavailable = await call(profilePatch, json("PATCH", { drinkOptionId: hidden.body.drink.id }));
    expect(unavailable.body.code).toBe("DRINK_UNAVAILABLE");

    const invalidDate = await call(profilePatch, json("PATCH", { birthMonth: 2, birthDay: 31 }));
    expect(invalidDate.status).toBe(400);

    jar.clear();
    const anonymous = await call(profilePatch, json("PATCH", { allergies: "x" }));
    expect(anonymous.status).toBe(401);
  });

  it("lets staff create, protect, give and take back coupons", async () => {
    const tooBig = await call(couponsPost, json("POST", { name: "IT Bad", kind: "PERCENT", value: 120 }));
    expect(tooBig.status).toBe(400);
    const promo = await call<{ coupon: { id: string; code: string } }>(couponsPost, json("POST", { name: "IT Navidad", code: "it navidad", kind: "FIXED", value: 15000 }));
    expect(promo.body.coupon.code).toBe("ITNAVIDAD");
    const preview = await call<{ coupon: { name: string } }>(promoPost, json("POST", { code: "itnavidad" }));
    expect(preview.body.coupon.name).toBe("IT Navidad");

    const gift = await call<{ coupon: { id: string } }>(couponsPost, json("POST", { name: "IT Regalo", kind: "FIXED", value: 20000, validDays: 30 }));
    const customer = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[2] } });
    const assigned = await call<{ customerCouponId: string }>(assignPost, json("POST", { customerId: customer.id, couponId: gift.body.coupon.id, notify: false }));
    expect(assigned.status).toBe(201);

    const change = await call(couponsPatch, json("PATCH", { id: gift.body.coupon.id, value: 50000 }));
    expect(change.body.code).toBe("COUPON_IN_USE");
    const pause = await call(couponsPatch, json("PATCH", { id: gift.body.coupon.id, active: false }));
    expect(pause.status).toBe(200);

    const list = await call<{ coupons: { id: string; issued: number }[] }>(couponsGet, new Request(`${ORIGIN}/api/admin/coupons`));
    expect(list.body.coupons.find((item) => item.id === gift.body.coupon.id)?.issued).toBe(1);

    const revoked = await call(revokePatch, json("PATCH", { id: assigned.body.customerCouponId }));
    expect(revoked.status).toBe(200);
    const twice = await call(revokePatch, json("PATCH", { id: assigned.body.customerCouponId }));
    expect(twice.status).toBe(409);
  });

  it("issues this year's birthday coupon once to registered clients born this month", async () => {
    const settings = await getSalonSettings();
    const month = zonedParts(new Date(), settings.timezone).month;
    await call(couponsPost, json("POST", { name: "IT Cumpleaños", kind: "PERCENT", value: 15, trigger: "BIRTHDAY", validDays: 31 }));
    const birthday = await db.customer.create({
      data: { name: "Birthday Girl", phone: phones[3], phoneE164: phones[3], birthMonth: month, birthDay: 1, registeredAt: new Date() },
    });
    const first = await issueBirthdayCoupons();
    expect(first.issued).toBeGreaterThanOrEqual(1);
    const second = await issueBirthdayCoupons();
    expect(second.issued).toBe(0);
    const wallet = await db.customerCoupon.findMany({ where: { customerId: birthday.id }, include: { coupon: true } });
    expect(wallet.map((item) => item.coupon.name)).toEqual(["IT Cumpleaños"]);
  });

  it("lets only the assigned specialist or front desk add visit photos, and the client sees them", async () => {
    const customer = await db.customer.findUniqueOrThrow({ where: { phoneE164: phones[1] } });
    const appointment = await db.appointment.findFirstOrThrow({ where: { customerId: customer.id } });

    const photo = (appointmentId: string) => {
      const form = new FormData();
      form.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "result.jpg", { type: "image/jpeg" }));
      form.set("appointmentId", appointmentId);
      form.set("caption", "Nude con brillo");
      return new Request(`${ORIGIN}/api/admin/appointments/photos`, { method: "POST", headers: { origin: ORIGIN }, body: form });
    };

    staff.user = { ...staff.user, role: "TECHNICIAN", technicianId: catalog.technicianBId };
    const forbidden = await call(photoPost, photo(appointment.id));
    expect(forbidden.status).toBe(403);

    staff.user = { ...staff.user, role: "TECHNICIAN", technicianId: catalog.technicianAId };
    const added = await call<{ photo: { id: string; imageUrl: string } }>(photoPost, photo(appointment.id));
    expect(added.status).toBe(201);
    expect(added.body.photo.imageUrl).toMatch(/^https:\/\//);

    const sent = await call<CodeBody>(loginPost, json("POST", { identifier: phones[1] }));
    await call(verifyPost, json("POST", { requestId: sent.body.requestId, code: sent.body.debugCode }));
    const me = await call<{ photos: { id: string; caption: string }[] }>(meGet, new Request(`${ORIGIN}/api/customer/me`));
    expect(me.body.photos).toEqual([expect.objectContaining({ id: added.body.photo.id, caption: "Nude con brillo" })]);

    const removed = await call(photoDelete, json("DELETE", { id: added.body.photo.id }));
    expect(removed.status).toBe(200);
    staff.user = { ...staff.user, role: "OWNER", technicianId: null };
  });

  it("sends the login code to WhatsApp in the shape Meta's authentication templates require", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const saved = { ...process.env };
    Object.assign(process.env, {
      CUSTOMER_AUTH_CHANNEL: "whatsapp",
      EXPOSE_DEV_AUTH_CODE: "false",
      WHATSAPP_ACCESS_TOKEN: "test-token",
      WHATSAPP_PHONE_NUMBER_ID: "1234567890",
      WHATSAPP_GRAPH_VERSION: "v23.0",
      WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE: "br_login_code",
    });
    try {
      const sent = await call<CodeBody>(loginPost, json("POST", { identifier: phones[0] }));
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
  it("with WhatsApp chosen but not set up yet, says so at once instead of promising a code (1.4.2)", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, { CUSTOMER_AUTH_CHANNEL: "whatsapp", EXPOSE_DEV_AUTH_CODE: "false" });
    for (const name of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE"]) delete process.env[name];
    process.env.WHATSAPP_GRAPH_VERSION = "v23.0";
    try {
      const challengesBefore = await db.customerAuthChallenge.count();
      const outboxBefore = await db.notificationOutbox.count({ where: { type: "CUSTOMER_LOGIN_CODE" } });
      const refused = await call<{ code: string; error: string }>(loginPost, json("POST", { identifier: phones[0] }));
      expect(refused.status).toBe(503);
      expect(refused.body.code).toBe("CUSTOMER_AUTH_CHANNEL_UNAVAILABLE");
      expect(refused.body.error).toMatch(/Puedes reservar sin cuenta/);
      expect(await db.customerAuthChallenge.count()).toBe(challengesBefore);
      expect(await db.notificationOutbox.count({ where: { type: "CUSTOMER_LOGIN_CODE" } })).toBe(outboxBefore);
      // Token and number but no approved login template yet: still not ready.
      Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "1234567890" });
      expect((await call(loginPost, json("POST", { identifier: phones[0] }))).status).toBe(503);
    } finally {
      process.env = saved;
    }
  });
});
