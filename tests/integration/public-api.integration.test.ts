import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as appointmentPost } from "../../app/api/public/appointments/route";
import {
  DELETE as waitlistDelete,
  POST as waitlistPost,
} from "../../app/api/public/waitlist/route";
import { db } from "../../lib/db";
import { hashToken } from "../../lib/security";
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
    process.env.NOTIFICATION_PROVIDER = "none";
    catalog = await createTestCatalog(prefix);
  });

  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("returns multi-service availability through the public route", async () => {
    const response = await availabilityPost(
      request(
        "/api/public/availability",
        {
          date: catalog.date,
          layout: "PARALLEL",
          services: [
            { serviceId: catalog.serviceAId },
            { serviceId: catalog.serviceBId },
          ],
        },
        "11",
      ),
    );
    const body = (await response.json()) as {
      plans: Array<{ layout: string; items: Array<{ technicianId: string }> }>;
    };
    expect(response.status).toBe(200);
    expect(body.plans.length).toBeGreaterThan(0);
    expect(body.plans[0].layout).toBe("PARALLEL");
    expect(body.plans[0].items).toHaveLength(2);
    expect(body.plans[0].items[0].technicianId).not.toBe(body.plans[0].items[1].technicianId);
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
          layout: "SEQUENTIAL",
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

  it("creates and cancels a multi-service waitlist entry through the API", async () => {
    const managementToken = `${randomUUID()}${randomUUID()}`;
    const createResponse = await waitlistPost(
      request(
        "/api/public/waitlist",
        {
          managementToken,
          name: "Cliente Waitlist",
          phone: "33 4444 5555",
          email: `${prefix}-waitlist@example.test`,
          layout: "PARALLEL",
          dateFrom: catalog.date,
          dateTo: catalog.date,
          preferredStartMinutes: 600,
          preferredEndMinutes: 1080,
          services: [
            { serviceId: catalog.serviceAId },
            { serviceId: catalog.serviceBId },
          ],
        },
        "14",
      ),
    );
    const created = (await createResponse.json()) as { entry: { id: string; status: string } };
    expect(createResponse.status).toBe(201);
    expect(created.entry.status).toBe("ACTIVE");

    const cancelResponse = await waitlistDelete(
      new Request("http://localhost:3000/api/public/waitlist", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-forwarded-for": "127.0.1.15",
        },
        body: JSON.stringify({ managementToken }),
      }),
    );
    expect(cancelResponse.status).toBe(200);
    const row = await db.waitlistEntry.findUnique({
      where: { managementTokenHash: hashToken(managementToken) },
    });
    expect(row?.status).toBe("CANCELLED");
  });
});
