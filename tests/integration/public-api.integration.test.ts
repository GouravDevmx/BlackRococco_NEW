import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as appointmentPost } from "../../app/api/public/appointments/route";
import { db } from "../../lib/db";
import {
  createTestCatalog,
  hasIntegrationDatabase,
  resetTestScope,
  type TestCatalog,
} from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-api";
let catalog: TestCatalog;

function request(path: string, body: unknown, addressSuffix: string) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      "x-forwarded-for": `127.0.1.${addressSuffix}`,
      "user-agent": `vitest-${addressSuffix}`,
    },
    body: JSON.stringify(body),
  });
}

describeDb("public API route integration", () => {
  beforeAll(async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.RATE_LIMIT_SALT = "integration-rate-limit-salt-at-least-thirty-two-characters";
    process.env.NOTIFICATION_PROVIDER = "console";
    catalog = await createTestCatalog(prefix);
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("returns back-to-back multi-service times through the public route", async () => {
    const response = await availabilityPost(
      request(
        "/api/public/availability",
        {
          date: catalog.date,
          services: [
            { serviceId: catalog.serviceAId },
            { serviceId: catalog.serviceBId },
          ],
        },
        "11",
      ),
    );
    const body = (await response.json()) as {
      plans: Array<{ items: Array<{ startAt: string; endAt: string }> }>;
      nextDates: string[];
    };
    expect(response.status).toBe(200);
    expect(body.plans.length).toBeGreaterThan(0);
    expect(body.plans[0].items).toHaveLength(2);
    expect(body.plans[0].items[1].startAt).toBe(body.plans[0].items[0].endAt);
    expect(body.nextDates).toEqual([]);
  });

  it("rejects a cross-origin browser write", async () => {
    const response = await availabilityPost(
      new Request("http://localhost:3000/api/public/availability", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://attacker.example",
          "x-forwarded-for": "127.0.1.12",
        },
        body: JSON.stringify({
          date: catalog.date,
          services: [{ serviceId: catalog.serviceAId }],
        }),
      }),
    );
    const body = (await response.json()) as { code: string };
    expect(response.status).toBe(403);
    expect(body.code).toBe("INVALID_ORIGIN");
  });

  it("returns a stable validation error from the appointment route", async () => {
    const response = await appointmentPost(
      request(
        "/api/public/appointments",
        { name: "A", phone: "x", policyAccepted: false },
        "13",
      ),
    );
    const body = (await response.json()) as { code: string; requestId: string };
    expect(response.status).toBe(400);
    expect(body.code).toBe("INVALID_BOOKING_INPUT");
    expect(body.requestId).toBeTruthy();
  });

  it("refuses a specialist who does not do the service, and a hidden service", async () => {
    const otherTechnician = `${prefix}-tech-c`;
    await db.technician.create({ data: { id: otherTechnician, name: "Cami Integration" } });
    const wrong = await availabilityPost(request("/api/public/availability", { date: catalog.date, services: [{ serviceId: catalog.serviceAId, technicianId: otherTechnician }] }, "14"));
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { code: string }).code).toBe("INVALID_TECHNICIAN");
    await db.service.update({ where: { id: catalog.serviceBId }, data: { active: false } });
    try {
      const hidden = await availabilityPost(request("/api/public/availability", { date: catalog.date, services: [{ serviceId: catalog.serviceBId }] }, "15"));
      expect(((await hidden.json()) as { code: string }).code).toBe("INVALID_SERVICE");
    } finally {
      await db.service.update({ where: { id: catalog.serviceBId }, data: { active: true } });
    }
  });
});
