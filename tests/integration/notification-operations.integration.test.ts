import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma, type NotificationChannel, type NotificationType } from "@prisma/client";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog, setDepositRule } from "./helpers";

const staff = vi.hoisted(() => ({
  user: null as null | { id: string; name: string; email: string; role: "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN"; technicianId: null; mustChangePassword: false },
}));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return {
    ...actual,
    // Same rules as production: no session → 401, role without the permission → 403.
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!staff.user) throw new AppError("Inicia sesión.", 401, "UNAUTHORIZED");
      if (!hasPermission(staff.user.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return staff.user;
    }),
  };
});

import { GET as listGet, PATCH as messagePatch } from "../../app/api/admin/notifications/route";
import { cancelAppointmentByStaff, confirmManualPayment } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import { claimDueNotifications, enqueueLoginCode, processNotificationOutbox } from "../../lib/notifications/service";
import { MAX_NOTIFICATION_ATTEMPTS } from "../../lib/notifications/failures";
import { utcTimestamp } from "../../lib/sql-time";

/**
 * Messages leave on time in any database session zone; failures are safe; and while the
 * studio sends from its own WhatsApp (NOTIFICATION_PROVIDER=app) each message waits for staff.
 */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const KEY = "it-notif";
const prefix = "it-notif";
let catalog: TestCatalog;
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let seq = 0;

async function row(data: {
  channel?: NotificationChannel;
  type?: NotificationType;
  nextAttemptAt?: Date;
  status?: "PENDING" | "PROCESSING" | "SENT" | "FAILED";
  attempts?: number;
  failureKind?: string | null;
  recipient?: string;
  message?: string;
  createdAt?: Date;
}) {
  seq += 1;
  return db.notificationOutbox.create({
    data: {
      dedupeKey: `${KEY}:${seq}:${Math.random()}`,
      type: data.type ?? "BOOKING_CONFIRMED",
      channel: data.channel ?? "CONSOLE",
      recipient: data.recipient ?? "+523312345678",
      message: data.message ?? "Tu cita quedó confirmada.",
      status: data.status ?? "PENDING",
      attempts: data.attempts ?? 0,
      failureKind: data.failureKind ?? null,
      nextAttemptAt: data.nextAttemptAt ?? new Date(),
      ...(data.createdAt ? { createdAt: data.createdAt } : {}),
    },
  });
}

