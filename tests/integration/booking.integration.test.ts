import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAvailability } from "../../lib/booking/availability-service";
import { createBooking } from "../../lib/booking/booking-service";
import { createOrMoveHold } from "../../lib/booking/hold-service";
import { cleanupExpiredReservations } from "../../lib/booking/slot-policy";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { withSerializableRetry } from "../../lib/transaction";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog, setDepositRule } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-booking";
let catalog: TestCatalog;
let slotIndex = 0;

function twoServices(limit = 100) {
  return getAvailability({ date: catalog.date, services: [{ serviceId: catalog.serviceAId }, { serviceId: catalog.serviceBId }], limit });
}
async function nextPlan() {
  const plan = (await twoServices()).plans[slotIndex++];
  if (!plan) throw new Error("No integration-test availability plan was produced");
  return plan;
}
const itemsOf = (plan: Awaited<ReturnType<typeof nextPlan>>) =>
  plan.items.map(({ position, serviceId, technicianId, startAt }) => ({ position, serviceId, technicianId, startAt }));

function bookingInput(plan: Awaited<ReturnType<typeof nextPlan>>, suffix: string) {
  return {
    name: `Cliente ${suffix}`,
    phone: `33 1000 ${String(1000 + slotIndex).padStart(4, "0")}`,
    email: `${prefix}-${suffix}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    items: itemsOf(plan),
    createdByStaffId: catalog.staffId,
  };
}

describeDb("booking, availability and reservation integration", () => {
  beforeAll(async () => {
    process.env.NOTIFICATION_PROVIDER = "console";
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("returns back-to-back plans: the second service starts when the first ends", async () => {
    const plan = await nextPlan();
    expect(plan.items).toHaveLength(2);
    expect(plan.items[1].startAt).toBe(plan.items[0].endAt);
    expect(plan.visitDurationMinutes).toBe(180);
    expect(plan.totalPriceCents).toBe(100000);
  });

  it("creates one visit with two service segments and is idempotent", async () => {
    const plan = await nextPlan();
    const input = bookingInput(plan, "multi-service");
    const first = await createBooking(input);
    const second = await createBooking(input);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.appointment.reference).toBe(first.appointment.reference);
    expect(first.appointment.items).toHaveLength(2);
    expect(first.appointment.service.durationMinutes).toBe(180);
    const row = await db.appointment.findUniqueOrThrow({ where: { reference: first.appointment.reference }, include: { items: true } });
    expect(row.items).toHaveLength(2);
    expect(row.bookedPriceCents).toBe(100000);
    expect(row.status).toBe("CONFIRMED");
    expect(row.createdByStaffId).toBe(catalog.staffId);
  });

  it("allows only one of two concurrent bookings for the same specialist and time", async () => {
    const plan = await nextPlan();
    const results = await Promise.allSettled([createBooking(bookingInput(plan, "concurrency-a")), createBooking(bookingInput(plan, "concurrency-b"))]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const reason = (results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(AppError);
    expect((reason as AppError).code).toBe("SLOT_TAKEN");
  });

  it("blocks availability while a temporary hold is active and releases it after expiry", async () => {
    const plan = await nextPlan();
    const quote = await createOrMoveHold({ token: `${randomUUID()}${randomUUID()}`, items: itemsOf(plan) });
    expect((await twoServices(300)).plans.some((candidate) => candidate.id === plan.id)).toBe(false);
    const cleanup = await withSerializableRetry((tx) => cleanupExpiredReservations(tx, new Date(new Date(quote.holdExpiresAt).getTime() + 1)));
    expect(cleanup.deletedHolds).toBeGreaterThanOrEqual(1);
    expect(await db.bookingHold.findFirst({ where: { items: { some: { serviceId: catalog.serviceAId } } } })).toBeNull();
  });

  it("a day off returns no times, and the next three open dates are suggested", async () => {
    const result = await getAvailability({ date: catalog.date, services: [{ serviceId: catalog.serviceBId }], suggestNextDates: true });
    expect(result.plans.length).toBeGreaterThan(0);
    expect(result.nextDates).toEqual([]);
    // The test specialists only work on the catalog date's weekday.
    const dayBefore = new Date(`${catalog.date}T12:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const closed = await getAvailability({ date: dayBefore.toISOString().slice(0, 10), services: [{ serviceId: catalog.serviceBId }], suggestNextDates: true });
    expect(closed.plans).toEqual([]);
    expect(closed.nextDates[0]).toBe(catalog.date);
  });

  it("expires unpaid appointments and releases every segment", async () => {
    await setDepositRule(10000);
    const created = await createBooking({
      name: "Cliente Expiry",
      phone: "33 2222 3333",
      email: `${prefix}-expiry@example.test`,
      idempotencyKey: randomUUID(),
      managementToken: `${randomUUID()}${randomUUID()}`,
      items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 1170) }],
      createdByStaffId: catalog.staffId,
    });
    const pending = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
    expect(pending.status).toBe("PENDING");
    expect(pending.paymentExpiresAt).not.toBeNull();
    await withSerializableRetry((tx) => cleanupExpiredReservations(tx, new Date(pending.paymentExpiresAt!.getTime() + 1)));
    const expired = await db.appointment.findUniqueOrThrow({ where: { id: pending.id }, include: { items: true, payments: true } });
    expect(expired.status).toBe("CANCELLED");
    expect(expired.paymentStatus).toBe("FAILED");
    expect(expired.items.every((item) => !item.blocksSchedule)).toBe(true);
    expect(expired.payments.every((payment) => payment.status === "FAILED")).toBe(true);
  });
});
