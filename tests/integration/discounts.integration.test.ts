import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";

/**
 * 1.26 (GS, 31 Dec): discounts end to end: attached to a client (next visit, birthday,
 * anniversary), public offers with rules, one per visit, used once, given back when a visit is cancelled.
 */
const staff = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN" }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-discounts-desk", name: "Rebeca", email: "x@example.test", role: staff.role, technicianId: null, mustChangePassword: false });
  return { ...actual, requireStaff: vi.fn(async () => user()), requirePermission: vi.fn(async (permission: Permission) => { if (!hasPermission(staff.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN"); return user(); }) };
});

import { PATCH as visitDiscountPatch } from "../../app/api/admin/appointments/discount/route";
import { DELETE as discountDelete, GET as discountGet, POST as discountPost, PUT as discountPreview } from "../../app/api/admin/discounts/route";
import { POST as appointmentsPost } from "../../app/api/public/appointments/route";
import { POST as quotePost } from "../../app/api/public/discounts/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { cancelAppointmentByStaff, changeAppointmentStatus, removeAppointmentItem, rescheduleAppointment } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";
import { cleanupExpiredReservations } from "../../lib/booking/slot-policy";
import { appointmentInclude, publicAppointmentDto, adminAppointmentDto } from "../../lib/dto";
import { NO_OFFER_DISCOUNT, type Offer } from "../../lib/offers";
import { forgetSalonSettings, getSalonSettings } from "../../lib/settings";
import { addLocalDays, dayOfWeekForLocalDate } from "../../lib/timezone";
import { withSerializableRetry } from "../../lib/transaction";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, setDepositRule, type TestCatalog } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-discounts";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
let seq = 0;
let minute = 540;
let tech = 0;

const request = (path: string, method: string, body?: unknown) => new Request(`${ORIGIN}${path}`, { method, headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
async function call<T = Record<string, unknown>>(response: Promise<Response>) { const result = await response; return { status: result.status, body: (await result.json()) as T & { code?: string; error?: string } }; }
const nextPhone = () => `+5233188${String(++seq).padStart(5, "0")}`;
/** The next free half hour of the test day (two specialists). */
function slot(serviceId = catalog.depositServiceId, minutes = 30, date = catalog.date) {
  if (minute + minutes > 1200) { minute = 540; tech += 1; }
  const item = { position: 0, serviceId, technicianId: tech ? catalog.technicianBId : catalog.technicianAId, startAt: atLocal(date, minute).toISOString() };
  minute += minutes;
  return item;
}
async function hold(items: ReturnType<typeof slot>[]) {
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const held = await call<{ quote: BookingQuote }>(holdsPost(request("/api/public/holds", "POST", { token, items })));
  if (held.status !== 201) throw new Error(`hold ${held.status} ${JSON.stringify(held.body)}`);
  return { token, items, quote: held.body.quote };
}
type Held = Awaited<ReturnType<typeof hold>>;
const ask = (held: Held, phone = "", offerId?: string) => call<{ quote: BookingQuote; refusal: string | null }>(quotePost(request("/api/public/discounts", "POST", { holdToken: held.token, phone, offerId })));
const book = (held: Held, phone: string, quote: BookingQuote, discount: "auto" | "none" = "auto", offerId?: string) => call<{ appointment: { reference: string; totalPriceCents: number; discount: { cents: number; label: string } | null } }>(appointmentsPost(request("/api/public/appointments", "POST", {
  name: "Clienta Descuento", phone, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, holdToken: held.token, policyAccepted: true, acceptedQuoteVersion: quote.version, expectedVisit: { items: held.items }, discount, offerId,
})));
/** The whole path a client follows: hold, see the total with her discount, book that total. */
async function bookWithDiscount(phone: string, item = slot(), offerId?: string) {
  const held = await hold([item]);
  const seen = await ask(held, phone, offerId);
  const booked = await book(held, phone, seen.body.quote, "auto", offerId);
  if (booked.status !== 201) throw new Error(`${booked.status} ${JSON.stringify(booked.body)}`);
  return { seen: seen.body, visit: await db.appointment.findUniqueOrThrow({ where: { reference: booked.body.appointment.reference }, include: { ...appointmentInclude } }) };
}
const makeClient = (extra: Record<string, unknown> = {}) => { const phone = nextPhone(); return db.customer.create({ data: { name: "Clienta Descuento", phone, phoneE164: phone, email: `${prefix}-${seq}@example.test`, ...extra } }); };
const give = (customerId: string, change: Record<string, unknown> = {}) => call<{ discounts: { id: string; state: string; value: string }[] }>(discountPost(request("/api/admin/discounts", "POST", { customerId, kind: "NEXT_VISIT", mode: "PERCENT", percent: 10, ...change })));
const mine = (customerId: string) => call<{ discounts: { id: string; state: string }[] }>(discountGet(request(`/api/admin/discounts?customerId=${customerId}`, "GET")));
const offer = (change: Omit<Partial<Offer>, "discount"> & { discount?: Partial<Offer["discount"]> } = {}): Offer => ({ id: "offertest1", kind: "other", active: true, value: { es: "", en: "" }, title: { es: "Oferta de prueba", en: "Test offer" }, detail: { es: "", en: "" }, from: "", until: "", target: "booking", ...change, discount: { ...NO_OFFER_DISCOUNT, mode: "PERCENT", percent: 20, ...change.discount } });
async function setOffers(offers: Offer[]) { await db.salonSettings.update({ where: { id: "primary" }, data: { homeContent: { offers } } }); forgetSalonSettings(); }
const actor = () => ({ id: catalog.staffId, role: "OWNER" as const, name: "Rebeca" });

describeDb("discounts", () => {
  beforeAll(async () => {
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233188" }, appointments: { none: {} } } });
    catalog = await createTestCatalog(prefix);
    await db.rateLimitBucket.deleteMany();
    await setOffers([]);
  }, 60_000);
  beforeEach(async () => { staff.role = "OWNER"; await db.rateLimitBucket.deleteMany(); await setDepositRule(0); await setOffers([]); });
  afterAll(async () => { await setOffers([]); await setDepositRule(0); await db.appointment.deleteMany({ where: { serviceId: { startsWith: prefix } } }); await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233188" } } }); await resetTestScope(prefix); });

  it("next visit: comes off by itself once, shows as used, and the visit after pays in full", async () => {
    const client = await makeClient();
    expect((await give(client.id, { percent: 15 })).status).toBe(201);
    const first = await bookWithDiscount(client.phoneE164!);
    expect(first.seen.quote).toMatchObject({ totalCents: 25500, discount: { cents: 4500, label: "Tu descuento (15 %)" } });
    expect(first.visit).toMatchObject({ bookedPriceCents: 25500, discountCents: 4500, discountSource: "CUSTOMER", discountLabel: "Descuento de regalo (15 %)" });
    expect((await mine(client.id)).body.discounts[0].state).toBe("BOOKED");
    const second = await bookWithDiscount(client.phoneE164!);
    expect(second.visit).toMatchObject({ bookedPriceCents: 30000, discountCents: 0, discountSource: null, discountRule: null });
  });

  it("gives it back when the visit is cancelled or the deposit never arrives, and not on a no-show", async () => {
    const client = await makeClient();
    await give(client.id);
    const one = await bookWithDiscount(client.phoneE164!);
    await cancelAppointmentByStaff({ appointmentId: one.visit.id, reason: "x", actor: actor() });
    expect((await mine(client.id)).body.discounts[0].state).toBe("AVAILABLE");

    await setDepositRule(10000);
    const two = await bookWithDiscount(client.phoneE164!);
    expect(two.visit).toMatchObject({ status: "PENDING", discountCents: 3000 });
    await db.appointment.update({ where: { id: two.visit.id }, data: { paymentExpiresAt: new Date(Date.now() - 1000) } });
    await withSerializableRetry((tx) => cleanupExpiredReservations(tx));
    expect((await mine(client.id)).body.discounts[0].state).toBe("AVAILABLE");

    await setDepositRule(0);
    const three = await bookWithDiscount(client.phoneE164!);
    expect(three.visit.discountCents).toBe(3000);
    await changeAppointmentStatus({ appointmentId: three.visit.id, nextStatus: "NO_SHOW", actor: actor() }).catch(async () => { await db.appointment.update({ where: { id: three.visit.id }, data: { status: "NO_SHOW" } }); });
    expect((await mine(client.id)).body.discounts[0].state).toBe("USED");
    expect((await bookWithDiscount(client.phoneE164!)).visit.discountCents).toBe(0);
  });

  it("two bookings at the same instant: only one gets it", async () => {
    const client = await makeClient();
    await give(client.id, { percent: 50 });
    const [a, b] = [await hold([slot()]), await hold([slot()])];
    const [seenA, seenB] = [await ask(a, client.phoneE164!), await ask(b, client.phoneE164!)];
    expect([seenA.body.quote.totalCents, seenB.body.quote.totalCents]).toEqual([15000, 15000]);
    const results = await Promise.all([book(a, client.phoneE164!, seenA.body.quote), book(b, client.phoneE164!, seenB.body.quote)]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(results.find((result) => result.status === 409)!.body.code).toBe("QUOTE_CHANGED");
    expect(await db.appointment.count({ where: { customerId: client.id, discountCents: { gt: 0 } } })).toBe(1);
  });

  it("the database itself refuses a second visit with the same discount", async () => {
    const client = await makeClient();
    const { body } = await give(client.id);
    const one = await bookWithDiscount(client.phoneE164!);
    const other = await createBooking({ name: "Otra", phone: client.phoneE164!, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, items: [slot()], createdByStaffId: catalog.staffId });
    expect(one.visit.customerDiscountId).toBe(body.discounts[0].id);
    await expect(db.appointment.update({ where: { reference: other.appointment.reference }, data: { customerDiscountId: body.discounts[0].id } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("a removed discount between seeing the total and booking: she is asked to look again, never charged by surprise", async () => {
    const client = await makeClient();
    const { body } = await give(client.id);
    const held = await hold([slot()]);
    const seen = await ask(held, client.phoneE164!);
    expect((await call(discountDelete(request("/api/admin/discounts", "DELETE", { id: body.discounts[0].id })))).status).toBe(200);
    const late = await book(held, client.phoneE164!, seen.body.quote);
    expect(late).toMatchObject({ status: 409, body: { code: "QUOTE_CHANGED" } });
    // Changing the number after seeing the discount doesn't carry it to someone else.
    expect((await book(held, nextPhone(), seen.body.quote)).body.code).toBe("QUOTE_CHANGED");
  });

  it("she can keep it for another visit", async () => {
    const client = await makeClient();
    await give(client.id);
    const held = await hold([slot()]);
    expect((await book(held, client.phoneE164!, held.quote, "none")).body.appointment).toMatchObject({ totalPriceCents: 30000, discount: null });
    expect((await mine(client.id)).body.discounts[0].state).toBe("AVAILABLE");
  });

  it("birthday and anniversary: only when the visit falls on the date, once a year", async () => {
    const [, month, day] = catalog.date.split("-").map(Number);
    const client = await makeClient();
    expect((await give(client.id, { kind: "BIRTHDAY", percent: 20, month, day })).status).toBe(201);
    expect(await db.customer.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ birthMonth: month, birthDay: day });
    const onTheDay = await bookWithDiscount(client.phoneE164!);
    expect(onTheDay.visit).toMatchObject({ discountCents: 6000, discountLabel: "Descuento de cumpleaños (20 %)", discountPeriod: catalog.date.slice(0, 4) });
    // The booking page never tells whoever typed the number that it is her birthday.
    expect(onTheDay.seen.quote.discount!.label).toBe("Tu descuento (20 %)");
    expect((await bookWithDiscount(client.phoneE164!)).visit.discountCents).toBe(0);

    const other = await makeClient();
    const [, m2, d2] = addLocalDays(catalog.date, 2).split("-").map(Number);
    await give(other.id, { kind: "ANNIVERSARY", percent: 20, month: m2, day: d2, dateWindow: "DAY" });
    expect((await bookWithDiscount(other.phoneE164!)).visit.discountCents).toBe(0);
    const { body } = await mine(other.id);
    await call(discountDelete(request("/api/admin/discounts", "DELETE", { id: body.discounts[0].id })));
    await give(other.id, { kind: "ANNIVERSARY", percent: 20, month: m2, day: d2, dateWindow: "WEEK" });
    expect((await bookWithDiscount(other.phoneE164!)).visit.discountCents).toBe(6000);
  });

  it("refuses impossible discounts", async () => {
    const client = await makeClient();
    const bad: Record<string, unknown>[] = [
      { percent: 0 }, { percent: 101 }, { percent: -5 }, { percent: 12.5 }, { mode: "FIXED", amountCents: 0 }, { mode: "FIXED", amountCents: 99_000_000 },
      { validFrom: "2027-05-10", validUntil: "2027-05-01" }, { validUntil: "2020-01-01" }, { validUntil: "2027-02-31" },
      { kind: "BIRTHDAY" }, { kind: "BIRTHDAY", month: 2, day: 30 }, { serviceIds: ["no-such-service"] }, { kind: "OTHER" },
    ];
    for (const change of bad) expect((await give(client.id, change)).status, JSON.stringify(change)).toBe(400);
    expect((await give("no-such-client")).status).toBe(404);
    expect((await give(client.id, { kind: "BIRTHDAY", month: 3, day: 3 })).status).toBe(201);
    expect((await give(client.id, { kind: "BIRTHDAY", month: 3, day: 4 })).body.code).toBe("DISCOUNT_EXISTS");
    staff.role = "TECHNICIAN";
    expect((await give(client.id)).status).toBe(403);
    expect((await mine(client.id)).status).toBe(403);
  });

  it("validity is about the day of the visit", async () => {
    const client = await makeClient();
    await give(client.id, { validUntil: addLocalDays(catalog.date, -1) });
    expect((await bookWithDiscount(client.phoneE164!)).visit.discountCents).toBe(0);
    await give(client.id, { percent: 30, validUntil: catalog.date });
    expect((await bookWithDiscount(client.phoneE164!)).visit.discountCents).toBe(9000);
  });

  it("one discount per visit: the one that saves her most; on a tie the offer goes first and hers stays", async () => {
    const client = await makeClient();
    await give(client.id, { percent: 10 });
    await setOffers([offer({ discount: { percent: 20 } })]);
    const best = await bookWithDiscount(client.phoneE164!);
    expect(best.visit).toMatchObject({ discountCents: 6000, discountSource: "OFFER", offerId: "offertest1", discountLabel: "Oferta: 20 % Oferta de prueba" });
    // The offer is once per client: now hers applies.
    expect((await bookWithDiscount(client.phoneE164!)).visit).toMatchObject({ discountCents: 3000, discountSource: "CUSTOMER" });

    const tie = await makeClient();
    await give(tie.id, { percent: 20 });
    expect((await bookWithDiscount(tie.phoneE164!)).visit.discountSource).toBe("OFFER");
    expect((await mine(tie.id)).body.discounts[0].state).toBe("AVAILABLE");
  });

  it("first visit: only a number that has never booked, and says why not", async () => {
    await setOffers([offer({ id: "firstvisit", discount: { percent: 10, newClients: true } })]);
    const held = await hold([slot()]);
    expect((await ask(held, "", "firstvisit")).body).toMatchObject({ refusal: "NEEDS_PHONE", quote: { totalCents: 30000 } });
    const phone = nextPhone();
    expect((await ask(held, phone, "firstvisit")).body).toMatchObject({ refusal: null, quote: { totalCents: 27000 } });
    const booked = await book(held, phone, (await ask(held, phone, "firstvisit")).body.quote);
    expect(booked.status).toBe(201);
    const again = await hold([slot()]);
    expect((await ask(again, phone, "firstvisit")).body).toMatchObject({ refusal: "NEW_CLIENTS", quote: { totalCents: 30000 } });
    // Cancelled before she came: still a new client.
    const visit = await db.appointment.findUniqueOrThrow({ where: { reference: booked.body.appointment.reference } });
    await cancelAppointmentByStaff({ appointmentId: visit.id, reason: "x", actor: actor() });
    expect((await ask(again, phone, "firstvisit")).body.quote.totalCents).toBe(27000);
  });

  it("offers: services, visit dates, ended, only an announcement", async () => {
    const held = await hold([slot()]);
    await setOffers([offer({ discount: { serviceIds: [catalog.serviceAId] } })]);
    expect((await ask(held, "", "offertest1")).body).toMatchObject({ refusal: "SERVICES", quote: { totalCents: 30000 } });
    await setOffers([offer({ until: addLocalDays(catalog.date, -1) })]);
    expect((await ask(held, "", "offertest1")).body).toMatchObject({ refusal: "VISIT_DATE", quote: { discount: null } });
    await setOffers([offer({ active: false })]);
    expect((await ask(held, "", "offertest1")).body).toMatchObject({ refusal: "ENDED", quote: { discount: null } });
    await setOffers([offer({ value: { es: "Gratis", en: "Free" }, title: { es: "diseño", en: "art" }, discount: { mode: "NONE" } })]);
    const notice = await ask(held, nextPhone(), "offertest1");
    expect(notice.body).toMatchObject({ refusal: null, quote: { totalCents: 30000 } });
    const booked = await book(held, nextPhone(), notice.body.quote, "auto", "offertest1");
    expect(await db.appointment.findUniqueOrThrow({ where: { reference: booked.body.appointment.reference } })).toMatchObject({ notes: "Oferta: Gratis diseño", discountCents: 0 });
  });

  it("the deposit follows the discounted total; 100 % leaves nothing to pay and is confirmed", async () => {
    await db.salonSettings.update({ where: { id: "primary" }, data: { depositMode: "PERCENT", depositPercent: 30, depositFixedCents: 0 } }); forgetSalonSettings();
    const half = await makeClient();
    await give(half.id, { percent: 50 });
    expect((await bookWithDiscount(half.phoneE164!)).visit).toMatchObject({ bookedPriceCents: 15000, bookedDepositCents: 5000, status: "PENDING" });
    const free = await makeClient();
    await give(free.id, { percent: 100 });
    expect((await bookWithDiscount(free.phoneE164!)).visit).toMatchObject({ bookedPriceCents: 0, bookedDepositCents: 0, status: "CONFIRMED", paymentStatus: "NOT_REQUIRED" });
    const big = await makeClient();
    await give(big.id, { mode: "FIXED", amountCents: 100000 });
    expect((await bookWithDiscount(big.phoneE164!)).visit).toMatchObject({ bookedPriceCents: 0, discountCents: 30000 });
  });

  it("taking a service out recalculates it; when nothing it covers is left, she gets it back", async () => {
    const client = await makeClient();
    await give(client.id, { percent: 10, serviceIds: [catalog.depositServiceId] });
    const start = slot(catalog.depositServiceId, 90);
    const items = [start, { ...start, position: 1, serviceId: catalog.serviceBId, startAt: new Date(Date.parse(start.startAt) + 30 * 60_000).toISOString() }];
    const created = await createBooking({ name: "Dos", phone: client.phoneE164!, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, items, createdByStaffId: catalog.staffId, useDiscount: true });
    const visit = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: true } });
    expect(visit).toMatchObject({ bookedPriceCents: 82000, discountCents: 3000 });
    const after = await removeAppointmentItem({ appointmentId: visit.id, itemId: visit.items.find((item) => item.serviceId === catalog.depositServiceId)!.id, actor: actor() });
    expect(after).toMatchObject({ bookedPriceCents: 55000, discountCents: 0, customerDiscountId: null });
    expect((await mine(client.id)).body.discounts[0].state).toBe("AVAILABLE");
  });

  it("moved to a day it isn't good for: the price is respected and the team is told", async () => {
    const [, month, day] = catalog.date.split("-").map(Number);
    const client = await makeClient();
    await give(client.id, { kind: "BIRTHDAY", percent: 20, month, day });
    const { visit } = await bookWithDiscount(client.phoneE164!);
    const nextDay = addLocalDays(catalog.date, 1);
    await db.workSchedule.create({ data: { technicianId: catalog.technicianAId, dayOfWeek: dayOfWeekForLocalDate(nextDay), startMinutes: 540, endMinutes: 1200 } });
    const moved = await rescheduleAppointment({ appointmentId: visit.id, items: [{ position: 0, serviceId: catalog.depositServiceId, technicianId: catalog.technicianAId, startAt: atLocal(nextDay, 600) }], actor: actor() });
    expect(moved).toMatchObject({ bookedPriceCents: 24000, discountCents: 6000 });
    expect(adminAppointmentDto(moved, { role: "OWNER" }).discount).toMatchObject({ outOfDates: true });
  });

  it("the front desk: automatic when booking, by hand, taken off, and never on a cancelled visit", async () => {
    const client = await makeClient();
    await give(client.id, { percent: 10 });
    const item = slot();
    const preview = await call<{ discount: { cents: number }; totalCents: number }>(discountPreview(request("/api/admin/discounts", "PUT", { phone: client.phoneE164, items: [item] })));
    expect(preview.body).toMatchObject({ discount: { cents: 3000 }, totalCents: 27000 });
    const { visit } = await bookWithDiscount(client.phoneE164!, item);
    const change = (body: Record<string, unknown>) => call<{ appointment: { service: { priceCents: number }; discount: { cents: number; label: string } | null } }>(visitDiscountPatch(request("/api/admin/appointments/discount", "PATCH", { appointmentId: visit.id, ...body })));
    expect((await change({ action: "remove" })).body.appointment).toMatchObject({ discount: null, service: { priceCents: 30000 } });
    expect((await mine(client.id)).body.discounts[0].state).toBe("AVAILABLE");
    expect((await change({ action: "manual", mode: "FIXED", amountCents: 5000 })).body.appointment).toMatchObject({ discount: { cents: 5000, label: "Descuento del estudio ($50)" }, service: { priceCents: 25000 } });
    expect((await change({ action: "auto" })).body.appointment).toMatchObject({ discount: { cents: 3000 }, service: { priceCents: 27000 } });
    expect((await change({ action: "manual", mode: "PERCENT", percent: 150 })).status).toBe(400);
    const loaded = await db.appointment.findUniqueOrThrow({ where: { id: visit.id }, include: appointmentInclude });
    expect(publicAppointmentDto(loaded, await getSalonSettings()).discount).toMatchObject({ cents: 3000, labelEn: "Your discount (10%)" });
    expect(loaded.statusHistory.filter((entry) => entry.reason?.toLowerCase().includes("descuento")).length).toBeGreaterThanOrEqual(3);
    staff.role = "TECHNICIAN";
    expect((await change({ action: "remove" })).status).toBe(403);
    staff.role = "OWNER";
    await cancelAppointmentByStaff({ appointmentId: visit.id, reason: "x", actor: actor() });
    expect((await change({ action: "manual", mode: "PERCENT", percent: 10 })).body.code).toBe("DISCOUNT_NOT_ALLOWED");
    expect((await change({ action: "auto" })).status).toBe(409);
  });

  it("a number can be asked about only a few times an hour, and only while holding a time", async () => {
    const held = await hold([slot()]);
    const phone = nextPhone();
    for (let index = 0; index < 20; index += 1) expect((await ask(held, phone)).status).toBe(200);
    expect((await ask(held, phone)).status).toBe(429);
    expect((await ask({ ...held, token: "x".repeat(40) }, nextPhone())).body.code).toBe("HOLD_EXPIRED");
  });

  it("removing one keeps the price of the visit that already has it", async () => {
    const client = await makeClient();
    const { body } = await give(client.id);
    const { visit } = await bookWithDiscount(client.phoneE164!);
    await call(discountDelete(request("/api/admin/discounts", "DELETE", { id: body.discounts[0].id })));
    expect(await db.appointment.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ bookedPriceCents: 27000, discountCents: 3000 });
    expect((await mine(client.id)).body.discounts[0].state).toBe("REMOVED");
  });
});
