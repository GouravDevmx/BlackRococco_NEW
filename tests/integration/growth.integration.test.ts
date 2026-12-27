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
  const user = () => ({ id: staffId, name: "Recepción", email: "g@example.test", role: "OWNER" as const, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission("OWNER", permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { GET as notificationsGet } from "../../app/api/admin/notifications/route";
import { PATCH as reschedulePatch } from "../../app/api/admin/appointments/reschedule/route";
import { GET as waitlistGet } from "../../app/api/admin/waitlist/route";
import { POST as daysPost } from "../../app/api/public/availability/days/route";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { POST as waitlistPost } from "../../app/api/public/waitlist/route";
import { cancelAppointmentByStaff } from "../../lib/booking/appointment-service";
import { fillWaitlistGaps } from "../../lib/booking/waitlist";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";
import { enqueueRebookReminders, enqueueUpcomingReminders } from "../../lib/notifications/service";
import { getSalonSettings } from "../../lib/settings";

/**
 * The growth part of the salon's spec (1.14) through the routes and the database: the smart
 * deposit (NAIL-501), the reminder's link and "invitar a volver" (NAIL-502), the waitlist
 * (NAIL-503), the booking calendar's day dots (NAIL-901) and the late arrival trim (NAIL-703).
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-growth";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const ids = {
  manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`,
  hand: `${prefix}-hand`, express: `${prefix}-express`, foot: `${prefix}-foot`, long: `${prefix}-long`,
};
let catalog: TestCatalog;
let day: string; // both work, 9:00–20:00
let short: string; // only Ana, 9:00–11:00
let phoneSeq = 0;
type Item = { position: number; serviceId: string; technicianId: string; startAt: string };

function request(body: unknown, method = "POST", url = `${ORIGIN}/api/test`) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}
const token = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
const phone = () => { phoneSeq += 1; return `+5233177${String(phoneSeq).padStart(5, "0")}`; };
async function hold(items: Item[]) {
  const response = await holdsPost(request({ token: token(), items }));
  return { status: response.status, body: (await response.json()) as { quote?: BookingQuote; code?: string } };
}
async function book(items: Item[], name: string, number = phone()) {
  const holdToken = token();
  const held = await holdsPost(request({ token: holdToken, items }));
  if (held.status !== 201) throw new Error(`hold ${held.status} ${await held.text()}`);
  const { quote } = (await held.json()) as { quote: BookingQuote };
  const created = await createBooking({ name, phone: number, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, holdToken, expectedVisit: { items }, acceptedQuoteVersion: quote.version });
  return db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: { orderBy: { position: "asc" } }, customer: true } });
}
async function setDeposit(data: { depositMode: string; depositPercent: number; depositSmart: boolean; depositSmartMinutes?: number }) {
  const settings = await getSalonSettings();
  await db.salonSettings.update({ where: { id: settings.id }, data });

}
const A = () => catalog.technicianAId;
const B = () => catalog.technicianBId;

describeDb("growth (1.14): smart deposit, reminders, waitlist, day dots, trim", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    staffId = catalog.staffId;
    day = addLocalDays(catalog.date, 8);
    short = addLocalDays(catalog.date, 9);
    await db.workSchedule.createMany({
      data: [
        ...[A(), B()].map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeekForLocalDate(day)}-growth`, technicianId, dayOfWeek: dayOfWeekForLocalDate(day), startMinutes: 540, endMinutes: 1200 })),
        { id: `${A()}-schedule-${dayOfWeekForLocalDate(short)}-growth`, technicianId: A(), dayOfWeek: dayOfWeekForLocalDate(short), startMinutes: 540, endMinutes: 660 },
      ],
      skipDuplicates: true,
    });
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos Crecer", sortOrder: -20, area: "HANDS" }, { id: ids.pies, name: "Pies Crecer", sortOrder: -10, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.hand, name: "Gelish manos Crecer", categoryId: ids.manos, priceCents: 45000, durationMinutes: 60, rebookDays: 21 },
        { id: ids.express, name: "Express manos Crecer", categoryId: ids.manos, priceCents: 25000, durationMinutes: 30 },
        { id: ids.long, name: "Acrílicas Crecer", categoryId: ids.manos, priceCents: 70000, durationMinutes: 120 },
        { id: ids.foot, name: "Pedicura Crecer", categoryId: ids.pies, priceCents: 40000, durationMinutes: 60 },
      ],
    });
    await db.technicianService.createMany({ data: [A(), B()].flatMap((technicianId) => [ids.hand, ids.express, ids.long, ids.foot].map((serviceId) => ({ technicianId, serviceId }))) });
  });
  afterAll(async () => {
    await setDeposit({ depositMode: "NONE", depositPercent: 0, depositSmart: false, depositSmartMinutes: 90 });
    await db.notificationOutbox.deleteMany({ where: { OR: [{ recipient: { startsWith: "+5233177" } }, { appointment: { items: { some: { serviceId: { in: Object.values(ids) } } } } }] } });
    await db.waitlistEntry.deleteMany({ where: { phoneE164: { startsWith: "+5233177" } } });
    await db.appointment.deleteMany({ where: { OR: [{ items: { some: { serviceId: { in: Object.values(ids) } } } }, { serviceId: { in: Object.values(ids) } }] } });
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233177" } } });
    await db.service.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await db.workSchedule.deleteMany({ where: { id: { endsWith: "-growth" } } });
    await resetTestScope(prefix);
  });

  it("smart deposit: a short visit with one specialist pays nothing; a long one or two at once pays the rule (NAIL-501)", async () => {
    await setDeposit({ depositMode: "PERCENT", depositPercent: 20, depositSmart: true, depositSmartMinutes: 90 });
    const quick = await hold([{ position: 0, serviceId: ids.hand, technicianId: A(), startAt: atLocal(day, 600).toISOString() }]);
    expect(quick.status).toBe(201);
    expect(quick.body.quote!.depositCents).toBe(0);
    const long = await hold([{ position: 0, serviceId: ids.long, technicianId: A(), startAt: atLocal(day, 720).toISOString() }]);
    expect(long.body.quote!.depositCents).toBe(14000); // 20% of $700
    const duo = await hold([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: atLocal(day, 900).toISOString() },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: atLocal(day, 900).toISOString() },
    ]);
    expect(duo.body.quote!.depositCents).toBe(17000); // 20% of $850
    // The times on screen say the same before she picks one.
    const shown = await availabilityPost(request({ services: [{ serviceId: ids.hand }], date: day }));
    const plans = ((await shown.json()) as { plans: { totalDepositCents: number }[] }).plans;
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((plan) => plan.totalDepositCents === 0)).toBe(true);
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await setDeposit({ depositMode: "NONE", depositPercent: 0, depositSmart: false });
  });

  it("the 24 h reminder asks to confirm and links to her own visit (NAIL-502)", async () => {
    const visit = await book([{ position: 0, serviceId: ids.hand, technicianId: A(), startAt: atLocal(day, 600).toISOString() }], "Clienta Recordatorio");
    expect(visit.status).toBe("CONFIRMED");
    await enqueueUpcomingReminders(new Date(visit.startAt.getTime() - 24 * 60 * 60_000));
    const reminder = await db.notificationOutbox.findFirstOrThrow({ where: { appointmentId: visit.id, type: "REMINDER" } });
    expect(reminder.message).toContain("Responde «Sí» para confirmar");
    expect(reminder.message).toContain(`${ORIGIN}/appointment/manage#a%3A`);
  });

  it("21 days after a gelish visit, one 'invitar a volver' message with the service ready to book; none if she already booked (NAIL-502)", async () => {
    const visit = await db.appointment.findFirstOrThrow({ where: { customer: { name: "Clienta Recordatorio" } } });
    await db.appointment.update({ where: { id: visit.id }, data: { status: "COMPLETED" } });
    const later = new Date(visit.endAt.getTime() + (21 * 24 + 2) * 60 * 60_000);
    expect((await enqueueRebookReminders(later)).queued).toBeGreaterThanOrEqual(1);
    const message = await db.notificationOutbox.findFirstOrThrow({ where: { appointmentId: visit.id, type: "REBOOK_REMINDER" } });
    expect(message.message).toContain("ya pasaron 3 semanas desde tu gelish manos crecer");
    expect(message.message).toContain(`${ORIGIN}/booking?service=${ids.hand}`);
    await enqueueRebookReminders(later);
    expect(await db.notificationOutbox.count({ where: { appointmentId: visit.id, type: "REBOOK_REMINDER" } })).toBe(1);
    // Mensajes shows it in its own group with "Invitar a volver".
    const listed = (await (await notificationsGet(request(null, "GET", `${ORIGIN}/api/admin/notifications`))).json()) as { items: { type: string; label: string }[] };
    expect(listed.items).toEqual(expect.arrayContaining([expect.objectContaining({ type: "REBOOK_REMINDER", label: "Invitar a volver" })]));
    // A client who already has her next visit isn't invited.
    const other = await book([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: atLocal(day, 660).toISOString() }], "Clienta Ya Volvió");
    await book([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: atLocal(day, 840).toISOString() }], "Clienta Ya Volvió", other.customer.phoneE164!);
    await db.appointment.update({ where: { id: other.id }, data: { status: "COMPLETED" } });
    await enqueueRebookReminders(new Date(other.endAt.getTime() + (21 * 24 + 2) * 60 * 60_000));
    expect(await db.notificationOutbox.count({ where: { appointmentId: other.id, type: "REBOOK_REMINDER" } })).toBe(0);
  });

  it("waitlist: a full day takes her name; a cancellation queues the WhatsApp with the booking link; booking closes her request (NAIL-503)", async () => {
    // Ana's only two hours that day are taken.
    const blocking = await book([{ position: 0, serviceId: ids.long, technicianId: A(), startAt: atLocal(short, 540).toISOString() }], "Clienta Ocupa");
    const full = await availabilityPost(request({ services: [{ serviceId: ids.hand }], date: short }));
    expect(((await full.json()) as { plans: unknown[] }).plans).toHaveLength(0);
    const waiting = phone();
    const joined = await waitlistPost(request({ name: "Clienta Espera", phone: waiting, date: short, serviceIds: [ids.hand] }));
    expect(joined.status).toBe(201);
    expect(await db.waitlistEntry.findFirst({ where: { phoneE164: waiting } })).toMatchObject({ status: "WAITING", serviceIds: [ids.hand] });
    const list = (await (await waitlistGet(request(null, "GET"))).json()) as { entries: { name: string; services: string; statusLabel: string }[] };
    expect(list.entries).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Clienta Espera", services: "Gelish manos Crecer", statusLabel: "Esperando" })]));
    await cancelAppointmentByStaff({ appointmentId: blocking.id, reason: "Cambio de planes", actor: { id: staffId, role: "OWNER" } });
    const message = await db.notificationOutbox.findFirstOrThrow({ where: { type: "WAITLIST_OPENING", recipient: waiting } });
    expect(message.message).toContain("se liberó un horario");
    expect(message.message).toContain(`${ORIGIN}/booking?service=${ids.hand}&date=${short}`);
    expect(await db.waitlistEntry.findFirst({ where: { phoneE164: waiting } })).toMatchObject({ status: "NOTIFIED" });
    const listed = (await (await notificationsGet(request(null, "GET", `${ORIGIN}/api/admin/notifications`))).json()) as { items: { type: string; clientName: string; appointmentId: string | null }[] };
    expect(listed.items).toEqual(expect.arrayContaining([expect.objectContaining({ type: "WAITLIST_OPENING", clientName: "Clienta Espera", appointmentId: null })]));
    await book([{ position: 0, serviceId: ids.hand, technicianId: A(), startAt: atLocal(short, 540).toISOString() }], "Clienta Espera", waiting);
    expect(await db.waitlistEntry.findFirst({ where: { phoneE164: waiting } })).toMatchObject({ status: "BOOKED" });
  });

  it("waitlist on a day that still has times: no message until a new time opens (1.14.1)", async () => {
    // Bea is free all afternoon: these times are already on screen, so they don't count as opened.
    const number = phone();
    expect((await waitlistPost(request({ name: "Clienta Ya Ve Horas", phone: number, date: day, serviceIds: [ids.express] }))).status).toBe(201);
    const entry = await db.waitlistEntry.findFirstOrThrow({ where: { phoneE164: number } });
    expect(entry.seenStarts.length).toBeGreaterThan(0);
    await fillWaitlistGaps([day]);
    expect(await db.notificationOutbox.count({ where: { type: "WAITLIST_OPENING", recipient: number } })).toBe(0);
    // A time that wasn't free opens (a visit at 18:00 is cancelled): now she hears about it.
    const late = await book([{ position: 0, serviceId: ids.express, technicianId: A(), startAt: atLocal(day, 1080).toISOString() }, ], "Clienta Tarde Cancela");
    await book([{ position: 0, serviceId: ids.express, technicianId: B(), startAt: atLocal(day, 1080).toISOString() }], "Clienta Tarde Cancela B");
    await fillWaitlistGaps([day]); // 18:00 is gone for both: the seen list follows
    expect(await db.notificationOutbox.count({ where: { type: "WAITLIST_OPENING", recipient: number } })).toBe(0);
    await cancelAppointmentByStaff({ appointmentId: late.id, reason: "Prueba", actor: { id: staffId, role: "OWNER" } });
    const message = await db.notificationOutbox.findFirstOrThrow({ where: { type: "WAITLIST_OPENING", recipient: number } });
    expect(message.message).toContain("se liberó un horario");
  });

  it("day dots: both at once, only one after the other, closed (NAIL-901)", async () => {
    const response = await daysPost(request({ services: [{ serviceId: ids.hand }, { serviceId: ids.foot }], from: day, days: 3 }));
    expect(response.status).toBe(200);
    const kinds = Object.fromEntries(((await response.json()) as { days: { date: string; kind: string }[] }).days.map((entry) => [entry.date, entry.kind]));
    expect(kinds[day]).toBe("duo"); // Ana and Bea both work
    expect(kinds[short]).toBe("full"); // only Ana, and her two hours are booked
    expect(kinds[addLocalDays(day, 2)]).toBe("closed");
    const one = await daysPost(request({ services: [{ serviceId: ids.express }], from: day, days: 1 }));
    expect(((await one.json()) as { days: { kind: string }[] }).days[0].kind).toBe("open");
  });

  it("late arrival: offers a shorter service of the same category that ends before the next visit, and applies it (NAIL-703)", async () => {
    // Bea: gelish 16:00–17:00, then the next client at 17:00.
    const late = await book([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: atLocal(day, 960).toISOString() }], "Clienta Tarde");
    await book([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: atLocal(day, 1020).toISOString() }], "Clienta Después");
    const items = [{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: atLocal(day, 980).toISOString() }];
    const preview = (await (await reschedulePatch(request({ id: late.id, items, dryRun: true }, "PATCH"))).json()) as { preview: { ok: boolean; trims: { itemId: string; serviceId: string; durationMinutes: number }[] } };
    expect(preview.preview.ok).toBe(false);
    expect(preview.preview.trims).toEqual([expect.objectContaining({ itemId: late.items[0].id, serviceId: ids.express, durationMinutes: 30 })]);
    const swapped = await reschedulePatch(request({ id: late.id, items: [{ ...items[0], serviceId: ids.express }], swap: { itemId: late.items[0].id, serviceId: ids.express } }, "PATCH"));
    expect(swapped.status).toBe(200);
    const after = await db.appointment.findUniqueOrThrow({ where: { id: late.id }, include: { items: true, statusHistory: true } });
    expect(after).toMatchObject({ bookedServiceName: "Express manos Crecer", bookedPriceCents: 25000, bookedDurationMinutes: 30 });
    expect(after.startAt.toISOString()).toBe(atLocal(day, 980).toISOString());
    expect(after.statusHistory.some((entry) => entry.reason?.includes("cambió a Express manos Crecer"))).toBe(true);
  });
});
