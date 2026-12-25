import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelAppointmentForAuthenticatedCustomer, changeAppointmentStatus } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import { db } from "../../lib/db";
import { expireCustomerPlans } from "../../lib/offers/service";
import {
  atLocal,
  createTestCatalog,
  hasIntegrationDatabase,
  resetTestScope,
  type TestCatalog,
} from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-benefits";
let catalog: TestCatalog;
let managerId = "";
let technicianStaffId = "";

function token() {
  return `${randomUUID()}${randomUUID()}`;
}

async function customer(suffix: string, phoneE164: string) {
  return db.customer.create({
    data: {
      name: `Benefit Customer ${suffix}`,
      phone: phoneE164,
      phoneDisplay: phoneE164,
      phoneE164,
      email: `${prefix}-${suffix}@example.test`,
    },
  });
}

function bookingInput(input: {
  customerId?: string;
  customerPlanId?: string;
  suffix: string;
  items: { position: number; serviceId: string; technicianId: string; startAt: Date }[];
  layout?: "SEQUENTIAL" | "PARALLEL";
}) {
  const lastFour = String(
    [...input.suffix].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 10_000,
  ).padStart(4, "0");
  return {
    name: `Benefit Customer ${input.suffix}`,
    phone: `+52331234${lastFour}`,
    email: `${prefix}-${input.suffix}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: token(),
    layout: input.layout || "SEQUENTIAL",
    items: input.items,
    authenticatedCustomerId: input.customerId,
    customerPlanId: input.customerPlanId,
  };
}

describeDb("packages, loyalty and inventory integration", () => {
  beforeAll(async () => {
    process.env.PAYMENT_PROVIDER = "manual";
    process.env.NOTIFICATION_PROVIDER = "none";
    process.env.CALENDAR_PROVIDER = "none";
    catalog = await createTestCatalog(prefix);
    const manager = await db.staffUser.create({
      data: {
        id: `${prefix}-manager`,
        name: "Integration Manager",
        email: `${prefix}-manager@example.test`,
        passwordHash: "not-used-in-service-tests",
        role: "MANAGER",
        active: true,
        mustChangePassword: false,
      },
    });
    const technician = await db.staffUser.create({
      data: {
        id: `${prefix}-technician-user`,
        name: "Integration Technician",
        email: `${prefix}-technician@example.test`,
        passwordHash: "not-used-in-service-tests",
        role: "TECHNICIAN",
        technicianId: catalog.technicianAId,
        active: true,
        mustChangePassword: false,
      },
    });
    managerId = manager.id;
    technicianStaffId = technician.id;
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("honors an already sold package after the catalogue offer is archived and restores credit on cancellation", async () => {
    const owner = await customer("plan", "+523312340101");
    const offer = await db.offerPlan.create({
      data: {
        id: `${prefix}-offer-package`,
        type: "PACKAGE",
        name: "Archived package",
        priceCents: 40000,
        validDays: 90,
        active: false,
        services: { create: { serviceId: catalog.serviceAId, quantity: 1 } },
      },
    });
    const customerPlan = await db.customerPlan.create({
      data: {
        id: `${prefix}-customer-plan`,
        customerId: owner.id,
        offerPlanId: offer.id,
        status: "ACTIVE",
        startsAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
        credits: {
          create: {
            serviceId: catalog.serviceAId,
            totalUses: 1,
            remainingUses: 1,
          },
        },
      },
    });

    const created = await createBooking({
      ...bookingInput({
        customerId: owner.id,
        customerPlanId: customerPlan.id,
        suffix: "plan",
        items: [{
          position: 0,
          serviceId: catalog.serviceAId,
          technicianId: catalog.technicianAId,
          startAt: atLocal(catalog.date, 540),
        }],
      }),
      phone: owner.phone,
    });
    expect(created.appointment.discountCents).toBe(45000);
    expect(created.appointment.paymentStatus).toBe("NOT_REQUIRED");
    const bookedAppointment = await db.appointment.findUniqueOrThrow({
      where: { reference: created.appointment.reference },
    });
    const used = await db.customerPlanCredit.findUniqueOrThrow({
      where: { customerPlanId_serviceId: { customerPlanId: customerPlan.id, serviceId: catalog.serviceAId } },
    });
    expect(used.remainingUses).toBe(0);

    await cancelAppointmentForAuthenticatedCustomer({
      appointmentId: bookedAppointment.id,
      customerId: owner.id,
      reason: "Integration cancellation",
    });
    const restored = await db.customerPlanCredit.findUniqueOrThrow({
      where: { customerPlanId_serviceId: { customerPlanId: customerPlan.id, serviceId: catalog.serviceAId } },
    });
    expect(restored.remainingUses).toBe(1);
  });

  it("stores zero-quantity membership scope markers and applies the configured discount", async () => {
    const owner = await customer("membership", "+523312340103");
    const offer = await db.offerPlan.create({
      data: {
        id: `${prefix}-offer-membership`,
        type: "MEMBERSHIP",
        name: "Scoped membership",
        priceCents: 15000,
        validDays: 30,
        billingIntervalMonths: 1,
        discountPercent: 20,
        active: true,
        services: { create: { serviceId: catalog.serviceBId, quantity: 0 } },
      },
    });
    const customerPlan = await db.customerPlan.create({
      data: {
        id: `${prefix}-membership-plan`,
        customerId: owner.id,
        offerPlanId: offer.id,
        status: "ACTIVE",
        startsAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
      },
    });

    const created = await createBooking({
      ...bookingInput({
        customerId: owner.id,
        customerPlanId: customerPlan.id,
        suffix: "membership",
        items: [{
          position: 0,
          serviceId: catalog.serviceBId,
          technicianId: catalog.technicianAId,
          startAt: atLocal(catalog.date, 1080),
        }],
      }),
      phone: owner.phone,
    });
    expect(created.appointment.planDiscountCents).toBe(11000);
    expect(created.appointment.netPriceCents).toBe(44000);
    expect(await db.customerPlanCredit.count({ where: { customerPlanId: customerPlan.id } })).toBe(0);
  });

  it("consumes inventory and awards loyalty exactly once when a visit is completed", async () => {
    const inventory = await db.inventoryItem.create({
      data: {
        id: `${prefix}-inventory-polish`,
        name: "Gel polish integration",
        unit: "ml",
        quantityMilliunits: 1000,
        reorderLevelMilliunits: 300,
        active: true,
        serviceUsages: {
          create: { serviceId: catalog.serviceBId, quantityMilliunits: 250 },
        },
      },
    });
    const created = await createBooking(bookingInput({
      suffix: "inventory",
      items: [{
        position: 0,
        serviceId: catalog.serviceBId,
        technicianId: catalog.technicianAId,
        startAt: atLocal(catalog.date, 780),
      }],
    }));
    const bookedAppointment = await db.appointment.findUniqueOrThrow({
      where: { reference: created.appointment.reference },
    });
    const actor = { id: managerId, role: "MANAGER" as const, technicianId: null };
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "CHECKED_IN", actor });
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "IN_SERVICE", actor });
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "COMPLETED", actor });
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "COMPLETED", actor });

    const [stock, movements, account, appointment] = await Promise.all([
      db.inventoryItem.findUniqueOrThrow({ where: { id: inventory.id } }),
      db.inventoryMovement.findMany({ where: { appointmentId: bookedAppointment.id } }),
      db.loyaltyAccount.findUniqueOrThrow({ where: { customerId: bookedAppointment.customerId } }),
      db.appointment.findUniqueOrThrow({ where: { id: bookedAppointment.id } }),
    ]);
    expect(stock.quantityMilliunits).toBe(750);
    expect(movements).toHaveLength(1);
    expect(movements[0].quantityDeltaMilliunits).toBe(-250);
    expect(account.points).toBe(55);
    expect(appointment.loyaltyPointsEarned).toBe(55);
  });

  it("requires front-desk authority to complete a visit shared by multiple technicians", async () => {
    const created = await createBooking(bookingInput({
      suffix: "multi-tech",
      layout: "PARALLEL",
      items: [
        {
          position: 0,
          serviceId: catalog.serviceAId,
          technicianId: catalog.technicianAId,
          startAt: atLocal(catalog.date, 960),
        },
        {
          position: 1,
          serviceId: catalog.serviceBId,
          technicianId: catalog.technicianBId,
          startAt: atLocal(catalog.date, 960),
        },
      ],
    }));
    const bookedAppointment = await db.appointment.findUniqueOrThrow({
      where: { reference: created.appointment.reference },
    });
    const manager = { id: managerId, role: "MANAGER" as const, technicianId: null };
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "CHECKED_IN", actor: manager });
    await changeAppointmentStatus({ appointmentId: bookedAppointment.id, nextStatus: "IN_SERVICE", actor: manager });

    await expect(changeAppointmentStatus({
      appointmentId: bookedAppointment.id,
      nextStatus: "COMPLETED",
      actor: { id: technicianStaffId, role: "TECHNICIAN", technicianId: catalog.technicianAId },
    })).rejects.toMatchObject({ code: "MULTI_TECH_VISIT_REQUIRES_FRONT_DESK" });
    expect((await db.appointment.findUniqueOrThrow({ where: { id: bookedAppointment.id } })).status).toBe("IN_SERVICE");
  });

  it("expires active customer plans without touching future plans", async () => {
    const owner = await customer("expiry", "+523312340102");
    const offer = await db.offerPlan.create({
      data: {
        id: `${prefix}-offer-expiry`,
        type: "MEMBERSHIP",
        name: "Expiry membership",
        priceCents: 10000,
        validDays: 30,
        active: true,
      },
    });
    const [expiredPlan, futurePlan] = await Promise.all([
      db.customerPlan.create({
        data: {
          id: `${prefix}-expired-plan`,
          customerId: owner.id,
          offerPlanId: offer.id,
          status: "ACTIVE",
          startsAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 60_000),
        },
      }),
      db.customerPlan.create({
        data: {
          id: `${prefix}-future-plan`,
          customerId: owner.id,
          offerPlanId: offer.id,
          status: "ACTIVE",
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      }),
    ]);
    const result = await expireCustomerPlans();
    expect(result.expired).toBeGreaterThanOrEqual(1);
    const rows = await db.customerPlan.findMany({ where: { id: { in: [expiredPlan.id, futurePlan.id] } } });
    expect(rows.find((item) => item.id === expiredPlan.id)?.status).toBe("EXPIRED");
    expect(rows.find((item) => item.id === futurePlan.id)?.status).toBe("ACTIVE");
  });
});
