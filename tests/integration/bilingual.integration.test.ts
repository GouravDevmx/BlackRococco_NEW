import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAvailability } from "../../lib/booking/availability-service";
import { createBooking } from "../../lib/booking/booking-service";
import { db } from "../../lib/db";
import { enqueueAppointmentNotification } from "../../lib/notifications/service";
import { englishByName, localizeCatalog, localizeVisit, menuEnglish, translateJoinedNames } from "../../lib/menu-english";
import { publicCatalog } from "../../lib/public-catalog";
import { homeContent } from "../../lib/home-content";
import { createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/** 1.20: English menu names, the booking language and English messages. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-bilingual";
let catalog: TestCatalog;

async function bookOne(language: "es" | "en", phone: string) {
  const { plans } = await getAvailability({ date: catalog.date, services: [{ serviceId: catalog.serviceAId }], limit: 50 });
  const plan = plans[language === "en" ? 0 : 1];
  return createBooking({
    name: language === "en" ? "Grace Visitor" : "Ana Local",
    phone,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    items: plan.items.map(({ position, serviceId, technicianId, startAt }) => ({ position, serviceId, technicianId, startAt })),
    createdByStaffId: catalog.staffId,
    language,
  });
}

describeDb("1.20: the site in English", () => {
  beforeAll(async () => {
    process.env.NOTIFICATION_PROVIDER = "console";
    catalog = await createTestCatalog(prefix);
    const service = await db.service.findUniqueOrThrow({ where: { id: catalog.serviceAId } });
    await db.menuTranslation.upsert({
      where: { entityId: service.id },
      create: { entityId: service.id, kind: "service", name: "Test manicure EN", description: "English description" },
      update: { name: "Test manicure EN", description: "English description" },
    });
  });
  afterAll(async () => {
    await db.menuTranslation.deleteMany({ where: { entityId: { startsWith: `${prefix}-` } } });
    await resetTestScope(prefix);
  });

  it("shows English menu names on English pages and leaves Spanish alone", async () => {
    const raw = await publicCatalog();
    const english = await menuEnglish();
    const find = (catalogValue: typeof raw) => catalogValue.categories.flatMap((category) => [...category.services, ...category.subcategories.flatMap((sub) => sub.services)]).find((item) => item.id === catalog.serviceAId);
    expect(find(localizeCatalog(raw, "en", english))).toMatchObject({ name: "Test manicure EN", description: "English description" });
    expect(find(localizeCatalog(raw, "es", english))?.name).not.toBe("Test manicure EN");
    const byName = await englishByName(english);
    const spanish = find(raw)!.name;
    expect(translateJoinedNames(`${spanish} + Otro`, byName)).toBe("Test manicure EN + Otro");
  });

  it("saves the language she booked in and writes her messages in it", async () => {
    const english = await bookOne("en", "33 4444 1201");
    const spanish = await bookOne("es", "33 4444 1202");
    const saved = await db.appointment.findMany({ where: { reference: { in: [english.appointment.reference, spanish.appointment.reference] } }, include: { customer: true, technician: true } });
    const inEnglish = saved.find((item) => item.reference === english.appointment.reference)!;
    const inSpanish = saved.find((item) => item.reference === spanish.appointment.reference)!;
    expect(inEnglish.language).toBe("en");
    expect(inSpanish.language).toBe("es");

    const settings = await db.salonSettings.findUniqueOrThrow({ where: { id: "primary" } });
    process.env.APP_URL = process.env.APP_URL || "http://localhost:3100";
    const englishMessage = await enqueueAppointmentNotification("REMINDER", inEnglish, settings, { managementToken: "x".repeat(40) });
    const spanishMessage = await enqueueAppointmentNotification("REMINDER", inSpanish, settings, { managementToken: "y".repeat(40) });
    expect(englishMessage?.message).toMatch(/^Hi Grace, a reminder of your appointment/);
    expect(englishMessage?.message).toContain("Test manicure EN");
    expect(englishMessage?.message).toContain("/en/appointment/manage#");
    expect(spanishMessage?.message).toMatch(/^Hola Ana, te recordamos tu cita/);
    expect(spanishMessage?.message).not.toContain("/en/");
  });

  it("shows her visit with English names on the English pages", async () => {
    const visit = { service: { name: "x" }, items: [{ service: { id: catalog.serviceAId, name: "Nombre en español", bundleName: null, extras: [] } }] };
    expect((await localizeVisit(visit, "en")).items[0].service.name).toBe("Test manicure EN");
    expect((await localizeVisit(visit, "es")).items[0].service.name).toBe("Nombre en español");
  });

  it("keeps the home page content the salon saves, with defaults for the rest", async () => {
    const before = await db.salonSettings.findUniqueOrThrow({ where: { id: "primary" } });
    try {
      await db.salonSettings.update({ where: { id: "primary" }, data: { homeContent: { highlights: [{ value: "10+", label: { es: "años", en: "years" } }], sections: { steps: false } } } });
      const stored = await db.salonSettings.findUniqueOrThrow({ where: { id: "primary" } });
      const content = homeContent(stored.homeContent);
      expect(content.highlights).toEqual([{ value: "10+", label: { es: "años", en: "years" } }]);
      expect(content.sections.steps).toBe(false);
      expect(content.sections.reviews).toBe(true);
    } finally {
      await db.salonSettings.update({ where: { id: "primary" }, data: { homeContent: before.homeContent === null ? Prisma.DbNull : (before.homeContent as Prisma.InputJsonValue) } });
    }
  });
});
