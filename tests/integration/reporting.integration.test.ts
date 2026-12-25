import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { getBusinessReport } from "../../lib/reporting/service";
import { addLocalDays } from "../../lib/timezone";
import {
  atLocal,
  createTestCatalog,
  hasIntegrationDatabase,
  resetTestScope,
  type TestCatalog,
} from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-report";
let catalog: TestCatalog;

async function createVisit(input: {
  id: string;
  reference: string;
  customerId: string;
  status: "COMPLETED" | "NO_SHOW" | "CANCELLED";
  date: string;
  startMinutes: number;
  priceCents: number;
  discountCents?: number;
  paymentCents?: number;
  paymentStatus?: "PAID" | "REFUND_PENDING" | "REFUNDED";
  twoSegments?: boolean;
}) {
  const startAt = atLocal(input.date, input.startMinutes);
  const secondStart = input.twoSegments ? startAt : new Date(startAt.getTime() + 120 * 60_000);
  const endAt = new Date(startAt.getTime() + 120 * 60_000);
  const discountCents = input.discountCents ?? 0;
  const blocksSchedule = !["NO_SHOW", "CANCELLED"].includes(input.status);
  return db.appointment.create({
    data: {
      id: input.id,
      reference: input.reference,
      customerId: input.customerId,
      serviceId: catalog.serviceAId,
      technicianId: catalog.technicianAId,
      bookedServiceName: input.twoSegments ? "Manicure + Pedicure" : "Manicure",
      bookedServiceCategory: input.twoSegments ? "Manos + Pies" : "Manos",
      bookedPriceCents: input.priceCents,
      bookedDurationMinutes: 120,
      bookedDepositCents: input.paymentCents ?? 0,
      discountCents,
      planDiscountCents: discountCents,
      loyaltyDiscountCents: 0,
      layout: input.twoSegments ? "PARALLEL" : "SEQUENTIAL",
      startAt,
      endAt,
      status: input.status,
      paymentStatus: input.paymentCents ? input.paymentStatus || "PAID" : "NOT_REQUIRED",
      items: {
        create: input.twoSegments
          ? [
              {
                position: 0,
                serviceId: catalog.serviceAId,
                technicianId: catalog.technicianAId,
                startAt,
                endAt,
                bookedServiceName: "Manicure integration",
                bookedServiceCategory: "Manos",
                bookedPriceCents: 45000,
                bookedDurationMinutes: 120,
                bookedDepositCents: 0,
                blocksSchedule,
              },
              {
                position: 1,
                serviceId: catalog.serviceBId,
                technicianId: catalog.technicianBId,
                startAt: secondStart,
                endAt: new Date(secondStart.getTime() + 60 * 60_000),
                bookedServiceName: "Pedicure integration",
                bookedServiceCategory: "Pies",
                bookedPriceCents: 55000,
                bookedDurationMinutes: 60,
                bookedDepositCents: 0,
                blocksSchedule,
              },
            ]
          : [
              {
                position: 0,
                serviceId: catalog.serviceAId,
                technicianId: catalog.technicianAId,
                startAt,
                endAt,
                bookedServiceName: "Manicure integration",
                bookedServiceCategory: "Manos",
                bookedPriceCents: input.priceCents,
                bookedDurationMinutes: 120,
                bookedDepositCents: input.paymentCents ?? 0,
                blocksSchedule,
              },
            ],
      },
      ...(input.paymentCents
        ? {
            payments: {
              create: {
                provider: "manual",
                amountCents: input.paymentCents,
                method: "TRANSFER",
                status: input.paymentStatus || "PAID",
                ...(input.paymentStatus === "REFUNDED" ? { refundedAt: new Date() } : {}),
              },
            },
          }
        : {}),
    },
  });
}

describeDb("business reporting integration", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    const returning = await db.customer.create({
      data: {
        name: "Returning Customer",
        phone: "33 5555 0001",
        phoneDisplay: "33 5555 0001",
        phoneE164: "+523355550001",
        email: `${prefix}-returning@example.test`,
      },
    });
    const newcomer = await db.customer.create({
      data: {
        name: "New Customer",
        phone: "33 5555 0002",
        phoneDisplay: "33 5555 0002",
        phoneE164: "+523355550002",
        email: `${prefix}-new@example.test`,
      },
    });
    await createVisit({
      id: `${prefix}-prior`,
      reference: `${prefix.toUpperCase()}-PRIOR`,
      customerId: returning.id,
      status: "COMPLETED",
      date: addLocalDays(catalog.date, -1),
      startMinutes: 600,
      priceCents: 45000,
    });
    await createVisit({
      id: `${prefix}-completed`,
      reference: `${prefix.toUpperCase()}-COMPLETED`,
      customerId: returning.id,
      status: "COMPLETED",
      date: catalog.date,
      startMinutes: 600,
      priceCents: 100000,
      discountCents: 10000,
      paymentCents: 20000,
      twoSegments: true,
    });
    await createVisit({
      id: `${prefix}-no-show`,
      reference: `${prefix.toUpperCase()}-NOSHOW`,
      customerId: newcomer.id,
      status: "NO_SHOW",
      date: catalog.date,
      startMinutes: 780,
      priceCents: 45000,
    });
    await createVisit({
      id: `${prefix}-cancelled`,
      reference: `${prefix.toUpperCase()}-CANCELLED`,
      customerId: newcomer.id,
      status: "CANCELLED",
      date: catalog.date,
      startMinutes: 930,
      priceCents: 45000,
      paymentCents: 5000,
      paymentStatus: "REFUNDED",
    });
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("calculates revenue, rates, customer mix, service mix and utilization", async () => {
    const report = await getBusinessReport({ from: catalog.date, to: catalog.date });
    expect(report.summary.visits).toBe(3);
    expect(report.summary.completed).toBe(1);
    expect(report.summary.completedRevenueCents).toBe(90000);
    expect(report.summary.collectedDepositCents).toBe(25000);
    expect(report.summary.refundedDepositCents).toBe(5000);
    expect(report.summary.averageTicketCents).toBe(90000);
    expect(report.summary.noShowRatePercent).toBe(50);
    expect(report.summary.cancellationRatePercent).toBeCloseTo(33.33, 2);
    expect(report.summary.newCustomers).toBe(1);
    expect(report.summary.returningCustomers).toBe(1);

    const manicure = report.byService.find((item) => item.id === catalog.serviceAId);
    const pedicure = report.byService.find((item) => item.id === catalog.serviceBId);
    expect(manicure?.revenueCents).toBe(40500);
    expect(pedicure?.revenueCents).toBe(49500);

    const technicianA = report.byTechnician.find(
      (item) => item.technicianId === catalog.technicianAId,
    );
    const technicianB = report.byTechnician.find(
      (item) => item.technicianId === catalog.technicianBId,
    );
    expect(technicianA?.bookedMinutes).toBe(120);
    expect(technicianB?.bookedMinutes).toBe(60);
    expect(technicianA?.utilizationPercent).toBeCloseTo(18.18, 2);
    expect(technicianB?.utilizationPercent).toBeCloseTo(9.09, 2);
  });
});