async function claimIds(now: Date, zone: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE '${zone}'`);
    return (await claimDueNotifications(tx, now, 100)).map((claimed) => claimed.id);
  });
}

async function clear() {
  await db.notificationOutbox.deleteMany({ where: { dedupeKey: { startsWith: `${KEY}:` } } });
}

function request(url: string, init: RequestInit = {}) {
  return new Request(`${ORIGIN}${url}`, { ...init, headers: { "content-type": "application/json", origin: ORIGIN, ...(init.headers || {}) } });
}

describeDb("BR-04 notification timing and failures", () => {
  // Other suites may leave queued rows; this suite works only on its own rows,
  // so park everything else first and restore it afterwards.
  let parked: Array<{ id: string; status: "PENDING" | "FAILED" | "PROCESSING" | "SENT" }> = [];
  beforeAll(async () => {
    parked = await db.notificationOutbox.findMany({ where: { status: { in: ["PENDING", "FAILED", "PROCESSING"] } }, select: { id: true, status: true } });
    if (parked.length) await db.notificationOutbox.updateMany({ where: { id: { in: parked.map((item) => item.id) } }, data: { status: "SENT" } });
    process.env.NOTIFICATION_PROVIDER = "console";
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    catalog = await createTestCatalog(prefix);
  });
  afterEach(async () => {
    await clear();
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_GRAPH_VERSION;
    process.env.NOTIFICATION_PROVIDER = "console";
    staff.user = null;
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233145" } } });
    for (const status of ["PENDING", "FAILED", "PROCESSING"] as const) {
      const ids = parked.filter((item) => item.status === status).map((item) => item.id);
      if (ids.length) await db.notificationOutbox.updateMany({ where: { id: { in: ids } }, data: { status } });
    }
  });

  describe("due time, in UTC and America/Mexico_City sessions", () => {
    for (const zone of ["UTC", "America/Mexico_City"]) {
      it(`${zone}: future rows stay queued, a row is claimable exactly at T (new and retry)`, async () => {
        const T = new Date(Date.now() + 5 * 60_000);
        const fresh = await row({ nextAttemptAt: T });
        const retry = await row({ nextAttemptAt: T, status: "FAILED", attempts: 2, failureKind: "TEMPORARY" });
        expect(await claimIds(new Date(T.getTime() - 1), zone)).not.toContain(fresh.id);
        expect(await claimIds(new Date(T.getTime() - 1), zone)).not.toContain(retry.id);
        expect(await claimIds(T, zone)).toEqual(expect.arrayContaining([fresh.id, retry.id]));
        expect(await claimIds(new Date(T.getTime() + 1), zone)).toEqual(expect.arrayContaining([fresh.id, retry.id]));
      });
    }

    it("local midnight on New Year's Eve: the UTC instant decides, not the session's calendar", async () => {
      // 2026-12-31 23:59:59.999 in Mexico City is 2027-01-01 05:59:59.999 UTC.
      const due = new Date("2027-01-01T05:59:59.999Z");
      const queued = await row({ nextAttemptAt: due });
      expect(await claimIds(new Date("2027-01-01T05:59:59.998Z"), "America/Mexico_City")).not.toContain(queued.id);
      expect(await claimIds(due, "America/Mexico_City")).toContain(queued.id);
      const stored = await db.$queryRaw<Array<{ utc: string }>>(
        Prisma.sql`SELECT to_char("nextAttemptAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS utc FROM "NotificationOutbox" WHERE id = ${queued.id}`,
      );
      expect(stored[0].utc).toBe("2027-01-01T05:59:59.999");
    });

    it("enqueued rows carry the app's UTC time, not a database default", async () => {
      const before = Date.now();
      const created = await enqueueLoginCode({ recipient: "+523312345678", message: "x", code: "123456", dedupeKey: `${KEY}:enqueue` });
      expect(created!.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before - 5);
      expect(created!.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now() + 5);
    });
  });

  describe("workers and claims", () => {
    it("two workers at once send each message exactly once", async () => {
      const ids = new Set((await Promise.all(Array.from({ length: 12 }, () => row({})))).map((created) => created.id));
      const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
      await Promise.all([processNotificationOutbox(10), processNotificationOutbox(10), processNotificationOutbox(10)]);
      const sentIds = info.mock.calls.filter((call) => call[0] === "NOTIFICATION_SENT").map((call) => (call[1] as { id: string }).id).filter((id) => ids.has(id));
      expect(sentIds.length).toBe(new Set(sentIds).size);
      expect(await db.notificationOutbox.count({ where: { id: { in: [...ids] }, status: "SENT" } })).toBe(sentIds.length);
    });

    it("a stale claim is retried for idempotent channels and marked uncertain for WhatsApp", async () => {
      const logged = await row({ channel: "CONSOLE", status: "PROCESSING", attempts: 1 });
      const whatsapp = await row({ channel: "WHATSAPP", status: "PROCESSING", attempts: 1 });
      await db.$executeRaw`UPDATE "NotificationOutbox" SET "updatedAt" = ${utcTimestamp(new Date(Date.now() - 20 * 60_000))} WHERE id IN (${logged.id}, ${whatsapp.id})`;
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      await processNotificationOutbox(10);
      expect((await db.notificationOutbox.findUniqueOrThrow({ where: { id: logged.id } })).status).toBe("SENT");
      const uncertain = await db.notificationOutbox.findUniqueOrThrow({ where: { id: whatsapp.id } });
      expect(uncertain).toMatchObject({ status: "FAILED", failureKind: "UNCERTAIN" });
      // Never picked up again automatically.
      expect(await claimIds(new Date(Date.now() + 86_400_000), "UTC")).not.toContain(whatsapp.id);
    });

    it("empty queue, a full batch, and the rest picked up by the next run", async () => {
      expect((await processNotificationOutbox(5)).claimed).toBe(0);
      await Promise.all([row({}), row({}), row({})]);
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      expect((await processNotificationOutbox(2)).claimed).toBe(2);
      expect((await processNotificationOutbox(2)).claimed).toBe(1);
    });

    it("exhausted messages are never claimed again", async () => {
      const done = await row({ status: "FAILED", attempts: MAX_NOTIFICATION_ATTEMPTS, nextAttemptAt: new Date(Date.now() - 60_000) });
      expect(await claimIds(new Date(), "UTC")).not.toContain(done.id);
    });

    it("an expired login code is not sent late", async () => {
      const code = await row({ type: "CUSTOMER_LOGIN_CODE", message: "Tu código es 482913", createdAt: new Date(Date.now() - 60 * 60_000) });
      const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
      await processNotificationOutbox(10);
      expect(info.mock.calls.some((call) => (call[1] as { id?: string })?.id === code.id)).toBe(false);
      expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: code.id } })).toMatchObject({ status: "FAILED", failureKind: "EXPIRED" });
    });
  });

  describe("provider failures", () => {
    function whatsappEnv() {
      Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_GRAPH_VERSION: "v21.0", WHATSAPP_TEMPLATE_BOOKING_CONFIRMED: "cita_confirmada" });
    }

    it.each([
      [503, "TEMPORARY", true],
      [429, "RATE_LIMITED", true],
      [400, "PERMANENT", false],
    ])("WhatsApp HTTP %i → %s (automatic retry: %s), safe reason only", async (status, kind, retried) => {
      whatsappEnv();
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "recipient +523312345678 invalid", code: 131026 } }), { status })));
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const message = await row({ channel: "WHATSAPP", message: "Hola Ana, tu cita es mañana" });
      await processNotificationOutbox(5);
      const after = await db.notificationOutbox.findUniqueOrThrow({ where: { id: message.id } });
      expect(after).toMatchObject({ status: "FAILED", failureKind: kind, attempts: 1 });
      expect(after.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
      expect(after.lastError).not.toMatch(/3312345678|Ana|131026|token/i);
      expect(JSON.stringify(errors.mock.calls)).not.toMatch(/3312345678|Ana, tu cita|test-token/);
      const later = await claimIds(new Date(Date.now() + 7 * 86_400_000), "UTC");
      expect(later.includes(message.id)).toBe(retried);
    });

    it("a WhatsApp timeout is uncertain and is not re-sent automatically", async () => {
      whatsappEnv();
      vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("The operation timed out."), { name: "TimeoutError" }); }));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const message = await row({ channel: "WHATSAPP" });
      await processNotificationOutbox(5);
      expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({ failureKind: "UNCERTAIN" });
      expect(await claimIds(new Date(Date.now() + 7 * 86_400_000), "UTC")).not.toContain(message.id);
    });

    it("an unconfigured provider is reported and retried later, with a bound", async () => {
      process.env.NOTIFICATION_PROVIDER = "whatsapp";
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const message = await row({ channel: "WHATSAPP" });
      await processNotificationOutbox(5);
      const after = await db.notificationOutbox.findUniqueOrThrow({ where: { id: message.id } });
      expect(after).toMatchObject({ status: "FAILED", failureKind: "UNCONFIGURED", attempts: 1 });
    });
  });

  describe("messages sent by staff from the studio's WhatsApp (app mode)", () => {
    let phoneSeq = 0;
    const perTechnician = new Map<string, number>();
    async function book(serviceId = catalog.depositServiceId, technicianId = catalog.technicianAId) {
      phoneSeq += 1;
      const turn = (perTechnician.get(technicianId) ?? 0) + 1;
      perTechnician.set(technicianId, turn);
      await setDepositRule(serviceId === catalog.depositServiceId ? 10000 : 0);
      const created = await createBooking({
        name: "Ana López",
        phone: `+5233145${String(phoneSeq).padStart(5, "0")}`,
        idempotencyKey: crypto.randomUUID(),
        managementToken: `${crypto.randomUUID()}${crypto.randomUUID()}`,
        items: [{ position: 0, serviceId, technicianId, startAt: atLocal(catalog.date, 540 + turn * 120) }],
        createdByStaffId: catalog.staffId,
      });
      return db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
    }
    const as = (role: "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN") => {
      staff.user = { id: catalog.staffId, name: role, email: "s@example.test", role, technicianId: null, mustChangePassword: false };
    };
    const list = async () => ((await (await listGet(request("/api/admin/notifications"))).json()) as { mode: string; items: Array<{ id: string; type: string; clientName: string; phoneDigits: string; message: string; failed: boolean }> });
    const patch = (body: unknown, headers: Record<string, string> = {}) => messagePatch(request("/api/admin/notifications", { method: "PATCH", body: JSON.stringify(body), headers }));

    it("a new booking queues a personal message with her private link, and the automatic worker never sends it", async () => {
      process.env.NOTIFICATION_PROVIDER = "app";
      const appointment = await book();
      const queued = await db.notificationOutbox.findFirstOrThrow({ where: { appointmentId: appointment.id } });
      expect(queued).toMatchObject({ type: "BOOKING_RECEIVED", channel: "MANUAL", status: "PENDING" });
      expect(queued.message).toMatch(/^Hola Ana, recibimos tu reserva/);
      expect(queued.message).not.toContain(".."); // "12:00 p.m." already ends the sentence
      expect(queued.message).toContain(`${ORIGIN}/appointment/manage#m%3A`);
      expect(await claimIds(new Date(Date.now() + 86_400_000), "UTC")).not.toContain(queued.id);
      await processNotificationOutbox(50);
      expect((await db.notificationOutbox.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe("PENDING");
      // Login codes cannot wait for a person, so none is queued in this mode.
      expect(await enqueueLoginCode({ recipient: "+523312345678", message: "x", code: "123456", dedupeKey: `${KEY}:app-code` })).toBeNull();
    });

    it("only owner, manager and front desk see the panel; it lists the client, her number and the text", async () => {
      process.env.NOTIFICATION_PROVIDER = "app";
      const appointment = await book();
      expect((await listGet(request("/api/admin/notifications"))).status).toBe(401);
      as("TECHNICIAN");
      expect((await listGet(request("/api/admin/notifications"))).status).toBe(403);
      for (const role of ["OWNER", "MANAGER", "RECEPTIONIST"] as const) {
        as(role);
        const body = await list();
        expect(body.mode).toBe("app");
        const item = body.items.find((entry) => entry.message.includes(appointment.reference))!;
        expect(item).toMatchObject({ type: "BOOKING_RECEIVED", clientName: "Ana López", failed: false });
        expect(item.phoneDigits).toMatch(/^5233145\d{5}$/);
      }
    });

    it("a message stops showing once it no longer applies: after the deposit is confirmed the 'received' note is replaced", async () => {
      process.env.NOTIFICATION_PROVIDER = "app";
      const appointment = await book();
      as("RECEPTIONIST");
      await confirmManualPayment({ appointmentId: appointment.id, method: "TRANSFER", actor: { id: catalog.staffId, role: "RECEPTIONIST", technicianId: null } });
      const types = (await list()).items.filter((item) => item.message.includes(appointment.reference)).map((item) => item.type);
      expect(types).toEqual(["PAYMENT_RECEIVED"]);
      await cancelAppointmentByStaff({ appointmentId: appointment.id, reason: "La clienta canceló", actor: { id: catalog.staffId, role: "RECEPTIONIST", technicianId: null } });
      const after = (await list()).items.filter((item) => item.message.includes(appointment.reference)).map((item) => item.type);
      expect(after).toEqual(["BOOKING_CANCELLED"]);
    });

    it("'Ya lo envié' and 'Descartar' close a message once; codes and other websites are refused", async () => {
      process.env.NOTIFICATION_PROVIDER = "app";
      const appointment = await book(catalog.serviceBId);
      as("RECEPTIONIST");
      const [item] = (await list()).items.filter((entry) => entry.message.includes(appointment.reference));
      expect(item.type).toBe("BOOKING_CONFIRMED");
      expect((await patch({ id: item.id, action: "sent" }, { origin: "https://evil.example" })).status).toBe(403);
      expect((await patch({ id: item.id, action: "sent" })).status).toBe(200);
      expect((await patch({ id: item.id, action: "dismiss" })).status).toBe(409);
      expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "SENT", lastError: "Enviado por el personal desde WhatsApp." });
      expect((await list()).items.some((entry) => entry.id === item.id)).toBe(false);
      const code = await row({ type: "CUSTOMER_LOGIN_CODE", status: "FAILED", failureKind: "EXPIRED" });
      expect((await patch({ id: code.id, action: "dismiss" })).status).toBe(409);
      expect((await patch({ id: item.id, action: "resend" })).status).toBe(400);
    });

    it("Mensajes has a sent view, and each visit lists its own messages with their state", async () => {
      process.env.NOTIFICATION_PROVIDER = "app";
      const appointment = await book(catalog.depositServiceId, catalog.technicianBId);
      as("RECEPTIONIST");
      await confirmManualPayment({ appointmentId: appointment.id, method: "CASH", actor: { id: catalog.staffId, role: "RECEPTIONIST", technicianId: null } });
      type Item = { id: string; type: string; state: string; appointmentId: string; services: string; sentAt: string | null };
      const forVisit = async () => ((await (await listGet(request(`/api/admin/notifications?appointmentId=${appointment.id}`))).json()) as { items: Item[] }).items;
      const visit = await forVisit();
      expect(visit.map((item) => [item.type, item.state])).toEqual([["BOOKING_RECEIVED", "outdated"], ["PAYMENT_RECEIVED", "pending"]]);
      expect(visit.every((item) => item.appointmentId === appointment.id && item.services.length > 0)).toBe(true);
      const payment = visit.find((item) => item.type === "PAYMENT_RECEIVED")!;
      expect((await patch({ id: payment.id, action: "sent" })).status).toBe(200);
      const outdated = visit.find((item) => item.type === "BOOKING_RECEIVED")!;
      expect((await patch({ id: outdated.id, action: "dismiss" })).status).toBe(200);
      expect((await forVisit()).map((item) => item.state)).toEqual(["dismissed", "sent"]);
      const sent = ((await (await listGet(request("/api/admin/notifications?view=sent"))).json()) as { items: Item[] }).items;
      expect(sent.find((item) => item.id === payment.id)).toMatchObject({ state: "sent" });
      expect(sent.find((item) => item.id === payment.id)!.sentAt).not.toBeNull();
      as("TECHNICIAN");
      expect((await listGet(request(`/api/admin/notifications?appointmentId=${appointment.id}`))).status).toBe(403);
    });

    it("an automatic WhatsApp message that needs a person shows up too, without the login codes", async () => {
      process.env.NOTIFICATION_PROVIDER = "whatsapp";
      const appointment = await book(catalog.serviceBId);
      await db.notificationOutbox.updateMany({ where: { appointmentId: appointment.id }, data: { status: "FAILED", failureKind: "PERMANENT", attempts: 1 } });
      await row({ type: "CUSTOMER_LOGIN_CODE", channel: "WHATSAPP", status: "FAILED", failureKind: "EXPIRED", message: "Tu código es 482913" });
      as("OWNER");
      const body = await list();
      expect(body.items.find((item) => item.message.includes(appointment.reference))).toMatchObject({ failed: true });
      expect(JSON.stringify(body)).not.toContain("482913");
    });
  });
});
