import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as appointmentsPost } from "../../app/api/public/appointments/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import { loadHeldPlan, type BookingQuote } from "../../lib/booking/quote";
import { db } from "../../lib/db";
import { hashToken } from "../../lib/security";
import { dayOfWeekForLocalDate } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog, setDepositRule } from "./helpers";

/**
 * The client sees the exact total as soon as a time is held, and the booking is
 * refused if that total changed before she confirmed.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-total";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
const svc = { dep450: `${prefix}-dep450`, cents: `${prefix}-cents`, free: `${prefix}-free`, x1: `${prefix}-x1`, x2: `${prefix}-x2`, x3: `${prefix}-x3` };
const extraTechnicians = [1, 2, 3].map((n) => `${prefix}-tech-x${n}`);
let technicians: string[] = [];
const cursor: Record<string, number> = {};
let phoneSeq = 0;
type Visit = { items: { position: number; serviceId: string; technicianId: string; startAt: string }[] };

function phone() {
  phoneSeq += 1;
  return `+5233167${String(phoneSeq).padStart(5, "0")}`;
}
function post(body: unknown) {
  return new Request(`${ORIGIN}/api/test`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
/** Back-to-back half-hour services with the next free specialist. */
async function hold(serviceIds: string[]) {
  const technicianId = technicians.find((id) => (cursor[id] ?? 540) + serviceIds.length * 30 <= 1200)!;
  const start = cursor[technicianId] ?? 540;
  cursor[technicianId] = start + serviceIds.length * 30;
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const items = serviceIds.map((serviceId, position) => ({ position, serviceId, technicianId, startAt: atLocal(catalog.date, start + position * 30).toISOString() }));
  const response = await holdsPost(post({ token, items }));
  if (response.status !== 201) throw new Error(`hold failed ${response.status} ${await response.text()}`);
  const { quote } = (await response.json()) as { quote: BookingQuote };
  return { token, visit: { items } as Visit, quote };
}
function book(held: { token: string; visit: Visit }, version: string, extra: { phone?: string; idempotencyKey?: string; managementToken?: string } = {}) {
  return createBooking({
    name: "Cliente Total",
    phone: extra.phone ?? phone(),
    idempotencyKey: extra.idempotencyKey ?? randomUUID(),
    managementToken: extra.managementToken ?? `${randomUUID()}${randomUUID()}`,
    holdToken: held.token,
    expectedVisit: held.visit,
    acceptedQuoteVersion: version,
  });
}
async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code: string; status: number };
  }
  throw new Error("expected a rejection");
}

