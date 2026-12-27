import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { dayOfWeekForLocalDate, addLocalDays } from "../../lib/timezone";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-engine-staff", name: "Staff", email: "e@example.test", role: "OWNER" as const, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission("OWNER", permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { GET as servicesGet, PATCH as servicesPatch, POST as servicesPost } from "../../app/api/admin/services/route";
import { PATCH as settingsPatch } from "../../app/api/admin/settings/route";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";
import { getSalonSettings } from "../../lib/settings";

/**
 * The salon's smart reservation spec (1.12) through the routes and the database: late joins,
 * one after the other, cleanup, per-specialist times, services that never run in parallel,
 * removal with the same specialist, and pedicure chair limits.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-engine";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const ids = {
  manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`,
  hand: `${prefix}-hand`, foot: `${prefix}-foot`, retiro: `${prefix}-retiro`, acrylic: `${prefix}-acrylic`,
};
let catalog: TestCatalog;
let day: string; // a day of its own, so station limits never count other tests' visits
let phoneSeq = 0;
type Plan = { startAt: string; endAt: string; visitDurationMinutes: number; mode: string; savedMinutes: number; leavesGap: boolean; items: { position: number; serviceId: string; technicianId: string; startAt: string; endAt: string; bundleId: string | null }[] };

function request(body: unknown, method = "POST") {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}
const token = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
async function plans(services: { serviceId: string; technicianId?: string }[]) {
  const response = await availabilityPost(request({ services, date: day }));
  return ((await response.json()) as { plans: Plan[]; utilization: number });
}
async function hold(items: { position: number; serviceId: string; technicianId: string; startAt: string }[]) {
  const response = await holdsPost(request({ token: token(), items }));
  const body = (await response.json()) as { code?: string; quote?: BookingQuote };
  return { status: response.status, code: body.code, quote: body.quote };
}
async function book(items: { position: number; serviceId: string; technicianId: string; startAt: string }[]) {
  const holdToken = token();
  const held = await holdsPost(request({ token: holdToken, items }));
  if (held.status !== 201) throw new Error(`hold ${held.status} ${await held.text()}`);
  const { quote } = (await held.json()) as { quote: BookingQuote };
  phoneSeq += 1;
  const created = await createBooking({
    name: "Clienta Motor",
    phone: `+5233179${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    holdToken,
    expectedVisit: { items },
    acceptedQuoteVersion: quote.version,
  });
  return db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: { orderBy: { position: "asc" } } } });
}
const at = (minutes: number) => atLocal(day, minutes).toISOString();
const A = () => catalog.technicianAId;
const B = () => catalog.technicianBId;

describeDb("smart engine (1.12): the salon's reservation spec", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    day = addLocalDays(catalog.date, 5);
    const dayOfWeek = dayOfWeekForLocalDate(day);
    await db.workSchedule.createMany({
      data: [A(), B()].map((technicianId) => ({ id: `${technicianId}-schedule-${dayOfWeek}-engine`, technicianId, dayOfWeek, startMinutes: 540, endMinutes: 1200 })),
      skipDuplicates: true,
    });
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos Motor", sortOrder: -20, area: "HANDS" }, { id: ids.pies, name: "Pies Motor", sortOrder: -10, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.hand, name: "Gelish manos Motor", categoryId: ids.manos, priceCents: 45000, durationMinutes: 120 },
        { id: ids.foot, name: "Gelish pies Motor", categoryId: ids.pies, priceCents: 40000, durationMinutes: 90, bufferMinutes: 15 },
        { id: ids.retiro, name: "Retiro Motor", categoryId: ids.manos, priceCents: 15000, durationMinutes: 30, stage: 1 },
        { id: ids.acrylic, name: "Acrílicas Motor", categoryId: ids.manos, priceCents: 70000, durationMinutes: 120, parallelOk: false },
      ],
    });
    await db.technicianService.createMany({
      data: [A(), B()].flatMap((technicianId) => Object.values(ids).filter((id) => !id.includes("-cat-")).map((serviceId) => ({ technicianId, serviceId }))),
    });
  });
  afterAll(async () => {
    const settings = await getSalonSettings();
    await db.salonSettings.update({ where: { id: settings.id }, data: { pedicureChairs: null, manicureTables: null, bufferBeforeClose: true } });
    await db.appointment.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233179" } } });
    await db.service.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.service.deleteMany({ where: { name: { startsWith: "Retiro de acrílico Motor" } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await db.workSchedule.deleteMany({ where: { id: { endsWith: "-engine" } } });
    await resetTestScope(prefix);
  });

  it("offers hands + feet together with the time saved, and books a late join (NAIL-101/102/401)", async () => {
    const body = await plans([{ serviceId: ids.hand }, { serviceId: ids.foot }]);
    const [first] = body.plans;
    expect(first).toMatchObject({ mode: "together", visitDurationMinutes: 120, savedMinutes: 90 });
    expect(body.utilization).toBe(0);
    // Bea joins 45 minutes in: 9:00–11:00 hands (Ana), 9:45–11:15 feet (Bea): 2 h 15 min.
    const appointment = await book([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(540) },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(585) },
    ]);
    expect(appointment.endAt.toISOString()).toBe(at(675));
    expect(appointment.bookedDurationMinutes).toBe(135);
    const foot = appointment.items.find((item) => item.serviceId === ids.foot)!;
    // Cleanup after the feet: 15 min, kept by the database as the end of the specialist's block.
    expect(foot.bufferMinutes).toBe(15);
    expect(foot.blockedUntil!.toISOString()).toBe(at(690));
  });

  it("cleanup keeps the specialist busy: the next visit for her waits until it's done, and the database refuses an overlap (NAIL-203/701)", async () => {
    // Bea's feet end 11:15 and her cleanup 11:30.
    const tooSoon = await hold([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: at(675) }]);
    expect(tooSoon.status).toBe(400); // 11:15 is off the 30-min grid
    const duringCleanup = await hold([{ position: 0, serviceId: ids.retiro, technicianId: B(), startAt: at(660) }]);
    expect(duringCleanup).toMatchObject({ status: 409, code: "SLOT_TAKEN" });
    const after = await hold([{ position: 0, serviceId: ids.retiro, technicianId: B(), startAt: at(690) }]);
    expect(after.status).toBe(201);
    await db.bookingHold.deleteMany({ where: { items: { some: { technicianId: B(), startAt: new Date(at(690)) } } } });
    // Even a direct write can't put Bea inside her cleanup.
    const visit = await db.appointment.findFirstOrThrow({ where: { items: { some: { serviceId: ids.foot } } }, include: { items: true } });
    await expect(db.appointmentItem.create({ data: {
      appointmentId: visit.id, serviceId: ids.retiro, technicianId: B(), position: 9, startAt: new Date(at(680)), endAt: new Date(at(710)),
      bookedServiceName: "x", bookedServiceCategory: "x", bookedPriceCents: 0, bookedDurationMinutes: 30, bookedDepositCents: 0,
    } })).rejects.toThrow();
  });

  it("one after the other with no wait is accepted; a wait in between is not (NAIL-103)", async () => {
    const sequential = await hold([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(780) },
      { position: 1, serviceId: ids.foot, technicianId: A(), startAt: at(900) },
    ]);
    expect(sequential.status).toBe(201);
    await db.bookingHold.deleteMany({ where: { items: { some: { technicianId: A(), startAt: new Date(at(780)) } } } });
    const waiting = await hold([
      { position: 0, serviceId: ids.hand, technicianId: A(), startAt: at(780) },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(930) },
    ]);
    expect(waiting).toMatchObject({ status: 400, code: "INVALID_PARALLEL_PLAN" });
  });

  it("a removal and the service after it are one job for the same specialist (NAIL-802)", async () => {
    const split = await hold([
      { position: 0, serviceId: ids.retiro, technicianId: A(), startAt: at(780) },
      { position: 1, serviceId: ids.hand, technicianId: B(), startAt: at(810) },
    ]);
    expect(split).toMatchObject({ status: 400, code: "REMOVAL_SAME_TECHNICIAN" });
    const offered = await plans([{ serviceId: ids.hand }, { serviceId: ids.retiro }]);
    for (const plan of offered.plans) {
      const retiro = plan.items.find((item) => item.serviceId === ids.retiro)!;
      const hand = plan.items.find((item) => item.serviceId === ids.hand)!;
      expect(retiro.endAt).toBe(hand.startAt);
      expect(retiro.technicianId).toBe(hand.technicianId);
    }
  });

  it("acrylics never run at the same time as feet (NAIL-801 AC2)", async () => {
    const together = await hold([
      { position: 0, serviceId: ids.acrylic, technicianId: A(), startAt: at(780) },
      { position: 1, serviceId: ids.foot, technicianId: B(), startAt: at(780) },
    ]);
    expect(together).toMatchObject({ status: 400, code: "NOT_PARALLEL_SERVICE" });
    const offered = await plans([{ serviceId: ids.acrylic }, { serviceId: ids.foot }]);
    expect(offered.plans.length).toBeGreaterThan(0);
    expect(offered.plans.every((plan) => plan.mode === "sequential")).toBe(true);
  });

  it("a specialist's own time for a service is offered, booked and kept (NAIL-801 AC1)", async () => {
    await db.technicianService.update({ where: { technicianId_serviceId: { technicianId: B(), serviceId: ids.hand } }, data: { durationMinutes: 90 } });
    try {
      const offered = await plans([{ serviceId: ids.hand, technicianId: B() }]);
      expect(offered.plans[0].visitDurationMinutes).toBe(90);
      const appointment = await book([{ position: 0, serviceId: ids.hand, technicianId: B(), startAt: at(1020) }]);
      expect(appointment.items[0].bookedDurationMinutes).toBe(90);
      expect(appointment.endAt.toISOString()).toBe(at(1110));
    } finally {
      await db.technicianService.update({ where: { technicianId_serviceId: { technicianId: B(), serviceId: ids.hand } }, data: { durationMinutes: null } });
    }
  });

  it("with one pedicure chair, two feet services never overlap (NAIL-202)", async () => {
    const settings = await getSalonSettings();
    await db.salonSettings.update({ where: { id: settings.id }, data: { pedicureChairs: 1 } });
    try {
      // Bea's feet are booked 9:45–11:15 (+cleanup to 11:30): the chair is taken; Ana is free from 11:00.
      const second = await hold([{ position: 0, serviceId: ids.foot, technicianId: A(), startAt: at(660) }]);
      expect(second).toMatchObject({ status: 409, code: "NO_PEDICURE_CHAIR" });
      const offered = await plans([{ serviceId: ids.foot, technicianId: A() }]);
      expect(offered.plans.some((plan) => plan.startAt === at(660))).toBe(false);
      expect(offered.plans.some((plan) => plan.startAt === at(690))).toBe(true);
    } finally {
      await db.salonSettings.update({ where: { id: settings.id }, data: { pedicureChairs: null } });
    }
  });

  it("the menu screen saves cleanup, order, parallel and each specialist's time; a removal is first on its own (admin)", async () => {
    const created = await servicesPost(request({ name: "Retiro de acrílico Motor", categoryId: ids.manos, subcategoryId: null, description: null, priceCents: 20000, durationMinutes: 45, active: true, technicianIds: [A(), B()] }));
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { service: { id: string; stage: number } }).service.id;
    expect((await db.service.findUniqueOrThrow({ where: { id } })).stage).toBe(1);
    const saved = await servicesPatch(request({ id, bufferMinutes: 10, parallelOk: false, stage: 3, technicianDurations: { [A()]: 30 } }, "PATCH"));
    expect(saved.status).toBe(200);
    // Re-saving the team keeps Ana's own time.
    expect((await servicesPatch(request({ id, technicianIds: [A(), B()] }, "PATCH"))).status).toBe(200);
    const listed = ((await (await servicesGet(request(null, "GET"))).json()) as { services: { id: string; bufferMinutes: number; parallelOk: boolean; stage: number; technicianDurations: Record<string, number> }[] }).services.find((service) => service.id === id)!;
    expect(listed).toMatchObject({ bufferMinutes: 10, parallelOk: false, stage: 3, technicianDurations: { [A()]: 30 } });
    expect((await servicesPatch(request({ id, bufferMinutes: 500 }, "PATCH"))).status).toBe(400);
  });

  it("settings save the studio's chairs and tables and the closing rule", async () => {
    const current = await getSalonSettings();
    const base = {
      name: current.name, address: current.address, timezone: current.timezone, currency: current.currency, locale: current.locale,
      slotMinutes: current.slotMinutes, bookingHorizonDays: current.bookingHorizonDays, minLeadMinutes: current.minLeadMinutes,
      cancellationCutoffHours: current.cancellationCutoffHours, paymentHoldMinutes: current.paymentHoldMinutes, customerLoginCodeMinutes: current.customerLoginCodeMinutes,
      depositMode: current.depositMode, depositPercent: current.depositPercent, depositFixedCents: current.depositFixedCents,
    };
    const response = await settingsPatch(request({ ...base, pedicureChairs: 2, manicureTables: 3, bufferBeforeClose: false }, "PATCH"));
    expect(response.status).toBe(200);
    expect(await getSalonSettings()).toMatchObject({ pedicureChairs: 2, manicureTables: 3, bufferBeforeClose: false });
    expect((await settingsPatch(request({ ...base, pedicureChairs: 0 }, "PATCH"))).status).toBe(400);
    expect((await settingsPatch(request({ ...base, pedicureChairs: null, manicureTables: null, bufferBeforeClose: true }, "PATCH"))).status).toBe(200);
  });
});
