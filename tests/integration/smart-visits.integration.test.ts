import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

const staff = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "MANAGER" | "RECEPTIONIST" }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-smart-staff", name: "Staff", email: "s@example.test", role: staff.role, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission(staff.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { POST as bundlePost, PATCH as bundlePatch, DELETE as bundleDelete } from "../../app/api/admin/bundles/route";
import { POST as categoryPost, PATCH as categoryPatch } from "../../app/api/admin/categories/route";
import { DELETE as serviceDelete } from "../../app/api/admin/services/route";
import { PATCH as settingsPatch } from "../../app/api/admin/settings/route";
import { POST as availabilityPost } from "../../app/api/public/availability/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";
import { publicCatalog } from "../../lib/public-catalog";
import { getSalonSettings } from "../../lib/settings";

/**
 * Manos and Pies at the same time with two specialists, bundles with their own
 * price, and one salon-wide deposit rule, through the same routes the site uses.
 */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-smart";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
const ids = { manos: `${prefix}-cat-manos`, pies: `${prefix}-cat-pies`, gelish: `${prefix}-gelish`, retiro: `${prefix}-retiro`, pedicura: `${prefix}-pedicura` };
let phoneSeq = 0;
type Plan = { startAt: string; endAt: string; visitDurationMinutes: number; totalPriceCents: number; totalDepositCents: number; mode?: string; savedMinutes?: number; leavesGap?: boolean; items: { position: number; serviceId: string; technicianId: string; startAt: string; endAt: string; bundleId: string | null; priceCents: number }[] };

function request(body: unknown, method = "POST") {
  return new Request(`${ORIGIN}/api/test`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "user-agent": `vitest-${randomUUID()}` },
    body: JSON.stringify(body),
  });
}
async function plans(services: { serviceId: string; bundleId?: string | null; technicianId?: string | null }[]) {
  const response = await availabilityPost(request({ services, date: catalog.date }));
  const body = (await response.json()) as { plans: Plan[]; code?: string };
  return { status: response.status, body };
}
async function holdAndBook(plan: Plan) {
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const items = plan.items.map(({ position, serviceId, technicianId, startAt, bundleId }) => ({ position, serviceId, technicianId, startAt, bundleId }));
  const held = await holdsPost(request({ token, items }));
  if (held.status !== 201) throw new Error(`hold ${held.status} ${await held.text()}`);
  const { quote } = (await held.json()) as { quote: BookingQuote };
  phoneSeq += 1;
  const created = await createBooking({
    name: "Clienta Juntas",
    phone: `+5233177${String(phoneSeq).padStart(5, "0")}`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    holdToken: token,
    expectedVisit: { items },
    acceptedQuoteVersion: quote.version,
  });
  const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: { items: { orderBy: { position: "asc" } }, payments: true } });
  return { quote, appointment };
}

