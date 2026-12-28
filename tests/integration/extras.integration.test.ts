import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { dayOfWeekForLocalDate, addLocalDays } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, setDepositRule, type TestCatalog } from "./helpers";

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

import { GET as extrasGet, POST as extrasPost, PATCH as extrasPatch, DELETE as extrasDelete } from "../../app/api/admin/extras/route";
import { PATCH as reschedulePatch } from "../../app/api/admin/appointments/reschedule/route";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import { bookingExtras } from "../../lib/booking/extras";
import type { BookingQuote } from "../../lib/booking/quote";
import { publicCatalog } from "../../lib/public-catalog";

/**
 * 1.15 Extras (Uber Eats style add-ons): configured in the admin with a price and minutes, ticked
 * on the booking page before the time, they lengthen the service's block, add to the total and the
 * deposit, are kept as sold on the visit, and can be taken off by staff.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-extras";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const ids = { manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`, gel: `${prefix}-gel`, foot: `${prefix}-foot` };
let catalog: TestCatalog;
let day: string;
let phoneSeq = 0;
const extra = { retiro: "", diseno: "", bebida: "", masaje: "" };
type Item = { position: number; serviceId: string; technicianId: string; startAt: string; extraIds?: string[] };
type Plan = { startAt: string; endAt: string; visitDurationMinutes: number; totalPriceCents: number; items: { serviceId: string; technicianId: string; startAt: string; endAt: string; priceCents: number; extraIds: string[] }[] };

function request(body: unknown, method = "POST") {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
const token = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
const at = (minutes: number) => atLocal(day, minutes).toISOString();
const A = () => catalog.technicianAId;
const B = () => catalog.technicianBId;
async function hold(items: Item[]) {
  const holdToken = token();
  const response = await holdsPost(request({ token: holdToken, items }));
  return { holdToken, status: response.status, body: (await response.json()) as { quote?: BookingQuote; code?: string } };
}
async function book(items: Item[], name = "Clienta Extras") {
  const held = await hold(items);
  if (held.status !== 201 || !held.body.quote) throw new Error(`hold ${held.status} ${JSON.stringify(held.body)}`);
  phoneSeq += 1;
  const created = await createBooking({
    name,
    phone: `+5233179${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    holdToken: held.holdToken,
    expectedVisit: { items },
    acceptedQuoteVersion: held.body.quote.version,
  });
  return {
    quote: held.body.quote,
    appointment: await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: { orderBy: { position: "asc" } }, payments: true, statusHistory: true } }),
  };
}
async function createExtra(body: Record<string, unknown>) {
  const response = await extrasPost(request(body));
  const data = (await response.json()) as { extra?: { id: string }; code?: string; error?: string };
  return { status: response.status, data };
}

describeDb("extras (1.15): ticked before the time, priced, timed and kept as sold", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    staffId = catalog.staffId;
    await setDepositRule(0);
    day = addLocalDays(catalog.date, 8);
    const dayOfWeek = dayOfWeekForLocalDate(day);
    await db.workSchedule.createMany({
      data: [A(), B()].map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeek}-extras`, technicianId, dayOfWeek, startMinutes: 540, endMinutes: 1200 })),
      skipDuplicates: true,
    });
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos Extras", sortOrder: -40, area: "HANDS" }, { id: ids.pies, name: "Pies Extras", sortOrder: -30, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.gel, name: "Gelish liso Extras", categoryId: ids.manos, priceCents: 35000, durationMinutes: 60 },
        { id: ids.foot, name: "Pedicura Extras", categoryId: ids.pies, priceCents: 55000, durationMinutes: 75 },
      ],
    });
    await db.technicianService.createMany({ data: [A(), B()].flatMap((technicianId) => [ids.gel, ids.foot].map((serviceId) => ({ technicianId, serviceId }))) });
  });
  afterAll(async () => {
    await db.appointment.deleteMany({ where: { OR: [{ items: { some: { serviceId: { in: Object.values(ids) } } } }, { serviceId: { in: Object.values(ids) } }] } });
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233179" } } });
    await db.serviceExtra.deleteMany({ where: { name: { endsWith: "(prueba extras)" } } });
    await db.service.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await db.workSchedule.deleteMany({ where: { id: { endsWith: "-extras" } } });
    await resetTestScope(prefix);
  });

  it("the admin creates extras with a price and minutes, with some services or for the whole visit", async () => {
    const retiro = await createExtra({ name: "Retiro de gel (prueba extras)", priceCents: 15000, durationMinutes: 30, serviceIds: [ids.gel] });
    const diseno = await createExtra({ name: "Diseño (prueba extras)", priceCents: 10000, durationMinutes: 15, serviceIds: [ids.gel] });
    const bebida = await createExtra({ name: "Bebida (prueba extras)", priceCents: 0, durationMinutes: 0, wholeVisit: true });
    const masaje = await createExtra({ name: "Masaje (prueba extras)", priceCents: 12000, durationMinutes: 15, wholeVisit: true });
    expect([retiro.status, diseno.status, bebida.status, masaje.status]).toEqual([201, 201, 201, 201]);
    Object.assign(extra, { retiro: retiro.data.extra!.id, diseno: diseno.data.extra!.id, bebida: bebida.data.extra!.id, masaje: masaje.data.extra!.id });
    // A visible extra must be offered somewhere.
    const nowhere = await createExtra({ name: "Sin servicio (prueba extras)", priceCents: 100, durationMinutes: 5, serviceIds: [] });
    expect(nowhere.status).toBe(400);
    const list = (await (await extrasGet(request(undefined, "GET"))).json()) as { extras: { id: string; serviceIds: string[] }[] };
    expect(list.extras.find((item) => item.id === extra.retiro)?.serviceIds).toEqual([ids.gel]);
  });

  it("extras show only on the booking page, never in the home page's catalog", async () => {
    const shown = await bookingExtras(db);
    expect(shown.map((item) => item.id)).toEqual(expect.arrayContaining([extra.retiro, extra.diseno, extra.bebida, extra.masaje]));
    const home = await publicCatalog();
    expect(JSON.stringify(home)).not.toContain("prueba extras");
  });

  it("availability adds the extra's minutes to its service and its price to the total", async () => {
    const response = await availabilityPost(request({ services: [{ serviceId: ids.gel, technicianId: A(), extraIds: [extra.retiro, extra.diseno] }], date: day }));
    expect(response.status).toBe(200);
    const { plans } = (await response.json()) as { plans: Plan[] };
    const first = plans.find((plan) => plan.startAt === at(540))!;
    expect(first.visitDurationMinutes).toBe(60 + 30 + 15);
    expect(first.totalPriceCents).toBe(35000 + 15000 + 10000);
    expect(first.items[0].extraIds.sort()).toEqual([extra.retiro, extra.diseno].sort());
    expect(new Date(first.endAt).getTime() - new Date(first.startAt).getTime()).toBe(105 * 60_000);
  });

  it("refuses an extra not offered with that service, or a whole-visit extra twice", async () => {
    const wrong = await hold([{ position: 0, serviceId: ids.foot, technicianId: B(), startAt: at(600), extraIds: [extra.retiro] }]);
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe("EXTRA_NOT_OFFERED");
    const twice = await hold([
      { position: 0, serviceId: ids.gel, technicianId: A(), startAt: at(600), extraIds: [extra.masaje] },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(600), extraIds: [extra.masaje] },
    ]);
    expect(twice.status).toBe(400);
  });

  it("the booking keeps each extra as sold: its name, price and minutes, and the visit's name says so", async () => {
    await setDepositRule(15000);
    const { appointment, quote } = await book([
      { position: 0, serviceId: ids.gel, technicianId: A(), startAt: at(720), extraIds: [extra.retiro, extra.bebida] },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(720) },
    ]);
    await setDepositRule(0);
    expect(quote.totalCents).toBe(35000 + 15000 + 55000);
    expect(appointment.bookedPriceCents).toBe(105000);
    const [hands, feet] = appointment.items;
    expect(hands.bookedPriceCents).toBe(35000);
    expect(hands.extrasPriceCents).toBe(15000);
    expect(hands.extrasMinutes).toBe(30);
    expect(hands.bookedDurationMinutes).toBe(90);
    expect(hands.endAt.getTime() - hands.startAt.getTime()).toBe(90 * 60_000);
    expect((hands.extras as { name: string }[]).map((item) => item.name)).toEqual(["Retiro de gel (prueba extras)", "Bebida (prueba extras)"]);
    expect(feet.extrasPriceCents).toBe(0);
    expect(appointment.bookedServiceName).toContain("con Retiro de gel (prueba extras)");
    // The visit lasts as long as its longest part: 90 min of hands next to 75 of feet.
    expect(appointment.bookedDurationMinutes).toBe(90);

    // A later price change in the menu never changes what was sold.
    await extrasPatch(request({ id: extra.retiro, priceCents: 99900 }, "PATCH"));
    const moved = await reschedulePatch(request({ id: appointment.id, items: appointment.items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: item.technicianId, startAt: new Date(item.startAt.getTime() + 30 * 60_000).toISOString() })) }, "PATCH"));
    expect(moved.status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { items: { orderBy: { position: "asc" } } } });
    expect(after.bookedPriceCents).toBe(105000);
    expect(after.items[0].extrasPriceCents).toBe(15000);
    expect(after.items[0].endAt.getTime() - after.items[0].startAt.getTime()).toBe(90 * 60_000);
    await extrasPatch(request({ id: extra.retiro, priceCents: 15000 }, "PATCH"));
  });

  it("'Quitar extra': the service gets shorter, the price follows and the history says what changed", async () => {
    const { appointment } = await book([{ position: 0, serviceId: ids.gel, technicianId: A(), startAt: at(900), extraIds: [extra.retiro, extra.diseno] }], "Clienta Quitar Extra");
    expect(appointment.bookedPriceCents).toBe(60000);
    const item = appointment.items[0];
    const response = await reschedulePatch(request({ id: appointment.id, items: [{ position: 0, serviceId: ids.gel, technicianId: A(), startAt: item.startAt.toISOString(), extraIds: [extra.retiro] }] }, "PATCH"));
    expect(response.status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { items: true, statusHistory: { orderBy: { createdAt: "desc" } } } });
    expect(after.bookedPriceCents).toBe(50000);
    expect(after.items[0].extrasMinutes).toBe(30);
    expect(after.endAt.getTime() - after.startAt.getTime()).toBe(90 * 60_000);
    expect(after.bookedServiceName).not.toContain("Diseño");
    expect(after.statusHistory[0].reason).toContain("se quitó Diseño (prueba extras)");
  });

  it("'Llegó tarde': when only the extras make it run into the next visit, taking them off is offered", async () => {
    // Next visit for Ana at 11:00; this one 9:00–10:45 with extras (60 + 45 min).
    await book([{ position: 0, serviceId: ids.gel, technicianId: A(), startAt: at(660) }], "Clienta Siguiente");
    const { appointment } = await book([{ position: 0, serviceId: ids.gel, technicianId: A(), startAt: at(540), extraIds: [extra.retiro, extra.diseno] }], "Clienta Tarde");
    const late = appointment.items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: item.technicianId, startAt: new Date(item.startAt.getTime() + 30 * 60_000).toISOString() }));
    const response = await reschedulePatch(request({ id: appointment.id, items: late, dryRun: true }, "PATCH"));
    const { preview } = (await response.json()) as { preview: { ok: boolean; collisions: unknown[]; trims: { itemId: string; dropExtraIds?: string[]; durationMinutes: number; priceCents: number }[] } };
    expect(preview.ok).toBe(false);
    expect(preview.collisions.length).toBe(1);
    const drop = preview.trims.find((option) => option.dropExtraIds?.length);
    expect(drop).toMatchObject({ durationMinutes: 60, priceCents: 35000 });
    expect(drop!.dropExtraIds!.sort()).toEqual([extra.retiro, extra.diseno].sort());
  });

  it("a deleted extra leaves booked visits as they were", async () => {
    const { appointment } = await book([{ position: 0, serviceId: ids.gel, technicianId: B(), startAt: at(1020), extraIds: [extra.diseno] }], "Clienta Borrado");
    const removed = await extrasDelete(request({ id: extra.diseno }, "DELETE"));
    expect(removed.status).toBe(200);
    const after = await db.appointmentItem.findFirstOrThrow({ where: { appointmentId: appointment.id } });
    expect(after.extrasPriceCents).toBe(10000);
    expect((after.extras as { name: string }[])[0].name).toBe("Diseño (prueba extras)");
  });
});
