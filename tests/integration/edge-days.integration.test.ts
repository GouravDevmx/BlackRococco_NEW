import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as appointmentsPost } from "../../app/api/public/appointments/route";
import { getAvailability } from "../../lib/booking/availability-service";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import type { BookingQuote } from "../../lib/booking/quote";
import { addLocalDays } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/**
 * Days that are not ordinary: one of the two specialists is away, the whole team is off
 * for a holiday, and a client with a very long name. Through the routes the site uses.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-edge";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const ids = { manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`, gelish: `${prefix}-gelish`, pedicura: `${prefix}-pedicura` };
let catalog: TestCatalog;

function request(body: unknown) {
  return new Request(`${ORIGIN}/api/test`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
const weekLater = () => addLocalDays(catalog.date, 7);
async function away(technicianId: string, date: string) {
  return db.timeOff.create({ data: { technicianId, startAt: atLocal(date, 0), endAt: atLocal(addLocalDays(date, 1), 0), reason: "IT" } });
}

describeDb("edge days: a missing specialist, a salon holiday, a long name", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos Edge", sortOrder: -20, area: "HANDS" }, { id: ids.pies, name: "Pies Edge", sortOrder: -10, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.gelish, name: "Gelish Edge", categoryId: ids.manos, priceCents: 45000, durationMinutes: 60 },
        { id: ids.pedicura, name: "Pedicura Edge", categoryId: ids.pies, priceCents: 50000, durationMinutes: 60 },
      ],
    });
    await db.technicianService.createMany({
      data: [catalog.technicianAId, catalog.technicianBId].flatMap((technicianId) => [ids.gelish, ids.pedicura].map((serviceId) => ({ technicianId, serviceId }))),
    });
  });
  afterAll(async () => {
    await db.timeOff.deleteMany({ where: { technicianId: { in: [catalog.technicianAId, catalog.technicianBId] } } });
    await db.appointment.deleteMany({ where: { items: { some: { serviceId: { in: [ids.gelish, ids.pedicura, catalog.serviceBId] } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233178" } } });
    await db.service.deleteMany({ where: { id: { in: [ids.gelish, ids.pedicura] } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await resetTestScope(prefix);
  });

  it("manos + pies with one of the two specialists away: one after the other with the one who is in, never both at once (1.12, NAIL-103)", async () => {
    const off = await away(catalog.technicianBId, catalog.date);
    try {
      const together = await getAvailability({ date: catalog.date, services: [{ serviceId: ids.gelish }, { serviceId: ids.pedicura }], suggestNextDates: true });
      expect(together.plans.length).toBeGreaterThan(0);
      for (const plan of together.plans) {
        expect(plan.mode).toBe("sequential");
        expect(plan.items.every((item) => item.technicianId === catalog.technicianAId)).toBe(true);
        const [first, second] = [...plan.items].sort((left, right) => left.startAt.localeCompare(right.startAt));
        expect(second.startAt).toBe(first.endAt); // no wait in between
        expect(plan.visitDurationMinutes).toBe(120);
      }

      const alone = await getAvailability({ date: catalog.date, services: [{ serviceId: ids.gelish }] });
      expect(alone.plans.length).toBeGreaterThan(0);
      expect(alone.plans.every((plan) => plan.items.every((item) => item.technicianId === catalog.technicianAId))).toBe(true);
    } finally {
      await db.timeOff.delete({ where: { id: off.id } });
    }
    // Both in: together again, saving an hour.
    const response = await availabilityPost(request({ services: [{ serviceId: ids.gelish }, { serviceId: ids.pedicura }], date: catalog.date }));
    const body = (await response.json()) as { plans: { mode: string; savedMinutes: number; items: { technicianId: string; startAt: string }[] }[]; utilization: number };
    const [first] = body.plans;
    expect(first.mode).toBe("together");
    expect(first.savedMinutes).toBe(60);
    expect(first.items[0].startAt).toBe(first.items[1].startAt);
    expect(new Set(first.items.map((item) => item.technicianId)).size).toBe(2);
    expect(body.utilization).toBeGreaterThanOrEqual(0);
  });

  it("a salon holiday (the whole team away) shows no times and points to the next open day; part of a day off keeps the rest", async () => {
    const offs = await Promise.all([away(catalog.technicianAId, catalog.date), away(catalog.technicianBId, catalog.date)]);
    try {
      const response = await availabilityPost(request({ services: [{ serviceId: catalog.serviceBId }], date: catalog.date }));
      expect(response.status).toBe(200);
      const body = (await response.json()) as { plans: unknown[]; nextDates: string[] };
      expect(body.plans).toEqual([]);
      expect(body.nextDates[0]).toBe(weekLater());
    } finally {
      await db.timeOff.deleteMany({ where: { id: { in: offs.map((off) => off.id) } } });
    }
    // A morning off (9:00–13:00) for both: the afternoon still books, the morning does not.
    const mornings = await Promise.all([catalog.technicianAId, catalog.technicianBId].map((technicianId) =>
      db.timeOff.create({ data: { technicianId, startAt: atLocal(catalog.date, 540), endAt: atLocal(catalog.date, 780), reason: "IT" } })));
    try {
      const day = await getAvailability({ date: catalog.date, services: [{ serviceId: catalog.serviceBId }] });
      expect(day.plans.length).toBeGreaterThan(0);
      expect(day.plans.every((plan) => new Date(plan.startAt) >= atLocal(catalog.date, 780))).toBe(true);
    } finally {
      await db.timeOff.deleteMany({ where: { id: { in: mornings.map((off) => off.id) } } });
    }
  });

  it("a very long name: up to 100 characters books and is kept whole; longer is refused with a Spanish answer", async () => {
    const plan = (await getAvailability({ date: catalog.date, services: [{ serviceId: catalog.serviceBId }] })).plans.at(-1)!;
    const items = plan.items.map(({ position, serviceId, technicianId, startAt, bundleId }) => ({ position, serviceId, technicianId, startAt, bundleId }));
    const long = "María Fernanda de los Ángeles Guadalupe Hernández Villaseñor y Martínez del Río Castañeda Ortiz";
    expect(long.length).toBeLessThanOrEqual(100);
    const base = () => ({ phone: "33 1780 0001", policyAccepted: true, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, expectedVisit: { items } });

    const tooLong = await appointmentsPost(request({ ...base(), name: `${long} Sánchez de la Barquera`, holdToken: "x".repeat(64), acceptedQuoteVersion: "x".repeat(20) }));
    expect(tooLong.status).toBe(400);
    const refused = (await tooLong.json()) as { error: string };
    expect(refused.error).toBe("Revisa los datos de la cita.");

    const holdToken = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    const held = await holdsPost(request({ token: holdToken, items }));
    expect(held.status).toBe(201);
    const { quote } = (await held.json()) as { quote: BookingQuote };
    const booked = await appointmentsPost(request({ ...base(), name: `  ${long}  `, holdToken, acceptedQuoteVersion: quote.version }));
    expect(booked.status).toBe(201);
    const { appointment } = (await booked.json()) as { appointment: { reference: string } };
    const saved = await db.appointment.findUniqueOrThrow({ where: { reference: appointment.reference }, include: { customer: true } });
    expect(saved.customer.name).toBe(long);
  });
});