describeDb("smart visits: together, bundles and the deposit rule", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    await db.serviceCategory.createMany({ data: [{ id: ids.manos, name: "Manos IT", sortOrder: -20, area: "HANDS" }, { id: ids.pies, name: "Pies IT", sortOrder: -10, area: "FEET" }] });
    await db.service.createMany({
      data: [
        { id: ids.gelish, name: "Gelish IT", categoryId: ids.manos, priceCents: 60000, durationMinutes: 180 },
        { id: ids.retiro, name: "Retiro IT", categoryId: ids.manos, priceCents: 15000, durationMinutes: 30 },
        { id: ids.pedicura, name: "Pedicura IT", categoryId: ids.pies, priceCents: 55000, durationMinutes: 120 },
      ],
    });
    await db.technicianService.createMany({
      data: [catalog.technicianAId, catalog.technicianBId].flatMap((technicianId) => [ids.gelish, ids.retiro, ids.pedicura].map((serviceId) => ({ technicianId, serviceId }))),
    });
  });
  afterEach(() => { staff.role = "OWNER"; });
  afterAll(async () => {
    await db.serviceBundle.deleteMany({ where: { name: { startsWith: "IT Paquete" } } });
    await db.appointment.deleteMany({ where: { items: { some: { serviceId: { in: Object.values(ids) } } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+5233177" } } });
    await db.service.deleteMany({ where: { id: { in: [ids.gelish, ids.retiro, ids.pedicura] } } });
    await db.serviceCategory.deleteMany({ where: { id: { in: [ids.manos, ids.pies] } } });
    await resetTestScope(prefix);
  });

  it("manos 3 h + pies 2 h: two specialists at the same time, a 3 h visit, booked as shown", async () => {
    const { body } = await plans([{ serviceId: ids.gelish }, { serviceId: ids.pedicura }]);
    const [plan] = body.plans;
    expect(plan.visitDurationMinutes).toBe(180);
    expect(new Date(plan.endAt).getTime() - new Date(plan.startAt).getTime()).toBe(180 * 60_000);
    expect(plan.items[0].startAt).toBe(plan.items[1].startAt);
    expect(plan.items[0].technicianId).not.toBe(plan.items[1].technicianId);
    const { appointment } = await holdAndBook(plan);
    expect(appointment.bookedDurationMinutes).toBe(180);
    expect(appointment.endAt.getTime() - appointment.startAt.getTime()).toBe(180 * 60_000);
    expect(appointment.items).toHaveLength(2);
    expect(appointment.bookedPriceCents).toBe(115000);
  });

  it("the server accepts manos then pies with no wait (1.12), but refuses a wait in between or one specialist on both at once", async () => {
    const start = 780; // 13:00, after the visit booked above
    const token = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    const waiting = await holdsPost(request({ token: token(), items: [
      { position: 0, serviceId: ids.gelish, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start).toISOString() },
      { position: 1, serviceId: ids.pedicura, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, start + 210).toISOString() },
    ] }));
    expect(waiting.status).toBe(400);
    expect(((await waiting.json()) as { code: string }).code).toBe("INVALID_PARALLEL_PLAN");
    const sequential = await holdsPost(request({ token: token(), items: [
      { position: 0, serviceId: ids.gelish, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start).toISOString() },
      { position: 1, serviceId: ids.pedicura, technicianId: catalog.technicianBId, startAt: atLocal(catalog.date, start + 180).toISOString() },
    ] }));
    expect([201, 409]).toContain(sequential.status); // 409 only if a specialist's hours end first
    await db.bookingHold.deleteMany({ where: { items: { some: { serviceId: ids.gelish, startAt: atLocal(catalog.date, start) } } } });
    const doubled = await holdsPost(request({ token: token(), items: [
      { position: 0, serviceId: ids.gelish, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start).toISOString() },
      { position: 1, serviceId: ids.pedicura, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start).toISOString() },
    ] }));
    expect(doubled.status).toBe(400);
    expect(((await doubled.json()) as { code: string }).code).toBe("TECHNICIAN_DOUBLE_BOOKED");
  });

  it("a removal kept in another hands category (\"Additional\") follows the manicure part, first, never at the same time", async () => {
    // Live on 26 Dec, before 1.11: Retiro in one category and Manicura rusa in another were booked together at 13:00.
    const made = await categoryPost(request({ name: "Additional IT" }));
    expect(made.status).toBe(201);
    const extras = ((await made.json()) as { category: { id: string; area: string } }).category;
    expect(extras.area).toBe("HANDS"); // guessed from the name
    const pedicuras = ((await (await categoryPost(request({ name: "Pedicuras IT" }))).json()) as { category: { area: string; id: string } }).category;
    expect(pedicuras.area).toBe("FEET");
    const removal = `${prefix}-retiro-color`;
    await db.service.create({ data: { id: removal, name: "Retiro De color IT", categoryId: extras.id, priceCents: 10000, durationMinutes: 30, stage: 1 } });
    await db.technicianService.createMany({ data: [catalog.technicianAId, catalog.technicianBId].map((technicianId) => ({ technicianId, serviceId: removal })) });
    try {
      const { body } = await plans([{ serviceId: ids.gelish }, { serviceId: removal }]);
      const [plan] = body.plans;
      const [gelish, retiro] = plan.items;
      expect(retiro.startAt).toBe(plan.startAt); // the removal first
      expect(gelish.startAt).toBe(retiro.endAt);
      expect(plan.visitDurationMinutes).toBe(210);

      const at = new Date(body.plans.at(-1)!.startAt); // a time both are free, away from other tests' visits
      const together = await holdsPost(request({ token: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""), items: [
        { position: 0, serviceId: ids.gelish, technicianId: catalog.technicianAId, startAt: at.toISOString() },
        { position: 1, serviceId: removal, technicianId: catalog.technicianBId, startAt: at.toISOString() },
      ] }));
      expect(together.status).toBe(400);
      expect(((await together.json()) as { code: string }).code).toBe("INVALID_SEQUENTIAL_PLAN");

      // Marked "Otra zona", the same category may run alongside: the salon decides.
      expect((await categoryPatch(request({ id: extras.id, area: "OTHER" }, "PATCH"))).status).toBe(200);
      const alongside = (await plans([{ serviceId: ids.gelish }, { serviceId: removal }])).body.plans;
      expect(alongside.every((option) => option.visitDurationMinutes === 180)).toBe(true);
      expect(alongside.some((option) => option.items[0].startAt === option.items[1].startAt && option.items[0].technicianId !== option.items[1].technicianId)).toBe(true);
    } finally {
      await db.appointment.deleteMany({ where: { items: { some: { serviceId: removal } } } });
      await db.service.delete({ where: { id: removal } });
      await db.serviceCategory.deleteMany({ where: { id: { in: [extras.id, pedicuras.id] } } });
    }
  });

  it("a bundle is booked at its own price, shared across its services, and named once", async () => {
    const created = await bundlePost(request({ name: "IT Paquete Manos y pies", description: null, priceCents: 100000, serviceIds: [ids.gelish, ids.pedicura] }));
    expect(created.status).toBe(201);
    const bundleId = ((await created.json()) as { bundle: { id: string } }).bundle.id;
    const offered = (await publicCatalog()).bundles.find((bundle) => bundle.id === bundleId)!;
    expect(offered).toMatchObject({ priceCents: 100000, regularPriceCents: 115000, durationMinutes: 180 });

    const { body } = await plans([{ serviceId: ids.gelish, bundleId }, { serviceId: ids.pedicura, bundleId }, { serviceId: ids.retiro }]);
    const plan = body.plans.find((option) => option.mode !== "sequential")!;
    expect(plan.totalPriceCents).toBe(115000); // bundle $1,000 + retiro $150
    expect(plan.visitDurationMinutes).toBe(210); // retiro then gelish on the hands; pedicura alongside
    const { quote, appointment } = await holdAndBook(plan);
    expect(quote.totalCents).toBe(115000);
    expect(appointment.bookedServiceName).toBe("Paquete IT Paquete Manos y pies + Retiro IT");
    const bundled = appointment.items.filter((item) => item.bookedBundleName === "IT Paquete Manos y pies");
    expect(bundled.reduce((total, item) => total + item.bookedPriceCents, 0)).toBe(100000);
    expect(appointment.items.find((item) => item.serviceId === ids.retiro)!.bookedPriceCents).toBe(15000);

    // A visit claiming the bundle with only part of it is refused.
    const partial = await plans([{ serviceId: ids.gelish, bundleId }]);
    expect(partial.status).toBe(409);
    expect(partial.body.code).toBe("BUNDLE_CHANGED");
    // A service inside a bundle cannot be deleted; hiding the bundle takes it off the menu.
    const inBundle = await serviceDelete(request({ id: ids.gelish }, "DELETE"));
    expect(inBundle.status).toBe(409);
    expect(((await inBundle.json()) as { code: string }).code).toBe("SERVICE_IN_BUNDLE");
    await bundlePatch(request({ id: bundleId, active: false }, "PATCH"));
    expect((await publicCatalog()).bundles.some((bundle) => bundle.id === bundleId)).toBe(false);
    expect((await bundleDelete(request({ id: bundleId }, "DELETE"))).status).toBe(200);
    staff.role = "RECEPTIONIST";
    expect((await bundlePost(request({ name: "IT Paquete Prohibido", description: null, priceCents: 1, serviceIds: [ids.gelish, ids.pedicura] }))).status).toBe(403);
  });

  it("one deposit rule for the salon: a share of the visit total, rounded up to $10", async () => {
    const current = await getSalonSettings();
    const base = {
      name: current.name, address: current.address, timezone: current.timezone, currency: current.currency, locale: current.locale,
      slotMinutes: current.slotMinutes, bookingHorizonDays: current.bookingHorizonDays, minLeadMinutes: current.minLeadMinutes,
      cancellationCutoffHours: current.cancellationCutoffHours, paymentHoldMinutes: current.paymentHoldMinutes, customerLoginCodeMinutes: current.customerLoginCodeMinutes,
    };
    expect((await settingsPatch(request({ ...base, depositMode: "PERCENT", depositPercent: 0 }, "PATCH"))).status).toBe(400);
    expect((await settingsPatch(request({ ...base, depositMode: "PERCENT", depositPercent: 30 }, "PATCH"))).status).toBe(200);
    try {
      const { body } = await plans([{ serviceId: ids.pedicura }]);
      const { quote, appointment } = await holdAndBook(body.plans[0]);
      expect(quote).toMatchObject({ totalCents: 55000, depositCents: 16500 + 500 }); // 30 % of $550 = $165 → $170
      expect(appointment).toMatchObject({ status: "PENDING", bookedDepositCents: 17000 });
      expect(appointment.items[0].bookedDepositCents).toBe(17000);
      expect(appointment.payments[0]).toMatchObject({ amountCents: 17000, status: "PENDING" });
    } finally {
      await settingsPatch(request({ ...base, depositMode: "NONE" }, "PATCH"));
    }
  });
});
