import { db } from "../../lib/db";
import {
  addLocalDays,
  dayOfWeekForLocalDate,
  localToday,
  zonedDateTimeToUtc,
} from "../../lib/timezone";

export const TEST_TIMEZONE = "America/Mexico_City";

export type TestCatalog = {
  prefix: string;
  date: string;
  serviceAId: string;
  serviceBId: string;
  depositServiceId: string;
  technicianAId: string;
  technicianBId: string;
};

export function hasIntegrationDatabase() {
  if (process.env.RUN_DATABASE_TESTS !== "true") return false;
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("RUN_DATABASE_TESTS=true requires DATABASE_URL.");
  let databaseName = "";
  try {
    databaseName = decodeURIComponent(new URL(value).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("DATABASE_URL is not valid.");
  }
  if (!/test/i.test(databaseName) && process.env.ALLOW_UNSAFE_TEST_DATABASE !== "true") {
    throw new Error(
      `Refusing to run database integration tests against database "${databaseName}". ` +
      "Use a database name containing 'test' or set ALLOW_UNSAFE_TEST_DATABASE=true deliberately.",
    );
  }
  return true;
}

export async function resetTestScope(prefix: string) {
  const [services, technicians, customers, offers, inventoryItems, staffUsers] = await Promise.all([
    db.service.findMany({
      where: { id: { startsWith: `${prefix}-` } },
      select: { id: true },
    }),
    db.technician.findMany({
      where: { id: { startsWith: `${prefix}-` } },
      select: { id: true },
    }),
    db.customer.findMany({
      where: { email: { startsWith: `${prefix}-` } },
      select: { id: true },
    }),
    db.offerPlan.findMany({
      where: { id: { startsWith: `${prefix}-` } },
      select: { id: true },
    }),
    db.inventoryItem.findMany({
      where: { id: { startsWith: `${prefix}-` } },
      select: { id: true },
    }),
    db.staffUser.findMany({
      where: { OR: [{ id: { startsWith: `${prefix}-` } }, { email: { startsWith: `${prefix}-` } }] },
      select: { id: true },
    }),
  ]);
  const serviceIds = services.map((item) => item.id);
  const technicianIds = technicians.map((item) => item.id);
  const customerIds = customers.map((item) => item.id);
  const offerIds = offers.map((item) => item.id);
  const inventoryItemIds = inventoryItems.map((item) => item.id);
  const staffUserIds = staffUsers.map((item) => item.id);

  if (serviceIds.length || technicianIds.length) {
    await db.bookingHold.deleteMany({
      where: {
        OR: [
          ...(serviceIds.length ? [{ serviceId: { in: serviceIds } }] : []),
          ...(technicianIds.length ? [{ technicianId: { in: technicianIds } }] : []),
          ...(serviceIds.length ? [{ items: { some: { serviceId: { in: serviceIds } } } }] : []),
        ],
      },
    });
  }
  await db.waitlistEntry.deleteMany({
    where: customerIds.length ? { customerId: { in: customerIds } } : { id: "__none__" },
  });
  if (serviceIds.length || technicianIds.length || customerIds.length) {
    await db.appointment.deleteMany({
      where: {
        OR: [
          ...(serviceIds.length ? [{ serviceId: { in: serviceIds } }] : []),
          ...(technicianIds.length ? [{ technicianId: { in: technicianIds } }] : []),
          ...(serviceIds.length ? [{ items: { some: { serviceId: { in: serviceIds } } } }] : []),
          ...(customerIds.length ? [{ customerId: { in: customerIds } }] : []),
        ],
      },
    });
  }
  if (staffUserIds.length || technicianIds.length) {
    await db.staffUser.deleteMany({
      where: {
        OR: [
          ...(staffUserIds.length ? [{ id: { in: staffUserIds } }] : []),
          ...(technicianIds.length ? [{ technicianId: { in: technicianIds } }] : []),
        ],
      },
    });
  }
  if (customerIds.length) await db.customer.deleteMany({ where: { id: { in: customerIds } } });
  if (offerIds.length) await db.offerPlan.deleteMany({ where: { id: { in: offerIds } } });
  if (inventoryItemIds.length) {
    await db.inventoryItem.deleteMany({ where: { id: { in: inventoryItemIds } } });
  }
  if (technicianIds.length) await db.technician.deleteMany({ where: { id: { in: technicianIds } } });
  if (serviceIds.length) await db.service.deleteMany({ where: { id: { in: serviceIds } } });
}

export async function createTestCatalog(prefix: string): Promise<TestCatalog> {
  await resetTestScope(prefix);
  await db.salonSettings.upsert({
    where: { id: "primary" },
    create: {
      id: "primary",
      name: "Integration Test Salon",
      address: "Test address",
      timezone: TEST_TIMEZONE,
      currency: "MXN",
      locale: "es-MX",
      slotMinutes: 30,
      bookingHorizonDays: 365,
      minLeadMinutes: 0,
      cancellationCutoffHours: 0,
      paymentHoldMinutes: 5,
      waitlistOfferMinutes: 30,
      customerLoginCodeMinutes: 10,
      loyaltyEarnEveryCents: 1000,
      loyaltyRedemptionCents: 100,
      loyaltyMinimumRedeemPoints: 20,
      allowNegativeInventory: false,
    },
    update: {
      timezone: TEST_TIMEZONE,
      currency: "MXN",
      locale: "es-MX",
      slotMinutes: 30,
      bookingHorizonDays: 365,
      minLeadMinutes: 0,
      cancellationCutoffHours: 0,
      paymentHoldMinutes: 5,
      waitlistOfferMinutes: 30,
      customerLoginCodeMinutes: 10,
      loyaltyEarnEveryCents: 1000,
      loyaltyRedemptionCents: 100,
      loyaltyMinimumRedeemPoints: 20,
      allowNegativeInventory: false,
    },
  });

  const serviceAId = `${prefix}-service-a`;
  const serviceBId = `${prefix}-service-b`;
  const depositServiceId = `${prefix}-service-deposit`;
  const technicianAId = `${prefix}-tech-a`;
  const technicianBId = `${prefix}-tech-b`;
  await db.service.createMany({
    data: [
      {
        id: serviceAId,
        name: "Manicure integration",
        category: "Manos",
        priceCents: 45000,
        durationMinutes: 120,
        depositCents: 0,
      },
      {
        id: serviceBId,
        name: "Pedicure integration",
        category: "Pies",
        priceCents: 55000,
        durationMinutes: 60,
        depositCents: 0,
      },
      {
        id: depositServiceId,
        name: "Servicio con depósito",
        category: "Pruebas",
        priceCents: 30000,
        durationMinutes: 30,
        depositCents: 10000,
      },
    ],
  });
  await db.technician.createMany({
    data: [
      { id: technicianAId, name: "Ana Integration" },
      { id: technicianBId, name: "Bea Integration" },
    ],
  });
  await db.technicianService.createMany({
    data: [
      { technicianId: technicianAId, serviceId: serviceAId },
      { technicianId: technicianAId, serviceId: serviceBId },
      { technicianId: technicianAId, serviceId: depositServiceId },
      { technicianId: technicianBId, serviceId: serviceAId },
      { technicianId: technicianBId, serviceId: serviceBId },
      { technicianId: technicianBId, serviceId: depositServiceId },
    ],
  });

  const date = addLocalDays(localToday(TEST_TIMEZONE), 14);
  const dayOfWeek = dayOfWeekForLocalDate(date);
  await db.workSchedule.createMany({
    data: [technicianAId, technicianBId].map((technicianId) => ({
      id: `${technicianId}-schedule-${dayOfWeek}`,
      technicianId,
      dayOfWeek,
      startMinutes: 540,
      endMinutes: 1200,
    })),
  });

  return {
    prefix,
    date,
    serviceAId,
    serviceBId,
    depositServiceId,
    technicianAId,
    technicianBId,
  };
}

export function atLocal(date: string, minutes: number) {
  return zonedDateTimeToUtc(date, minutes, TEST_TIMEZONE);
}

export async function disconnectIntegrationDatabase() {
  await db.$disconnect();
}
