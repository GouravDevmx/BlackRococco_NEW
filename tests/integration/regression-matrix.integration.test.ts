import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";

/**
 * BR-06 regression matrix: the happy and follow-up paths that had no automated
 * test of their own — staff rescheduling, refund follow-up after a paid visit is
 * cancelled, and appointment links issued before multi-service visits existed.
 */

const staff = vi.hoisted(() => ({ user: { id: "it-matrix-owner", name: "Owner", email: "it-matrix-owner@example.test", role: "OWNER", technicianId: null as string | null, mustChangePassword: false } }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return { ...actual, requirePermission: vi.fn(async () => staff.user), requireStaff: vi.fn(async () => staff.user) };
});

import { PATCH as reschedulePatch } from "../../app/api/admin/appointments/reschedule/route";
import { POST as paymentPost } from "../../app/api/admin/appointments/payment/route";
import { POST as managePost } from "../../app/api/public/appointments/manage/route";
import { createBooking } from "../../lib/booking/booking-service";
import { cancelAppointmentForCustomer } from "../../lib/booking/appointment-service";
import { hashToken } from "../../lib/security";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-matrix";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const PHONE = "+5233166";
let catalog: TestCatalog;
let phoneSeq = 0;

function request(path: string, method: string, body: unknown) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.66.${phoneSeq}.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify(body),
  });
}

