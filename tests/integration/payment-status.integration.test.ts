import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirmManualPayment, cancelAppointmentByStaff, markRefundComplete } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import { cleanupExpiredReservations } from "../../lib/booking/slot-policy";
import { db } from "../../lib/db";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { getSalonSettings } from "../../lib/settings";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog, setDepositRule } from "./helpers";

/**
 * Manual deposits: the client transfers, staff confirm, and the appointment tells
 * the client by the server clock whether she still owes the deposit.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-paystate";
let catalog: TestCatalog;
let minute = 540;
let phoneSeq = 0;
const staffActor = { id: `${prefix}-owner`, role: "OWNER" as const, technicianId: null };

async function pendingBooking() {
  phoneSeq += 1;
  const start = minute;
  minute += 30;
  await setDepositRule(10000);
  const created = await createBooking({
    name: "Clienta Pago",
    phone: `+5233155${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start) }],
    createdByStaffId: staffActor.id,
  });
  return reloadByReference(created.appointment.reference);
}
function reloadByReference(reference: string) {
  return db.appointment.findUniqueOrThrow({ where: { reference }, include: appointmentInclude });
}
function reload(id: string) {
  return db.appointment.findUniqueOrThrow({ where: { id }, include: appointmentInclude });
}

describeDb("manual deposit and appointment status", () => {
  beforeAll(async () => {
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
    catalog = await createTestCatalog(prefix);
    await db.staffUser.create({ data: { id: staffActor.id, name: "Dueña", email: `${prefix}-owner@example.test`, passwordHash: "x", role: "OWNER" } });
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: "+5233155" } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233155" } } });
  });

  it("the deposit is due before the deadline and no longer at it (server clock); the payment waits with no method", async () => {
    const appointment = await pendingBooking();
    const settings = await getSalonSettings();
    const due = appointment.paymentExpiresAt!;
    const before = publicAppointmentDto(appointment, settings, new Date(due.getTime() - 1));
    expect(before).toMatchObject({ status: "PENDING", depositDue: true, paymentDueAt: due.toISOString(), serverNow: new Date(due.getTime() - 1).toISOString() });
    expect(publicAppointmentDto(appointment, settings, due).depositDue).toBe(false);
    expect(appointment.payments).toHaveLength(1);
    expect(appointment.payments[0]).toMatchObject({ status: "PENDING", method: null, amountCents: 10000 });
  });

  it("staff confirming the transfer records the method, confirms the visit once and clears the deadline", async () => {
    const appointment = await pendingBooking();
    await confirmManualPayment({ appointmentId: appointment.id, method: "TRANSFER", actor: staffActor });
    await expect(confirmManualPayment({ appointmentId: appointment.id, method: "CASH", actor: staffActor })).rejects.toMatchObject({ code: "NO_PENDING_PAYMENT" });
    const after = await reload(appointment.id);
    expect(after).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID", paymentExpiresAt: null });
    expect(after.payments[0]).toMatchObject({ status: "PAID", method: "TRANSFER" });
    expect(after.statusHistory.filter((entry) => entry.toStatus === "CONFIRMED")).toHaveLength(1);
    expect(publicAppointmentDto(after, await getSalonSettings()).depositDue).toBe(false);
  });

  it("an unpaid visit expires once, frees the time and cannot be confirmed afterwards", async () => {
    const appointment = await pendingBooking();
    await db.appointment.update({ where: { id: appointment.id }, data: { paymentExpiresAt: new Date(Date.now() - 1000) } });
    await cleanupExpiredReservations(db);
    await cleanupExpiredReservations(db);
    const expired = await reload(appointment.id);
    expect(expired).toMatchObject({ status: "CANCELLED", paymentStatus: "FAILED", cancellationSource: "SYSTEM" });
    expect(expired.cancellationReason).toMatch(/falta de pago/);
    expect(expired.statusHistory.filter((entry) => entry.toStatus === "CANCELLED")).toHaveLength(1);
    expect(expired.items.every((item) => !item.blocksSchedule)).toBe(true);
    await expect(confirmManualPayment({ appointmentId: appointment.id, method: "TRANSFER", actor: staffActor })).rejects.toMatchObject({ status: 409 });
  });

  it("cancelling a paid visit leaves the refund pending until management marks it returned", async () => {
    const appointment = await pendingBooking();
    await confirmManualPayment({ appointmentId: appointment.id, method: "CASH", actor: staffActor });
    await cancelAppointmentByStaff({ appointmentId: appointment.id, reason: "La clienta no puede venir", actor: staffActor });
    expect((await reload(appointment.id)).paymentStatus).toBe("REFUND_PENDING");
    await markRefundComplete({ appointmentId: appointment.id, actor: staffActor });
    const refunded = await reload(appointment.id);
    expect(refunded.paymentStatus).toBe("REFUNDED");
    expect(refunded.payments[0].refundedAt).not.toBeNull();
    await expect(markRefundComplete({ appointmentId: appointment.id, actor: staffActor })).rejects.toMatchObject({ code: "NO_PENDING_REFUND" });
    await expect(markRefundComplete({ appointmentId: appointment.id, actor: { ...staffActor, role: "RECEPTIONIST" } })).rejects.toMatchObject({ status: 403 });
  });

  it("no deposit: confirmed immediately and nothing to pay", async () => {
    await setDepositRule(0);
    const created = await createBooking({
      name: "Sin Anticipo",
      phone: "+523315599999",
      idempotencyKey: randomUUID(),
      managementToken: `${randomUUID()}${randomUUID()}`,
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, 1020) }],
      createdByStaffId: staffActor.id,
    });
    expect(created.appointment).toMatchObject({ status: "CONFIRMED", paymentStatus: "NOT_REQUIRED", depositDue: false, paymentDueAt: null });
  });
});
