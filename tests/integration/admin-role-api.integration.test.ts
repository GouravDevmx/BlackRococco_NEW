import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import {
  atLocal,
  createTestCatalog,
  hasIntegrationDatabase,
  resetTestScope,
  type TestCatalog,
} from "./helpers";

const authState = vi.hoisted(() => ({
  user: {
    id: "it-role-staff",
    name: "Scoped Technician",
    email: "it-role-staff@example.test",
    role: "TECHNICIAN" as const,
    technicianId: "",
    mustChangePassword: false,
  },
}));

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return {
    ...actual,
    requirePermission: vi.fn(async () => authState.user),
  };
});

import { GET as appointmentsGet } from "../../app/api/admin/appointments/route";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-role";
let catalog: TestCatalog;

async function createScopedAppointment(input: {
  id: string;
  reference: string;
  customerId: string;
  technicianId: string;
  startMinutes: number;
}) {
  const startAt = atLocal(catalog.date, input.startMinutes);
  const endAt = new Date(startAt.getTime() + 60 * 60_000);
  return db.appointment.create({
    data: {
      id: input.id,
      reference: input.reference,
      customerId: input.customerId,
      serviceId: catalog.serviceBId,
      technicianId: input.technicianId,
      bookedServiceName: "Pedicure integration",
      bookedServiceCategory: "Pies",
      bookedPriceCents: 55000,
      bookedDurationMinutes: 60,
      bookedDepositCents: 0,
      startAt,
      endAt,
      status: "CONFIRMED",
      paymentStatus: "NOT_REQUIRED",
      items: {
        create: {
          position: 0,
          serviceId: catalog.serviceBId,
          technicianId: input.technicianId,
          startAt,
          endAt,
          bookedServiceName: "Pedicure integration",
          bookedServiceCategory: "Pies",
          bookedPriceCents: 55000,
          bookedDurationMinutes: 60,
          bookedDepositCents: 0,
        },
      },
    },
  });
}

describeDb("technician API role scoping", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    authState.user.technicianId = catalog.technicianAId;
    const ownCustomer = await db.customer.create({
      data: {
        name: "Own Customer",
        phone: "33 6666 0001",
        phoneDisplay: "33 6666 0001",
        phoneE164: "+523366660001",
        email: `${prefix}-own@example.test`,
      },
    });
    const otherCustomer = await db.customer.create({
      data: {
        name: "Other Customer",
        phone: "33 6666 0002",
        phoneDisplay: "33 6666 0002",
        phoneE164: "+523366660002",
        email: `${prefix}-other@example.test`,
      },
    });
    await createScopedAppointment({
      id: `${prefix}-own`,
      reference: `${prefix.toUpperCase()}-OWN`,
      customerId: ownCustomer.id,
      technicianId: catalog.technicianAId,
      startMinutes: 600,
    });
    await createScopedAppointment({
      id: `${prefix}-other`,
      reference: `${prefix.toUpperCase()}-OTHER`,
      customerId: otherCustomer.id,
      technicianId: catalog.technicianBId,
      startMinutes: 600,
    });
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("does not return another technician's appointments", async () => {
    const response = await appointmentsGet(
      new Request(
        `http://localhost:3000/api/admin/appointments?from=${catalog.date}&to=${catalog.date}`,
      ),
    );
    const body = (await response.json()) as {
      appointments: Array<{ reference: string; items: Array<{ technician: { id: string } }> }>;
      pagination: { total: number };
    };
    expect(response.status).toBe(200);
    expect(body.pagination.total).toBe(1);
    expect(body.appointments.map((item) => item.reference)).toEqual([
      `${prefix.toUpperCase()}-OWN`,
    ]);
    expect(
      body.appointments[0].items.every(
        (item) => item.technician.id === catalog.technicianAId,
      ),
    ).toBe(true);
  });
});
