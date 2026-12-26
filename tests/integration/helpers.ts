import { db } from "../../lib/db";
import {
  addLocalDays,
  dayOfWeekForLocalDate,
  localToday,
  zonedDateTimeToUtc,
} from "../../lib/timezone";

const TEST_TIMEZONE = "America/Mexico_City";

export type TestCatalog = {
  prefix: string;
  date: string;
  serviceAId: string;
  serviceBId: string;
  depositServiceId: string;
  technicianAId: string;
  technicianBId: string;
  /** A receptionist, for visits entered from the agenda. */
  staffId: string;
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
  const [services, technicians, customers, staffUsers] = await Promise.all([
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
    db.staffUser.findMany({
      where: { OR: [{ id: { startsWith: `${prefix}-` } }, { email: { startsWith: `${prefix}-` } }] },
      select: { id: true },
    }),
  ]);
  const serviceIds = services.map((item) => item.id);
  const technicianIds = technicians.map((item) => item.id);
  const customerIds = customers.map((item) => item.id);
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
  if (technicianIds.length) await db.technician.deleteMany({ where: { id: { in: technicianIds } } });
  if (serviceIds.length) await db.serviceBundle.deleteMany({ where: { items: { some: { serviceId: { in: serviceIds } } } } });
  if (serviceIds.length) await db.service.deleteMany({ where: { id: { in: serviceIds } } });
  await db.serviceCategory.deleteMany({ where: { id: { startsWith: `${prefix}-` }, parentId: { not: null } } });
  await db.serviceCategory.deleteMany({ where: { id: { startsWith: `${prefix}-` } } });
}

/** The salon-wide deposit: a fixed amount per visit, or none with 0. */
export async function setDepositRule(fixedCents: number) {
  await db.salonSettings.update({
    where: { id: "primary" },
    data: fixedCents ? { depositMode: "FIXED", depositFixedCents: fixedCents, depositPercent: 0 } : { depositMode: "NONE", depositFixedCents: 0, depositPercent: 0 },
  });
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
      customerLoginCodeMinutes: 10,
      depositMode: "NONE",
    },
    update: {
      depositMode: "NONE",
      depositFixedCents: 0,
      depositPercent: 0,
      timezone: TEST_TIMEZONE,
      currency: "MXN",
      locale: "es-MX",
      slotMinutes: 30,
      bookingHorizonDays: 365,
      minLeadMinutes: 0,
      cancellationCutoffHours: 0,
      paymentHoldMinutes: 5,
      customerLoginCodeMinutes: 10,
    },
  });

  const serviceAId = `${prefix}-service-a`;
  const serviceBId = `${prefix}-service-b`;
  const depositServiceId = `${prefix}-service-deposit`;
  const technicianAId = `${prefix}-tech-a`;
  const technicianBId = `${prefix}-tech-b`;
  const categoryId = `${prefix}-cat-sub`;
  await db.serviceCategory.create({ data: { id: `${prefix}-cat-top`, name: "Pruebas" } });
  await db.serviceCategory.create({ data: { id: categoryId, name: "Integración", parentId: `${prefix}-cat-top` } });
  await db.service.createMany({
    data: [
      {
        id: serviceAId,
        name: "Manicure integration",
        categoryId,
        priceCents: 45000,
        durationMinutes: 120,
        depositCents: 0,
      },
      {
        id: serviceBId,
        name: "Pedicure integration",
        categoryId,
        priceCents: 55000,
        durationMinutes: 60,
        depositCents: 0,
      },
      {
        id: depositServiceId,
        name: "Servicio con depósito",
        categoryId,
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
  const staffId = `${prefix}-desk`;
  await db.staffUser.create({ data: { id: staffId, name: "Recepción", email: `${prefix}-desk@example.test`, passwordHash: "x", role: "RECEPTIONIST" } });

  return {
    prefix,
    date,
    serviceAId,
    serviceBId,
    depositServiceId,
    technicianAId,
    technicianBId,
    staffId,
  };
}

export function atLocal(date: string, minutes: number) {
  return zonedDateTimeToUtc(date, minutes, TEST_TIMEZONE);
}