describeDb("booking total", () => {
  beforeAll(async () => {
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: ORIGIN });
    catalog = await createTestCatalog(prefix);
    // One salon-wide deposit: $150 per visit.
    await setDepositRule(15000);
    const categoryId = `${prefix}-cat-sub`;
    await db.service.createMany({
      data: [
        { id: svc.dep450, name: "Manicure con anticipo", categoryId, priceCents: 45000, durationMinutes: 30, depositCents: 15000 },
        { id: svc.cents, name: "Servicio con centavos", categoryId, priceCents: 45050, durationMinutes: 30, depositCents: 0 },
        { id: svc.free, name: "Valoración sin costo", categoryId, priceCents: 0, durationMinutes: 30, depositCents: 0 },
        ...[svc.x1, svc.x2, svc.x3].map((id, index) => ({ id, name: `Extra ${index + 1}`, categoryId, priceCents: 1000, durationMinutes: 30, depositCents: 0 })),
      ],
    });
    await db.technician.createMany({ data: extraTechnicians.map((id, index) => ({ id, name: `Especialista ${index + 1}` })) });
    const dayOfWeek = dayOfWeekForLocalDate(catalog.date);
    await db.workSchedule.createMany({
      data: extraTechnicians.map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeek}`, technicianId, dayOfWeek, startMinutes: 540, endMinutes: 1200 })),
    });
    technicians = [catalog.technicianAId, catalog.technicianBId, ...extraTechnicians];
    await db.technicianService.createMany({ data: technicians.flatMap((technicianId) => Object.values(svc).map((serviceId) => ({ technicianId, serviceId }))) });
  });
  afterAll(async () => {
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233167" } } });
  });

  it("the hold answers with the exact total: $450 with a $150 deposit leaves $300 for the salon", async () => {
    const held = await hold([svc.dep450]);
    expect(held.quote).toMatchObject({ currency: "MXN", totalCents: 45000, depositCents: 15000, balanceCents: 45000, paymentHoldMinutes: 5 }); // 1.17: the whole total is paid at the salon
    expect(held.quote.items).toEqual(held.visit.items.map((item) => ({ ...item, bundleId: null, extraIds: [] })));
    const created = await book(held, held.quote.version);
    expect(created.appointment).toMatchObject({ status: "PENDING", totalPriceCents: 45000, totalDepositCents: 15000, depositDue: true });
  });

  it("cents are kept exactly, and a free service is confirmed at once with no payment", async () => {
    expect((await hold([svc.cents])).quote.totalCents).toBe(45050);
    const free = await hold([svc.free]);
    expect(free.quote).toMatchObject({ totalCents: 0, depositCents: 0, balanceCents: 0 });
    const created = await book(free, free.quote.version);
    expect(created.appointment.status).toBe("CONFIRMED");
    expect(await db.payment.count({ where: { appointment: { reference: created.appointment.reference } } })).toBe(0);
  });

  it("one to six different services can be held; none, seven or a repeated service are refused", async () => {
    expect((await hold([svc.dep450, svc.cents, svc.free, svc.x1, svc.x2, svc.x3])).quote.totalCents).toBe(93050);
    const startAt = (minutes: number) => atLocal(catalog.date, minutes).toISOString();
    const repeated = await holdsPost(post({ token: "r".repeat(64), items: [0, 1].map((position) => ({ position, serviceId: svc.free, technicianId: catalog.technicianBId, startAt: startAt(1140 + position * 30) })) }));
    expect(repeated.status).toBe(400);
    expect((await holdsPost(post({ token: "e".repeat(64), items: [] }))).status).toBe(400);
    const seven = await holdsPost(post({ token: "s".repeat(64), items: Array.from({ length: 7 }, (_, position) => ({ position, serviceId: svc.free, technicianId: catalog.technicianAId, startAt: startAt(540 + position * 30) })) }));
    expect(seven.status).toBe(400);
  });

  it("a hold is usable until its expiry instant and not at it", async () => {
    const held = await hold([svc.dep450]);
    const expiresAt = new Date(held.quote.holdExpiresAt).getTime();
    await db.$transaction((tx) => loadHeldPlan(tx, hashToken(held.token), new Date(expiresAt - 1), false));
    const error = await rejection(db.$transaction((tx) => loadHeldPlan(tx, hashToken(held.token), new Date(expiresAt), false)));
    expect(error.code).toBe("HOLD_EXPIRED");
  });

  it("a price or deposit change after the hold refuses the old total, books nothing, and a fresh hold shows the new one", async () => {
    const held = await hold([svc.cents]);
    await db.service.update({ where: { id: svc.cents }, data: { priceCents: 46000 } });
    try {
      const guest = phone();
      expect((await rejection(book(held, held.quote.version, { phone: guest }))).code).toBe("QUOTE_CHANGED");
      expect(await db.appointment.count({ where: { customer: { phoneE164: guest } } })).toBe(0);
      const again = await holdsPost(post({ token: held.token, items: held.visit.items }));
      const { quote } = (await again.json()) as { quote: BookingQuote };
      expect(quote.totalCents).toBe(46000);
      expect((await book(held, quote.version, { phone: guest })).created).toBe(true);
    } finally {
      await db.service.update({ where: { id: svc.cents }, data: { priceCents: 45050 } });
    }
    const deposit = await hold([svc.dep450]);
    await setDepositRule(20000);
    try {
      expect((await rejection(book(deposit, deposit.quote.version))).code).toBe("QUOTE_CHANGED");
    } finally {
      await setDepositRule(15000);
    }
  });

  it("a total from another hold, or a made-up one, is refused", async () => {
    const [a, b] = [await hold([svc.dep450]), await hold([svc.dep450])];
    expect((await rejection(book(a, b.quote.version))).code).toBe("QUOTE_CHANGED");
    expect((await rejection(book(a, "x".repeat(43)))).code).toBe("QUOTE_CHANGED");
  });

  it("the same tap repeated returns the same booking, even after the hold is used; a double submit makes one visit and one deposit", async () => {
    const held = await hold([svc.dep450]);
    const keys = { idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}` };
    const first = await book(held, held.quote.version, keys);
    const replay = await book(held, "stale-version-stale-version", keys);
    expect(replay.created).toBe(false);
    expect(replay.appointment.reference).toBe(first.appointment.reference);

    const racing = await hold([svc.dep450]);
    const raceKeys = { phone: phone(), idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}` };
    await Promise.allSettled([1, 2, 3].map(() => book(racing, racing.quote.version, raceKeys)));
    const stored = await db.appointment.findMany({ where: { idempotencyKey: raceKeys.idempotencyKey }, include: { payments: true } });
    expect(stored).toHaveLength(1);
    expect(stored[0].payments).toHaveLength(1);
  });

  it("the booking is refused when the held visit is not the one on screen, and nothing is saved", async () => {
    const held = await hold([svc.dep450]);
    const later = { items: held.visit.items.map((item) => ({ ...item, startAt: new Date(new Date(item.startAt).getTime() + 30 * 60_000).toISOString() })) };
    const guest = phone();
    for (const wrong of [later, { items: held.visit.items.map((item) => ({ ...item, serviceId: svc.free })) }]) {
      const error = await rejection(createBooking({
        name: "Cliente Total", phone: guest, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`,
        holdToken: held.token, expectedVisit: wrong, acceptedQuoteVersion: held.quote.version,
      }));
      expect(error.code).toBe("HOLD_MISMATCH");
    }
    expect(await db.appointment.count({ where: { customer: { phoneE164: guest } } })).toBe(0);
  });

  it("the public route needs the total and the visit, answers QUOTE_CHANGED for an old total, and saves exactly the chosen time", async () => {
    const held = await hold([svc.dep450]);
    const body = { name: "Ruta Pública", phone: "3316799902", holdToken: held.token, policyAccepted: true, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}` };
    expect((await appointmentsPost(post({ ...body, expectedVisit: held.visit }))).status).toBe(400);
    expect((await appointmentsPost(post({ ...body, acceptedQuoteVersion: held.quote.version }))).status).toBe(400);
    const stale = await appointmentsPost(post({ ...body, expectedVisit: held.visit, acceptedQuoteVersion: "y".repeat(43) }));
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { code: string }).code).toBe("QUOTE_CHANGED");
    const created = await appointmentsPost(post({ ...body, idempotencyKey: randomUUID(), expectedVisit: held.visit, acceptedQuoteVersion: held.quote.version }));
    expect(created.status).toBe(201);
    const { appointment, managePath } = (await created.json()) as { appointment: { reference: string }; managePath: string };
    expect(managePath).toMatch(/^\/appointment\/manage#m%3A/);
    const saved = await db.appointment.findUniqueOrThrow({ where: { reference: appointment.reference }, include: { items: { orderBy: { position: "asc" } } } });
    expect(saved.items.map((item) => [item.position, item.serviceId, item.technicianId, item.startAt.toISOString()]))
      .toEqual(held.visit.items.map((item) => [item.position, item.serviceId, item.technicianId, item.startAt]));
  });
});