async function book(serviceId: string, technicianId: string, minute: number) {
  phoneSeq += 1;
  const managementToken = `${randomUUID()}${randomUUID()}`;
  const created = await createBooking({
    name: "Clienta Matriz",
    phone: `${PHONE}${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken,
    layout: "SEQUENTIAL",
    items: [{ position: 0, serviceId, technicianId, startAt: atLocal(catalog.date, minute) }],
  });
  const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: true, payments: true } });
  return { appointment, managementToken };
}

describeDb("BR-06 regression matrix: reschedule, refund follow-up, legacy links", () => {
  beforeAll(async () => {
    Object.assign(process.env, { PAYMENT_PROVIDER: "manual", NOTIFICATION_PROVIDER: "none", CALENDAR_PROVIDER: "none", NEXT_PUBLIC_APP_URL: ORIGIN });
    catalog = await createTestCatalog(prefix);
    await db.staffUser.upsert({
      where: { id: staff.user.id },
      create: { id: staff.user.id, name: "Owner", email: staff.user.email, passwordHash: "x", role: "OWNER", active: true, mustChangePassword: false },
      update: {},
    });
  });
  afterAll(async () => {
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: PHONE } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: PHONE } } });
    await resetTestScope(prefix);
  });

  it("staff reschedule moves the visit, frees the old time, queues the client message and refuses a taken slot", async () => {
    process.env.NOTIFICATION_PROVIDER = "console"; // so the change message is queued (and printed, not sent)
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { appointment } = await book(catalog.serviceAId, catalog.technicianAId, 600);
    const other = await book(catalog.serviceAId, catalog.technicianBId, 720);
    const move = (startMinute: number, technicianId: string) => reschedulePatch(request("/api/admin/appointments/reschedule", "PATCH", {
      id: appointment.id,
      layout: "SEQUENTIAL",
      reason: "La clienta pidió más tarde",
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId, startAt: atLocal(catalog.date, startMinute) }],
    }));

    const moved = await move(840, catalog.technicianAId); // 10:00–12:00 → 14:00–16:00
    expect(moved.status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { items: true } });
    expect(after.startAt.toISOString()).toBe(atLocal(catalog.date, 840).toISOString());
    expect(after.reference).toBe(appointment.reference);
    expect(await db.notificationOutbox.count({ where: { appointmentId: appointment.id, type: "BOOKING_RESCHEDULED" } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: appointment.id, action: "appointment.reschedule" } })).toBe(1);

    // The old 10:00–12:00 time is free again: another client can book it.
    const takesOldSlot = await book(catalog.serviceAId, catalog.technicianAId, 600);
    expect(takesOldSlot.appointment.status).not.toBe("CANCELLED");

    // Onto a technician who is busy at that time: refused, nothing changes.
    const clash = await move(720, catalog.technicianBId);
    expect(clash.status).toBe(409);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).startAt.toISOString()).toBe(atLocal(catalog.date, 840).toISOString());
    expect((await db.appointment.findUniqueOrThrow({ where: { id: other.appointment.id } })).startAt.toISOString()).toBe(atLocal(catalog.date, 720).toISOString());

    // A cancelled visit cannot be rescheduled.
    await db.appointment.update({ where: { id: other.appointment.id }, data: { status: "CANCELLED" } });
    const cancelledMove = await reschedulePatch(request("/api/admin/appointments/reschedule", "PATCH", {
      id: other.appointment.id,
      layout: "SEQUENTIAL",
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, 900) }],
    }));
    expect(cancelledMove.status).toBe(409);
    process.env.NOTIFICATION_PROVIDER = "none";
  });

  it("a paid visit cancelled by the client waits for a refund, staff records it once, and the client sees each state", async () => {
    const { appointment, managementToken } = await book(catalog.depositServiceId, catalog.technicianAId, 780);
    expect(appointment.paymentStatus).toBe("PENDING");

    const confirm = await paymentPost(request("/api/admin/appointments/payment", "POST", { action: "CONFIRM", id: appointment.id, method: "TRANSFER" }));
    expect(confirm.status).toBe(200);
    const paid = await managePost(request("/api/public/appointments/manage", "POST", { managementToken }));
    expect((await paid.json()).appointment).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID" });

    await cancelAppointmentForCustomer({ managementToken, reason: "No puedo asistir" });
    const pending = await db.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { payments: true } });
    expect(pending).toMatchObject({ status: "CANCELLED", paymentStatus: "REFUND_PENDING" });
    expect(pending.payments.map((payment) => payment.status)).toEqual(["REFUND_PENDING"]);
    const clientView = await (await managePost(request("/api/public/appointments/manage", "POST", { managementToken }))).json();
    expect(clientView.appointment).toMatchObject({ status: "CANCELLED", paymentStatus: "REFUND_PENDING" });

    const refund = () => paymentPost(request("/api/admin/appointments/payment", "POST", { action: "REFUND", id: appointment.id, reference: "SPEI-PRUEBA-001" }));
    expect((await refund()).status).toBe(200);
    expect((await refund()).status).toBeGreaterThanOrEqual(400); // a second refund is refused
    const done = await db.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { payments: true } });
    expect(done.paymentStatus).toBe("REFUNDED");
    expect(done.payments.map((payment) => payment.status)).toEqual(["REFUNDED"]);
    const finalView = await (await managePost(request("/api/public/appointments/manage", "POST", { managementToken }))).json();
    expect(finalView.appointment.paymentStatus).toBe("REFUNDED");
  });

  it("a management link from a single-service appointment (before visit items existed) still opens and cancels", async () => {
    phoneSeq += 1;
    const token = `${randomUUID()}${randomUUID()}`;
    const customer = await db.customer.create({ data: { name: "Clienta Antigua", phone: `${PHONE}${String(phoneSeq).padStart(5, "0")}`, phoneE164: `${PHONE}${String(phoneSeq).padStart(5, "0")}` } });
    const service = await db.service.findUniqueOrThrow({ where: { id: catalog.serviceBId } });
    const startAt = atLocal(catalog.date, 960);
    const legacy = await db.appointment.create({
      data: {
        reference: `BR-OLD-${phoneSeq}${Date.now().toString(36).toUpperCase()}`,
        customerId: customer.id,
        serviceId: service.id,
        technicianId: catalog.technicianBId,
        startAt,
        endAt: new Date(startAt.getTime() + service.durationMinutes * 60_000),
        status: "CONFIRMED",
        paymentStatus: "NOT_REQUIRED",
        managementTokenHash: hashToken(token),
        bookedServiceName: service.name,
        bookedServiceCategory: service.category,
        bookedPriceCents: service.priceCents,
        bookedDurationMinutes: service.durationMinutes,
        bookedDepositCents: 0,
      },
    });

    const opened = await managePost(request("/api/public/appointments/manage", "POST", { managementToken: token }));
    expect(opened.status).toBe(200);
    const body = await opened.json();
    expect(body.appointment.reference).toBe(legacy.reference);
    expect(body.appointment.items).toHaveLength(1);
    expect(body.appointment.items[0]).toMatchObject({ id: `legacy:${legacy.id}`, service: { name: service.name }, technician: { id: catalog.technicianBId } });
    expect(body.appointment.canCancel).toBe(true);

    const wrong = await managePost(request("/api/public/appointments/manage", "POST", { managementToken: `${randomUUID()}${randomUUID()}` }));
    expect(wrong.status).toBe(401);

    await cancelAppointmentForCustomer({ managementToken: token });
    expect((await db.appointment.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe("CANCELLED");
  });
});
