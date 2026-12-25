import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  return { ...actual, requirePermission: vi.fn(async () => ({ id: "upgrade-owner", name: "Owner", email: "o@example.test", role: "OWNER" })) };
});

import { GET as notificationsGet } from "../../app/api/admin/notifications/route";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { processNotificationOutbox } from "../../lib/notifications/service";
import { getSalonSettings } from "../../lib/settings";

/**
 * BR-06: a database with 1.3.x data, upgraded to this release, still works.
 * Run by scripts/upgrade-check.sh (UPGRADE_CHECK=true) against a disposable database.
 */
describe("upgrade from 1.3.x data", () => {
  it("adds the new notification columns without touching existing rows", async () => {
    const rows = await db.notificationOutbox.findMany({ where: { id: { startsWith: "legacy-" } }, orderBy: { id: "asc" } });
    expect(rows.map((row) => [row.id, row.status, row.attempts, row.failureKind, row.lastAttemptAt])).toEqual([
      ["legacy-n1", "PENDING", 0, null, null],
      ["legacy-n2", "FAILED", 3, null, null],
      ["legacy-n3", "SENT", 1, null, null],
    ]);
  });

  it("existing appointments and payments render with correct payment guidance", async () => {
    const settings = await getSalonSettings();
    const load = (id: string) => db.appointment.findUniqueOrThrow({ where: { id }, include: appointmentInclude });
    const pending = publicAppointmentDto(await load("legacy-a1"), settings);
    expect(pending.paymentDueAt).not.toBeNull();
    expect(pending.paymentActions.manual).toBe(true);
    expect(pending.items).toHaveLength(1); // legacy single-service record without items
    const paid = publicAppointmentDto(await load("legacy-a2"), settings);
    expect(paid.status).toBe("CONFIRMED");
    expect(paid.paymentDueAt).toBeNull();
    expect(paid.paymentActions).toEqual({ canPay: false, canRetry: false, preparing: false, manual: false });
    const noDeadline = publicAppointmentDto(await load("legacy-a3"), settings);
    expect(noDeadline.paymentDueAt).toBeNull();
    expect(noDeadline.paymentActions.manual).toBe(true);
  });

  it("the staff log masks legacy rows and does not show their raw provider text", async () => {
    const response = await notificationsGet(new Request("http://localhost:3000/api/admin/notifications?limit=100"));
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toMatch(/ECONNREFUSED|3310000001|Recordatorio\\./);
    expect(text).toContain("Error registrado antes de esta versión");
  });

  it("pending and failed messages queued before the upgrade are delivered by the new worker", async () => {
    process.env.NOTIFICATION_PROVIDER = "console";
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    await processNotificationOutbox(20);
    const after = await db.notificationOutbox.findMany({ where: { id: { in: ["legacy-n1", "legacy-n2"] } }, orderBy: { id: "asc" } });
    expect(after.map((row) => row.status)).toEqual(["SENT", "SENT"]);
    expect(after.every((row) => row.lastAttemptAt)).toBe(true);
  });
});
