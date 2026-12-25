import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma, type NotificationChannel, type NotificationType } from "@prisma/client";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { hasIntegrationDatabase } from "./helpers";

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

import { GET as listGet } from "../../app/api/admin/notifications/route";
import { POST as retryPost } from "../../app/api/admin/notifications/retry/route";
import { claimDueNotifications, processNotificationOutbox } from "../../lib/notifications/service";
import { MAX_NOTIFICATION_ATTEMPTS } from "../../lib/notifications/failures";
import { utcTimestamp } from "../../lib/sql-time";

/** BR-04: messages leave on time in any database session zone; failures are safe and visible to staff. */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const KEY = "it-notif";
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
  });
  afterEach(async () => {
    await clear();
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_GRAPH_VERSION;
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    staff.user = null;
  });
  afterAll(async () => {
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
      const { enqueueCustomNotification } = await import("../../lib/notifications/service");
      const created = await enqueueCustomNotification({ type: "COUPON_AVAILABLE", recipient: "+523312345678", message: "x", dedupeKey: `${KEY}:enqueue` });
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
      const email = await row({ channel: "CONSOLE", status: "PROCESSING", attempts: 1 });
      const whatsapp = await row({ channel: "WHATSAPP", status: "PROCESSING", attempts: 1 });
      await db.$executeRaw`UPDATE "NotificationOutbox" SET "updatedAt" = ${utcTimestamp(new Date(Date.now() - 20 * 60_000))} WHERE id IN (${email.id}, ${whatsapp.id})`;
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      await processNotificationOutbox(10);
      expect((await db.notificationOutbox.findUniqueOrThrow({ where: { id: email.id } })).status).toBe("SENT");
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

    it("an email timeout is retried with the same idempotency key", async () => {
      Object.assign(process.env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "citas@example.test" });
      const fetchMock = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); });
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const message = await row({ channel: "EMAIL", recipient: "ana@example.test" });
      await processNotificationOutbox(5);
      expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({ failureKind: "TIMEOUT" });
      const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
      expect(headers["Idempotency-Key"]).toBe(message.dedupeKey);
      expect(await claimIds(new Date(Date.now() + 7 * 86_400_000), "UTC")).toContain(message.id);
    });

    it("an unconfigured provider is reported and retried later, with a bound", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const message = await row({ channel: "WHATSAPP" });
      await processNotificationOutbox(5);
      const after = await db.notificationOutbox.findUniqueOrThrow({ where: { id: message.id } });
      expect(after).toMatchObject({ status: "FAILED", failureKind: "UNCONFIGURED", attempts: 1 });
    });
  });

  describe("staff message log", () => {
    it("is limited to owner, manager and front desk, and hides bodies, codes and contact data", async () => {
      await row({ type: "CUSTOMER_LOGIN_CODE", message: "Tu código es 482913", recipient: "+523312349999", status: "FAILED", failureKind: "EXPIRED" });
      await row({ status: "FAILED", attempts: 2, failureKind: "TEMPORARY", recipient: "ana@example.test" });
      expect((await listGet(request("/api/admin/notifications"))).status).toBe(401);
      staff.user = { id: "it-notif-tech", name: "Tec", email: "t@example.test", role: "TECHNICIAN", technicianId: null, mustChangePassword: false };
      expect((await listGet(request("/api/admin/notifications"))).status).toBe(403);
      for (const role of ["OWNER", "MANAGER", "RECEPTIONIST"] as const) {
        staff.user = { id: `it-notif-${role}`, name: role, email: "s@example.test", role, technicianId: null, mustChangePassword: false };
        const response = await listGet(request("/api/admin/notifications?limit=100"));
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toMatch(/482913|3312349999|ana@example|Tu código/);
        const body = JSON.parse(text) as { items: Array<{ destination: string; type: string; canRetry: boolean; guidance: string | null }>; counts: Record<string, number> };
        const code = body.items.find((item) => item.type === "CUSTOMER_LOGIN_CODE")!;
        expect(code.destination).toBe("+52 ••• ••• 9999");
        expect(code.canRetry).toBe(false);
        expect(code.guidance).toMatch(/código nuevo|uno nuevo/);
        expect(body.counts.exhausted).toBeGreaterThanOrEqual(1);
        expect(body.counts.failed).toBeGreaterThanOrEqual(1);
      }
    });

    it("retry: operational only, no duplicate active attempt, confirmation for uncertain, and an audit record", async () => {
      const owner = await db.staffUser.upsert({
        where: { id: "it-notif-owner" },
        create: { id: "it-notif-owner", name: "Owner", email: "it-notif-owner@example.test", passwordHash: "x", role: "OWNER", active: true, mustChangePassword: false },
        update: {},
      });
      staff.user = { id: owner.id, name: owner.name, email: owner.email, role: "OWNER", technicianId: null, mustChangePassword: false };
      const post = (body: unknown) => retryPost(request("/api/admin/notifications/retry", { method: "POST", body: JSON.stringify(body) }));

      const code = await row({ type: "CUSTOMER_LOGIN_CODE", status: "FAILED", failureKind: "EXPIRED" });
      expect((await post({ id: code.id })).status).toBe(409);

      const failed = await row({ status: "FAILED", attempts: MAX_NOTIFICATION_ATTEMPTS, failureKind: "PERMANENT" });
      expect((await post({ id: failed.id })).status).toBe(200);
      expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({ status: "PENDING", attempts: MAX_NOTIFICATION_ATTEMPTS - 1, failureKind: null });
      expect((await post({ id: failed.id })).status).toBe(409);
      const [first, second] = await Promise.all([post({ id: failed.id }), post({ id: failed.id })]);
      expect([first.status, second.status]).toEqual([409, 409]);
      expect(await db.auditLog.count({ where: { action: "notification.retry", entityId: failed.id } })).toBe(1);

      const uncertain = await row({ channel: "WHATSAPP", status: "FAILED", attempts: 1, failureKind: "UNCERTAIN" });
      expect((await post({ id: uncertain.id })).status).toBe(409);
      expect((await post({ id: uncertain.id, confirmUncertain: true })).status).toBe(200);

      await db.auditLog.deleteMany({ where: { action: "notification.retry", staffUserId: owner.id } });
      await db.staffUser.delete({ where: { id: owner.id } });
    });
  });
});
