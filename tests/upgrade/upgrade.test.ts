import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { processNotificationOutbox } from "../../lib/notifications/service";
import { publicCatalog } from "../../lib/public-catalog";
import { getSalonSettings } from "../../lib/settings";

/**
 * A database with 1.4.x data, upgraded through 1.5 to this release, still works.
 * Run by scripts/upgrade-check.sh (UPGRADE_CHECK=true) against a disposable database.
 */
describe("upgrade from 1.4.x data", () => {
  it("existing services sit in 'Servicios', each old category is now a subcategory of the separate list, and clients still see them", async () => {
    const categories = await db.serviceCategory.findMany({ include: { services: { select: { id: true } } } });
    expect(categories.map((category) => [category.name, category.parentId, category.services.map((service) => service.id).sort()])).toEqual([
      ["Servicios", null, ["legacy-s1", "legacy-s2", "legacy-s3"]],
    ]);
    const subs = await db.serviceSubcategory.findMany({ orderBy: { sortOrder: "asc" }, include: { services: { orderBy: { id: "asc" } } } });
    expect(subs.map((sub) => [sub.name, sub.services.map((service) => service.id)])).toEqual([
      ["Manicura Rusa", ["legacy-s1", "legacy-s2"]],
      ["Pedicura", ["legacy-s3"]],
    ]);
    const catalog = await publicCatalog();
    expect(catalog.categories[0].subcategories.flatMap((sub) => sub.services.map((service) => service.id))).toEqual(["legacy-s1", "legacy-s2", "legacy-s3"]);
    expect(catalog.technicians.map((technician) => technician.name)).toEqual(["Mariana"]);
  });

  it("payments keep their money facts: pending has no method yet, online becomes card, cash stays cash", async () => {
    const payments = await db.payment.findMany({ where: { id: { startsWith: "legacy-p" } }, orderBy: { id: "asc" } });
    expect(payments.map((payment) => [payment.id, payment.method, payment.status, payment.amountCents])).toEqual([
      ["legacy-p1", null, "PENDING", 15000],
      ["legacy-p2", "CARD", "PAID", 15000],
      ["legacy-p3", "CASH", "PAID", 15000],
    ]);
  });

  it("existing appointments render with the right deposit guidance", async () => {
    const settings = await getSalonSettings();
    const load = (id: string) => db.appointment.findUniqueOrThrow({ where: { id }, include: appointmentInclude });
    const pending = publicAppointmentDto(await load("legacy-a1"), settings);
    expect(pending).toMatchObject({ status: "PENDING", depositDue: true });
    expect(pending.paymentDueAt).not.toBeNull();
    const paid = publicAppointmentDto(await load("legacy-a2"), settings);
    expect(paid).toMatchObject({ status: "CONFIRMED", depositDue: false, paymentDueAt: null });
    expect(paid.items).toHaveLength(1);
  });

  it("the client, her allergy note and the settings survive; messages of removed features are gone", async () => {
    expect(await db.customer.findUniqueOrThrow({ where: { id: "legacy-c1" } })).toMatchObject({ name: "Clienta Antigua", allergies: "Látex" });
    expect(await getSalonSettings()).toMatchObject({ name: "Black Rococó", manualPaymentInstructions: "Transferencia a la cuenta del estudio." });
    const rows = await db.notificationOutbox.findMany({ where: { id: { startsWith: "legacy-" } }, orderBy: { id: "asc" } });
    expect(rows.map((row) => [row.id, row.status])).toEqual([["legacy-n1", "PENDING"], ["legacy-n2", "FAILED"], ["legacy-n3", "SENT"]]);
  });

  it("new tables are closed to the public Supabase API", async () => {
    const tables = await db.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
      SELECT relname::text AS relname, relrowsecurity FROM pg_class WHERE relname IN ('GalleryPhoto', 'ServiceBundle', 'ServiceBundleItem', 'ServiceCategory', 'ServicePhoto', 'ServiceSubcategory') ORDER BY relname`;
    expect(tables).toEqual(["GalleryPhoto", "ServiceBundle", "ServiceBundleItem", "ServiceCategory", "ServicePhoto", "ServiceSubcategory"].map((relname) => ({ relname, relrowsecurity: true })));
  });

  it("1.7 turns the old per-service deposits into one salon rule (the average share, rounded to 5 %) and starts with no bundles", async () => {
    // Only "Manicura rusa" asked a deposit: $150 of $450 = 33 % -> 35 %.
    expect(await getSalonSettings()).toMatchObject({ depositMode: "PERCENT", depositPercent: 35, depositFixedCents: 0 });
    expect(await db.serviceBundle.count()).toBe(0);
  });

  it("1.6 adds an empty gallery and an empty Instagram setting", async () => {
    expect(await db.galleryPhoto.count()).toBe(0);
    expect((await getSalonSettings()).instagram).toBeNull();
  });

  it("a pending message queued before the upgrade is delivered by the new worker", async () => {
    process.env.NOTIFICATION_PROVIDER = "console";
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    await processNotificationOutbox(20);
    expect((await db.notificationOutbox.findUniqueOrThrow({ where: { id: "legacy-n1" } })).status).toBe("SENT");
  });
});
