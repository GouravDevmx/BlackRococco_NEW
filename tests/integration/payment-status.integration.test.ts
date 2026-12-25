import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { createBooking } from "../../lib/booking/booking-service";
import { cleanupExpiredReservations } from "../../lib/booking/slot-policy";
import { applyProviderPayment } from "../../lib/payments/webhook-service";
import { getSalonSettings } from "../../lib/settings";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/**
 * BR-02: the appointment contract tells the client, by the server clock,
 * whether the visit is confirmed and what to do about a deposit.
 */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-paystate";
let catalog: TestCatalog;
let minute = 540;
let phoneSeq = 0;

async function pendingBooking(provider: "manual" | "mock" = "manual", extra: Record<string, unknown> = {}) {
  process.env.PAYMENT_PROVIDER = provider;
  phoneSeq += 1;
  const technicianId = catalog.technicianAId;
  const start = minute;
  minute += 30;
  const created = await createBooking({
    name: "Clienta Pago",
    phone: `+5233155${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    layout: "SEQUENTIAL",
    items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId, startAt: atLocal(catalog.date, start) }],
    ...extra,
  });
  return db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: appointmentInclude });
}

/**
 * The "mock" provider pays instantly, so an online checkout that is waiting
 * for the client is simulated by giving a manual booking the payment record a
 * Mercado Pago preference would leave (no network call is made).
 */
async function onlineCheckoutWaiting() {
  const appointment = await pendingBooking("manual");
  await db.payment.update({
    where: { id: appointment.payments[0].id },
    data: { provider: "mercadopago", externalId: `pref-${appointment.id}`, providerStatus: "preference_created", checkoutUrl: "https://sandbox.example.test/checkout" },
  });
  return reload(appointment.id);
}

async function reload(id: string) {
  return db.appointment.findUniqueOrThrow({ where: { id }, include: appointmentInclude });
}

describeDb("BR-02 payment and appointment status", () => {
  beforeAll(async () => {
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "none", CALENDAR_PROVIDER: "none", NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: "+5233155" } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233155" } } });
    process.env.PAYMENT_PROVIDER = "manual";
  });

  it("manual deposit: actions and deadline exist before the deadline and disappear at it (server clock)", async () => {
    const appointment = await pendingBooking("manual");
    const settings = await getSalonSettings();
    const due = appointment.paymentExpiresAt!;
    const before = publicAppointmentDto(appointment, settings, new Date(due.getTime() - 1));
    expect(before.status).toBe("PENDING");
    expect(before.paymentDueAt).toBe(due.toISOString());
    expect(before.paymentActions).toEqual({ canPay: false, canRetry: false, preparing: false, manual: true });
    expect(before.serverNow).toBe(new Date(due.getTime() - 1).toISOString());
    const atDeadline = publicAppointmentDto(appointment, settings, due);
    expect(atDeadline.paymentActions).toEqual({ canPay: false, canRetry: false, preparing: false, manual: false });
  });

  it("an older appointment with no deadline renders safely without inventing one", async () => {
    const appointment = await pendingBooking("manual");
    await db.appointment.update({ where: { id: appointment.id }, data: { paymentExpiresAt: null } });
    const dto = publicAppointmentDto(await reload(appointment.id), await getSalonSettings());
    expect(dto.paymentDueAt).toBeNull();
    expect(dto.paymentActions.manual).toBe(true);
  });

  it("online deposit: pay is offered only while checkout is ready and before the deadline", async () => {
    const appointment = await onlineCheckoutWaiting();
    const settings = await getSalonSettings();
    const due = appointment.paymentExpiresAt!;
    expect(publicAppointmentDto(appointment, settings, new Date(due.getTime() - 1)).paymentActions.canPay).toBe(true);
    expect(publicAppointmentDto(appointment, settings, due).paymentActions.canPay).toBe(false);
  });

  it("a manual deposit that failed is never offered an online retry", async () => {
    const appointment = await pendingBooking("manual");
    await db.payment.update({ where: { id: appointment.payments[0].id }, data: { status: "FAILED" } });
    await db.appointment.update({ where: { id: appointment.id }, data: { paymentStatus: "FAILED" } });
    expect(publicAppointmentDto(await reload(appointment.id), await getSalonSettings()).paymentActions.canRetry).toBe(false);
  });

  it("online initialization failure: retry only when the server allows it", async () => {
    const appointment = await onlineCheckoutWaiting();
    await db.payment.update({ where: { id: appointment.payments[0].id }, data: { status: "FAILED", checkoutUrl: null, externalId: null } });
    await db.appointment.update({ where: { id: appointment.id }, data: { paymentStatus: "FAILED" } });
    const failed = await reload(appointment.id);
    const settings = await getSalonSettings();
    const due = failed.paymentExpiresAt!;
    expect(publicAppointmentDto(failed, settings, new Date(due.getTime() - 1)).paymentActions.canRetry).toBe(true);
    expect(publicAppointmentDto(failed, settings, due).paymentActions.canRetry).toBe(false);
  });

  it("a browser return alone confirms nothing; duplicate provider events confirm once", async () => {
    const appointment = await onlineCheckoutWaiting();
    const payment = { id: `pay-${randomUUID()}`, status: "PAID" as const, providerStatus: "approved", appointmentId: appointment.id, amountCents: appointment.bookedDepositCents };
    expect((await reload(appointment.id)).status).toBe("PENDING");
    await applyProviderPayment(payment);
    await applyProviderPayment(payment);
    await applyProviderPayment({ ...payment, status: "PENDING", providerStatus: "in_process" });
    const after = await reload(appointment.id);
    expect(after.status).toBe("CONFIRMED");
    expect(after.paymentStatus).toBe("PAID");
    expect(after.payments).toHaveLength(1);
    expect(after.statusHistory.filter((entry) => entry.toStatus === "CONFIRMED")).toHaveLength(1);
    expect(publicAppointmentDto(after, await getSalonSettings()).paymentDueAt).toBeNull();
  });

  it("a payment arriving after expiry does not revive the visit, and benefits come back once", async () => {
    // A signed-in client with a wallet coupon and points books a deposit visit.
    const e164 = "+523315588888";
    const owner = await db.customer.create({ data: { name: "Clienta Beneficios", phone: e164, phoneE164: e164, registeredAt: new Date() } });
    await db.loyaltyAccount.create({ data: { customerId: owner.id, points: 50 } });
    const coupon = await db.coupon.create({ data: { id: `${prefix}-gift`, name: "Regalo", kind: "FIXED", value: 5000 } });
    const wallet = await db.customerCoupon.create({ data: { customerId: owner.id, couponId: coupon.id, source: "STAFF", issueKey: "staff:expiry" } });
    const booked = await pendingBooking("manual", { phone: e164, authenticatedCustomerId: owner.id, customerCouponId: wallet.id, loyaltyPointsToRedeem: 20 });
    expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } })).usedAt).not.toBeNull();
    await db.payment.update({ where: { id: booked.payments[0].id }, data: { provider: "mercadopago", externalId: `pref-${booked.id}`, checkoutUrl: "https://sandbox.example.test/checkout" } });

    await db.appointment.update({ where: { id: booked.id }, data: { paymentExpiresAt: new Date(Date.now() - 1000) } });
    await cleanupExpiredReservations(db);
    await cleanupExpiredReservations(db);
    const expired = await reload(booked.id);
    expect(expired.status).toBe("CANCELLED");
    expect(expired.cancellationReason).toMatch(/falta de pago/);
    expect(expired.statusHistory.filter((entry) => entry.toStatus === "CANCELLED")).toHaveLength(1);
    expect((await db.customerCoupon.findUniqueOrThrow({ where: { id: wallet.id } })).usedAt).toBeNull();
    expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(50);

    await applyProviderPayment({ id: `late-${randomUUID()}`, status: "PAID", providerStatus: "approved", appointmentId: booked.id, amountCents: booked.bookedDepositCents });
    const late = await reload(booked.id);
    expect(late.status).toBe("CANCELLED");
    // No refund credentials in tests: the refund stays pending for staff, never a revived visit.
    expect(["REFUND_PENDING", "REFUNDED"]).toContain(late.paymentStatus);
    expect((await db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: owner.id } })).points).toBe(50);
    const dto = publicAppointmentDto(late, await getSalonSettings());
    expect(dto.paymentActions).toEqual({ canPay: false, canRetry: false, preparing: false, manual: false });
    await db.customerCoupon.deleteMany({ where: { couponId: coupon.id } });
    await db.coupon.delete({ where: { id: coupon.id } });
  });

  it("no deposit: confirmed immediately and nothing to pay", async () => {
    process.env.PAYMENT_PROVIDER = "manual";
    const created = await createBooking({
      name: "Sin Anticipo",
      phone: "+523315599999",
      idempotencyKey: randomUUID(),
      managementToken: `${randomUUID()}${randomUUID()}`,
      layout: "SEQUENTIAL",
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, 1020) }],
    });
    expect(created.appointment.status).toBe("CONFIRMED");
    expect(created.appointment.paymentDueAt).toBeNull();
    expect(created.appointment.paymentActions).toEqual({ canPay: false, canRetry: false, preparing: false, manual: false });
  });
});
