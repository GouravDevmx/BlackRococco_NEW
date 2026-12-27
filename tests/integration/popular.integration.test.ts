import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { popularServiceIds } from "../../lib/booking/availability-service";
import { createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/** "Lo más pedido" comes from real visits only: at least three in the last 60 days, cancelled ones not counted. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-popular";
let catalog: TestCatalog;
let made = 0;

async function visits(serviceId: string, count: number, status: "CONFIRMED" | "CANCELLED" = "CONFIRMED", daysAgo = 3) {
  for (let index = 0; index < count; index += 1) {
    made += 1;
    const phone = `+523314${String(700000 + made)}`;
    const startAt = new Date(Date.now() - daysAgo * 86_400_000 + made * 7_200_000);
    const endAt = new Date(startAt.getTime() + 3_600_000);
    const booked = { bookedServiceName: "Servicio", bookedServiceCategory: "Pruebas", bookedPriceCents: 10000, bookedDurationMinutes: 60, bookedDepositCents: 0 };
    await db.appointment.create({
      data: {
        reference: `BR-IT-POP-${made}`,
        status,
        customer: { create: { name: "Clienta Popular", phone, phoneE164: phone, email: `${prefix}-${made}@example.test` } },
        service: { connect: { id: serviceId } },
        technician: { connect: { id: catalog.technicianAId } },
        startAt, endAt, ...booked,
        items: { create: [{ serviceId, technicianId: catalog.technicianAId, position: 0, startAt, endAt, ...booked }] },
      },
    });
  }
}

describeDb("most booked services", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    await visits(catalog.serviceAId, 3);
    await visits(catalog.serviceBId, 2);
    await visits(catalog.serviceBId, 4, "CANCELLED");
    await visits(catalog.depositServiceId, 5, "CONFIRMED", 90);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("counts three or more recent, not cancelled visits", async () => {
    const popular = await popularServiceIds(100, 3);
    expect(popular).toContain(catalog.serviceAId);
    expect(popular).not.toContain(catalog.serviceBId); // 2 real + 4 cancelled
    expect(popular).not.toContain(catalog.depositServiceId); // older than 60 days
  });
});
