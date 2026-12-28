import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, setDepositRule, type TestCatalog } from "./helpers";

const staff = vi.hoisted(() => ({
  user: { id: "", name: "Recepción", email: "desk@example.test", role: "RECEPTIONIST" as "RECEPTIONIST" | "TECHNICIAN", technicianId: null as string | null, mustChangePassword: false },
}));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return {
    ...actual,
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission(staff.user.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return staff.user;
    }),
  };
});

import { POST as createVisit } from "../../app/api/admin/appointments/route";

/** Visits the team books for clients who write on WhatsApp: the deposit is the team's choice. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-staffbook";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
let slot = 0;

function post(body: Record<string, unknown>) {
  slot += 1;
  return createVisit(new Request(`${ORIGIN}/api/admin/appointments`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({
      items: [{ position: 0, serviceId: catalog.serviceBId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 9 * 60 + slot * 90).toISOString() }],
      name: "Clienta WhatsApp",
      phone: `+52331488${String(slot).padStart(4, "0")}`,
      ...body,
    }),
  }));
}

describeDb("visits booked by the team", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
    staff.user.id = catalog.staffId;
    await setDepositRule(15000);
  });
  afterAll(async () => {
    await setDepositRule(0);
    // 1.17: a client who paid keeps her anticipo, so the next run starts from new clients.
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: "+52331488" } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: "+52331488" } } });
    await resetTestScope(prefix);
  });

  const saved = async (response: Response) => {
    const body = (await response.json()) as { appointment: { id: string } };
    return db.appointment.findUniqueOrThrow({ where: { id: body.appointment.id }, include: { payments: true, items: true } });
  };

  it("by default the salon's deposit applies: pending, waiting for the payment", async () => {
    const response = await post({});
    expect(response.status).toBe(201);
    const visit = await saved(response);
    expect(visit).toMatchObject({ status: "PENDING", paymentStatus: "PENDING", bookedDepositCents: 15000 });
    expect(visit.paymentExpiresAt).not.toBeNull();
  });

  it("without deposit: confirmed at once, nothing to pay, nothing that expires", async () => {
    const visit = await saved(await post({ deposit: "WAIVE" }));
    expect(visit).toMatchObject({ status: "CONFIRMED", paymentStatus: "NOT_REQUIRED", bookedDepositCents: 0, paymentExpiresAt: null });
    expect(visit.items.every((item) => item.bookedDepositCents === 0)).toBe(true);
    expect(visit.payments).toHaveLength(0);
  });

  it("already paid: the payment is recorded with its method and the visit is confirmed", async () => {
    const visit = await saved(await post({ deposit: "PAID", paymentMethod: "TRANSFER" }));
    expect(visit).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID" });
    expect(visit.payments[0]).toMatchObject({ amountCents: 15000, method: "TRANSFER", status: "PAID" });
    expect((await post({ deposit: "PAID" })).status).toBe(400); // how she paid is required
  });

  it("a specialist booking her own client cannot waive or mark the deposit", async () => {
    staff.user = { ...staff.user, role: "TECHNICIAN", technicianId: catalog.technicianAId };
    const before = await db.appointment.count({ where: { customer: { name: "Clienta WhatsApp" } } });
    expect((await post({ deposit: "WAIVE" })).status).toBe(403);
    expect((await post({ deposit: "PAID", paymentMethod: "CASH" })).status).toBe(403);
    expect(await db.appointment.count({ where: { customer: { name: "Clienta WhatsApp" } } })).toBe(before);
    staff.user = { ...staff.user, role: "RECEPTIONIST", technicianId: null };
  });
});
