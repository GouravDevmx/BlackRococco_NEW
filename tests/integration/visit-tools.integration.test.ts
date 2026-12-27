import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { dayOfWeekForLocalDate, addLocalDays } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

let staffId = "";
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: staffId, name: "Recepción", email: "t@example.test", role: "OWNER" as const, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission("OWNER", permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { DELETE as itemsDelete } from "../../app/api/admin/appointments/items/route";
import { PATCH as reschedulePatch } from "../../app/api/admin/appointments/reschedule/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";

/**
 * The 1.13 visit tools through the routes and the database: take one service out of a visit
 * (NAIL-702), "Llegó tarde" with the visits it would run into and who can take them (NAIL-703),
 * and staff moves in 5-minute steps (drag-and-drop, NAIL-902).
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-tools";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const ids = { manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`, hand: `${prefix}-hand`, foot: `${prefix}-foot`, art: `${prefix}-art` };
let catalog: TestCatalog;
let day: string;
let phoneSeq = 0;
type Item = { position: number; serviceId: string; technicianId: string; startAt: string };
type Preview = { ok: boolean; problem: { code: string } | null; collisions: { appointmentId: string; itemId: string; customerName: string; reassignTo: { id: string; name: string } | null }[]; endAt: string | null };

function request(body: unknown, method = "POST") {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
const token = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
async function book(items: Item[], name = "Clienta Herramientas") {
  const holdToken = token();
  const held = await holdsPost(request({ token: holdToken, items }));
  if (held.status !== 201) throw new Error(`hold ${held.status} ${await held.text()}`);
  const { quote } = (await held.json()) as { quote: BookingQuote };
  phoneSeq += 1;
  const created = await createBooking({
    name,
    phone: `+5233178${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    holdToken,
    expectedVisit: { items },
    acceptedQuoteVersion: quote.version,
  });
  return db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: { orderBy: { position: "asc" } } } });
}
async function remove(appointmentId: string, itemId: string) {
  const response = await itemsDelete(request({ appointmentId, itemId }, "DELETE"));
  return { status: response.status, body: (await response.json()) as { code?: string; appointment?: { bookedPriceCents?: number } } };
}
async function move(id: string, items: Item[], dryRun?: boolean) {
  const response = await reschedulePatch(request({ id, items, dryRun }, "PATCH"));
  return { status: response.status, body: (await response.json()) as { code?: string; preview?: Preview } };
}
const at = (minutes: number) => atLocal(day, minutes).toISOString();
const A = () => catalog.technicianAId;
const B = () => catalog.technicianBId;
const shift = (items: { position: number; serviceId: string; technicianId: string; startAt: Date }[], minutes: number, technicianId?: (item: { technicianId: string }) => string) =>
  items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: technicianId ? technicianId(item) : item.technicianId, startAt: new Date(item.startAt.getTime() + minutes * 60_000).toISOString() }));

describeDb("visit tools (1.13): remove a service, late arrival, staff moves", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    staffId = catalog.staffId;
    day = addLocalDays(catalog.date, 6);
    const dayOfWeek = dayOfWeekForLocalDate(day);
    await db.workSchedule.createMany({
      data: [A(), B()].map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeek}-tools`, technicianId, dayOfWeek, startMinutes: 540, endMinutes: 1200 })),
      skipDuplicates: true,
    });
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos Herramientas", sortOrder: -20, area: "HANDS" }, { id: ids.pies, name: "Pies Herramientas", sortOrder: -10, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.hand, name: "Gelish manos Herramientas", categoryId: ids.manos, priceCents: 45000, durationMinutes: 120 },
        { id: ids.foot, name: "Gelish pies Herramientas", categoryId: ids.pies, priceCents: 40000, durationMinutes: 90 },
        { id: ids.art, name: "Arte Herramientas", categoryId: ids.manos, priceCents: 10000, durationMinutes: 30, stage: 3 },
      ],
    });
    await db.technicianService.createMany({
      data: [A(), B()].flatMap((technicianId) => [ids.hand, ids.foot, ids.art].map((serviceId) => ({ technicianId, serviceId }))),
    });
  });
  afterAll(async () => {
    await db.appointment.deleteMany({ where: { OR: [{ items: { some: { serviceId: { in: Object.values(ids) } } } }, { serviceId: { in: Object.values(ids) } }] } });
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233178" } } });
    await db.service.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await db.workSchedule.deleteMany({ where: { id: { endsWith: "-tools" } } });
    await resetTestScope(prefix);
  });

  it("takes the feet out of a hands + feet visit: the price, the end and the name follow, and Bea is free at once (NAIL-702)", async () => {
    const visit = await book([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(540) },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(540) },
    ], "Clienta Quitar");
    expect(visit.bookedPriceCents).toBe(85000);
    const feet = visit.items.find((item) => item.serviceId === ids.foot)!;
    const removed = await remove(visit.id, feet.id);
    expect(removed.status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: visit.id }, include: { items: true, statusHistory: true, notifications: true } });
    expect(after.items).toHaveLength(1);
    expect(after).toMatchObject({ bookedPriceCents: 45000, bookedDurationMinutes: 120, technicianId: A(), serviceId: ids.hand, bookedServiceName: "Gelish manos Herramientas" });
    expect(after.endAt.toISOString()).toBe(at(660));
    expect(after.statusHistory.some((entry) => entry.reason?.includes("Gelish pies Herramientas"))).toBe(true);
    expect(after.notifications.some((entry) => entry.type === "BOOKING_RESCHEDULED")).toBe(true);
    // A pending deposit never asks for more than the visit now costs.
    const payment = await db.payment.findFirst({ where: { appointmentId: visit.id } });
    if (payment) expect(payment.amountCents).toBeLessThanOrEqual(45000);
    expect(after.bookedDepositCents).toBeLessThanOrEqual(45000);
    // Bea's 9:00 is open again.
    const held = await holdsPost(request({ token: token(), items: [{ position: 0, serviceId: ids.foot, technicianId: B(), startAt: at(540) }] }));
    expect(held.status).toBe(201);
    await db.bookingHold.deleteMany({ where: { items: { some: { technicianId: B(), startAt: new Date(at(540)), serviceId: ids.foot } } } });
    // The last service can't be taken out: that's cancelling the visit.
    expect(await remove(visit.id, after.items[0].id)).toMatchObject({ status: 409, body: { code: "LAST_ITEM" } });
  });

  it("won't take out the middle of a chain: the client would wait between the others", async () => {
    // Ana: gelish 13:00–15:00, then art 15:00–15:30; Bea's feet 13:00–14:30 alongside.
    const visit = await book([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(780) },
      { position: 1, serviceId: ids.art, technicianId: A(), startAt: at(900) },
      { position: 2, serviceId: ids.foot, technicianId: B(), startAt: at(780) },
    ], "Clienta Cadena");
    const hand = visit.items.find((item) => item.serviceId === ids.hand)!;
    expect(await remove(visit.id, hand.id)).toMatchObject({ status: 409, body: { code: "REMOVE_LEAVES_GAP" } });
    // The art at the end can go: the rest stays continuous. A deposit asked for the whole visit
    // ($950, not paid yet) comes down to the new total.
    await db.appointment.update({ where: { id: visit.id }, data: { bookedDepositCents: 95000, payments: { create: { amountCents: 95000, status: "PENDING" } } } });
    const art = visit.items.find((item) => item.serviceId === ids.art)!;
    expect((await remove(visit.id, art.id)).status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: visit.id }, include: { payments: true } });
    expect(after.endAt.toISOString()).toBe(at(900));
    expect(after.bookedPriceCents).toBe(85000);
    expect(after.bookedDepositCents).toBe(85000);
    expect(after.payments.map((payment) => payment.amountCents)).toEqual([85000]);
  });

  it("'Llegó tarde +30': shows the next visit it would run into and who is free to take it, then moves (NAIL-703)", async () => {
    const late = await db.appointment.findFirstOrThrow({ where: { customer: { name: "Clienta Quitar" } }, include: { items: true } });
    // Ana's next client at 11:00.
    const next = await book([{ position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(660) }], "Clienta Siguiente");
    await db.appointment.update({ where: { id: late.id }, data: { status: "CHECKED_IN" } });
    const preview = await move(late.id, shift(late.items, 30), true);
    expect(preview.status).toBe(200);
    expect(preview.body.preview).toMatchObject({ ok: false, problem: null });
    expect(preview.body.preview!.collisions).toEqual([
      expect.objectContaining({ appointmentId: next.id, customerName: "Clienta Siguiente", reassignTo: { id: B(), name: expect.any(String) } }),
    ]);
    // A dry run saves nothing.
    expect((await db.appointment.findUniqueOrThrow({ where: { id: late.id } })).startAt.toISOString()).toBe(at(540));
    // Bea takes the 11:00 client; now the late one fits.
    expect((await move(next.id, shift(next.items, 0, () => B()))).status).toBe(200);
    const again = await move(late.id, shift(late.items, 30), true);
    expect(again.body.preview).toMatchObject({ ok: true, collisions: [], endAt: at(690) });
    expect((await move(late.id, shift(late.items, 30))).status).toBe(200);
    const moved = await db.appointment.findUniqueOrThrow({ where: { id: late.id } });
    expect(moved.startAt.toISOString()).toBe(at(570));
    expect(moved.status).toBe("CHECKED_IN");
  });

  it("staff can move in 5-minute steps (drag-and-drop); clients still book on the 30-minute grid (NAIL-902)", async () => {
    const visit = await db.appointment.findFirstOrThrow({ where: { customer: { name: "Clienta Siguiente" } }, include: { items: true } });
    // Bea's 11:00 client, 10 minutes earlier (later would run into Bea's 13:00 pedicure).
    expect((await move(visit.id, shift(visit.items, 10))).body.code).toBe("SLOT_TAKEN");
    expect((await move(visit.id, shift(visit.items, -10))).status).toBe(200);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: visit.id } })).startAt.toISOString()).toBe(at(650));
    // Off the 5-minute grid: refused even for staff.
    expect((await move(visit.id, shift(visit.items, 3))).status).toBe(400);
    // A client can't take 17:10.
    const held = await holdsPost(request({ token: token(), items: [{ position: 0, serviceId: ids.art, technicianId: A(), startAt: at(1030) }] }));
    expect(held.status).toBe(400);
  });
});
