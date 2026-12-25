import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAvailability } from "../../lib/booking/availability-service";
import { createBooking } from "../../lib/booking/booking-service";
import { createOrMoveHold } from "../../lib/booking/hold-service";
import { cleanupExpiredReservations } from "../../lib/booking/slot-policy";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { withSerializableRetry } from "../../lib/transaction";
import {
  atLocal,
  createTestCatalog,
  hasIntegrationDatabase,
  resetTestScope,
  type TestCatalog,
} from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-booking";
let catalog: TestCatalog;
let slotIndex = 0;

async function parallelPlan() {
  const result = await getAvailability({
    date: catalog.date,
    layout: "PARALLEL",
    services: [{ serviceId: catalog.serviceAId }, { serviceId: catalog.serviceBId }],
    limit: 100,
  });
  const plan = result.plans[slotIndex++];
  if (!plan) throw new Error("No integration-test availability plan was produced");
  return plan;
}

function bookingInput(plan: Awaited<ReturnType<typeof parallelPlan>>, suffix: string) {
  return {
    name: `Cliente ${suffix}`,
    phone: `33 1000 ${String(1000 + slotIndex).padStart(4, "0")}`,
    email: `${prefix}-${suffix}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    layout: plan.layout,
    items: plan.items.map((item) => ({
      position: item.position,
      serviceId: item.serviceId,
      technicianId: item.technicianId,
      startAt: item.startAt,
    })),
  } as const;
}

describeDb("booking, availability and reservation integration", () => {
  beforeAll(async () => {
    process.env.PAYMENT_PROVIDER = "manual";
    process.env.NOTIFICATION_PROVIDER = "none";
    process.env.CALENDAR_PROVIDER = "none";
    catalog = await createTestCatalog(prefix);
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("returns an authoritative parallel plan with one segment per service", async () => {
    const plan = await parallelPlan();
    expect(plan.items).toHaveLength(2);
    expect(plan.items[0].startAt).toBe(plan.items[1].startAt);
    expect(plan.items[0].technicianId).not.toBe(plan.items[1].technicianId);
    expect(plan.visitDurationMinutes).toBe(120);
    expect(plan.totalPriceCents).toBe(100000);
  });

  it("creates one visit with multiple service segments and is idempotent", async () => {
    const plan = await parallelPlan();
    const input = bookingInput(plan, "multi-service");
    const first = await createBooking(input);
    const second = await createBooking(input);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.appointment.reference).toBe(first.appointment.reference);
    expect(first.appointment.items).toHaveLength(2);
    expect(first.appointment.layout).toBe("PARALLEL");
    expect(first.appointment.service.durationMinutes).toBe(120);

    const row = await db.appointment.findUnique({
      where: { reference: first.appointment.reference },
      include: { items: { orderBy: { position: "asc" } } },
    });
    expect(row?.items).toHaveLength(2);
    expect(row?.bookedPriceCents).toBe(100000);
    expect(row?.status).toBe("CONFIRMED");
  });

  it("allows only one of two concurrent bookings for the same technician segments", async () => {
    const plan = await parallelPlan();
    const [left, right] = await Promise.allSettled([
      createBooking(bookingInput(plan, "concurrency-a")),
      createBooking(bookingInput(plan, "concurrency-b")),
    ]);
    const fulfilled = [left, right].filter((result) => result.status === "fulfilled");
    const rejected = [left, right].filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(AppError);
    expect((reason as AppError).code).toBe("SLOT_TAKEN");
  });

  it("blocks availability while a temporary hold is active and releases it after expiry", async () => {
    const plan = await parallelPlan();
    const token = `${randomUUID()}${randomUUID()}`;
    const held = await createOrMoveHold({
      token,
      layout: plan.layout,
      items: plan.items.map((item) => ({
        position: item.position,
        serviceId: item.serviceId,
        technicianId: item.technicianId,
        startAt: item.startAt,
      })),
    });
    const whileHeld = await getAvailability({
      date: catalog.date,
      layout: "PARALLEL",
      services: [{ serviceId: catalog.serviceAId }, { serviceId: catalog.serviceBId }],
      limit: 300,
    });
    expect(whileHeld.plans.some((candidate) => candidate.id === plan.id)).toBe(false);

    const cleanup = await withSerializableRetry((tx) =>
      cleanupExpiredReservations(tx, new Date(new Date(held.expiresAt).getTime() + 1)),
    );
    expect(cleanup.deletedHolds).toBeGreaterThanOrEqual(1);
    const row = await db.bookingHold.findFirst({
      where: { items: { some: { serviceId: catalog.serviceAId } } },
    });
    expect(row).toBeNull();
  });

  it("expires unpaid appointments and releases every segment", async () => {
    const startAt = atLocal(catalog.date, 1170);
    const created = await createBooking({
      name: "Cliente Expiry",
      phone: "33 2222 3333",
      email: `${prefix}-expiry@example.test`,
      idempotencyKey: randomUUID(),
      managementToken: `${randomUUID()}${randomUUID()}`,
      layout: "SEQUENTIAL",
      items: [
        {
          position: 0,
          serviceId: catalog.depositServiceId,
          technicianId: catalog.technicianAId,
          startAt,
        },
      ],
    });
    const pending = await db.appointment.findUniqueOrThrow({
      where: { reference: created.appointment.reference },
      include: { items: true, payments: true },
    });
    expect(pending.status).toBe("PENDING");
    expect(pending.paymentExpiresAt).not.toBeNull();

    await withSerializableRetry((tx) =>
      cleanupExpiredReservations(tx, new Date(pending.paymentExpiresAt!.getTime() + 1)),
    );
    const expired = await db.appointment.findUniqueOrThrow({
      where: { id: pending.id },
      include: { items: true, payments: true },
    });
    expect(expired.status).toBe("CANCELLED");
    expect(expired.paymentStatus).toBe("FAILED");
    expect(expired.items.every((item) => !item.blocksSchedule)).toBe(true);
    expect(expired.payments.every((payment) => payment.status === "FAILED")).toBe(true);
  });
});
