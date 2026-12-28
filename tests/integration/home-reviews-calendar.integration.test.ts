import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";

/**
 * 1.18 (GS, 28 Dec 12:39):
 * - the home page photos and text are edited in Admin (Página de inicio), with the Google rating;
 * - clients leave reviews (home page, or verified from their own cita after the visit) that wait
 *   for the salon to publish them;
 * - confirmed citas go to the salon's Google Calendar automatically, move when they move and
 *   disappear when cancelled.
 */
const staff = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN" }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-home-owner", name: "Rebeca", email: "it-home-owner@example.test", role: staff.role, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission(staff.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { POST as reviewPost } from "../../app/api/public/reviews/route";
import { DELETE as adminReviewDelete, GET as adminReviewsGet, PATCH as adminReviewPatch } from "../../app/api/admin/reviews/route";
import { GET as settingsGet, PATCH as settingsPatch } from "../../app/api/admin/settings/route";
import { DELETE as homePhotoDelete, POST as homePhotoPost } from "../../app/api/admin/settings/photo/route";
import { PATCH as statusPatch } from "../../app/api/admin/appointments/status/route";
import { createBooking } from "../../lib/booking/booking-service";
import { syncCalendar } from "../../lib/calendar-sync";
import { forgetGoogleToken } from "../../lib/google-calendar";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { cleanReviewText, looksLikeSpam, publicName, publishedReviews } from "../../lib/reviews";
import { forgetSalonSettings, getSalonSettings } from "../../lib/settings";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, setDepositRule, type TestCatalog } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-home";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const PHONE = "+5233188";
const STORAGE = "https://storage.example.test";
const GOOGLE = "https://google.example.test";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
let catalog: TestCatalog;
let phoneSeq = 0;
let minute = 540;

function request(path: string, method: string, body: unknown, origin = ORIGIN) {
  return new Request(`${ORIGIN}${path}`, { method, headers: { "content-type": "application/json", origin, "user-agent": `vitest-${randomUUID()}` }, body: JSON.stringify(body) });
}
async function call<T = Record<string, unknown>>(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, body: (await result.json()) as T & { code?: string; error?: string } };
}
function nextPhone() {
  phoneSeq += 1;
  return `${PHONE}${String(phoneSeq).padStart(5, "0")}`;
}
async function bookAtDesk() {
  const start = minute;
  minute += 150;
  const managementToken = `${randomUUID()}${randomUUID()}`;
  const created = await createBooking({
    name: "Ana María López",
    phone: nextPhone(),
    idempotencyKey: randomUUID(),
    managementToken,
    items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, start) }],
    createdByStaffId: catalog.staffId,
    waiveDeposit: true,
  });
  const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
  return { ...appointment, managementToken };
}

/** Google Calendar stand-in: answers the token, calendar and event calls, and records them. */
function google(options: { failWith?: number; missingEvent?: boolean } = {}) {
  const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
  let next = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ method, url, body });
    if (url === `${GOOGLE}/token`) return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), { status: 200 });
    if (options.failWith) return new Response(JSON.stringify({ error: { message: "nope", errors: [{ reason: "forbidden" }] } }), { status: options.failWith });
    if (method === "PUT" && options.missingEvent) return new Response(JSON.stringify({ error: { message: "Not Found" } }), { status: 404 });
    if (method === "POST" && url.endsWith("/events")) { next += 1; return new Response(JSON.stringify({ id: `evt${next}` }), { status: 200 }); }
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (method === "GET") return new Response(JSON.stringify({ summary: "Black Rococó", timeZone: "America/Mexico_City" }), { status: 200 });
    return new Response(JSON.stringify({ id: "evt-updated" }), { status: 200 });
  }));
  return calls;
}

describeDb("1.18: home page settings, reviews and the salon's Google Calendar", () => {
  let savedCalendar: string | null = null;
  beforeAll(async () => {
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: ORIGIN });
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    catalog = await createTestCatalog(prefix);
    await setDepositRule(0);
    await db.staffUser.upsert({
      where: { id: "it-home-owner" },
      create: { id: "it-home-owner", name: "Rebeca", email: "it-home-owner@example.test", passwordHash: "x", role: "OWNER", mustChangePassword: false },
      update: {},
    });
    savedCalendar = (await getSalonSettings(undefined, { fresh: true })).googleCalendarId;
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    Object.assign(process.env, {
      GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "reservas@black-rococo.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }),
      GOOGLE_OAUTH_TOKEN_URL: `${GOOGLE}/token`,
      GOOGLE_CALENDAR_API_BASE: `${GOOGLE}/calendar/v3`,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetGoogleToken();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    staff.role = "OWNER";
  });
  afterAll(async () => {
    await db.review.deleteMany({ where: { OR: [{ customer: { phoneE164: { startsWith: PHONE } } }, { name: { startsWith: "Prueba" } }] } });
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: PHONE } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: PHONE } } });
    await db.salonSettings.update({ where: { id: "primary" }, data: { googleCalendarId: savedCalendar, reviewsOpen: true, heroPhotoPath: null, heroPhotoWidth: null, heroPhotoHeight: null } });
    forgetSalonSettings();
    await db.staffUser.deleteMany({ where: { id: "it-home-owner" } });
    for (const key of ["GOOGLE_SERVICE_ACCOUNT_JSON", "GOOGLE_OAUTH_TOKEN_URL", "GOOGLE_CALENDAR_API_BASE"]) delete process.env[key];
    await resetTestScope(prefix);
  });

  it("only a first name and an initial are kept, and links are refused", () => {
    expect(publicName("ana  maría lópez")).toBe("Ana L.");
    expect(publicName("PAOLA")).toBe("Paola");
    expect(publicName("  ")).toBe("");
    expect(cleanReviewText("Me encantó\r\n\r\n\r\n\r\n   muy   bien  ")).toBe("Me encantó\n\nmuy bien");
    expect(looksLikeSpam("visita www.oferta.xyz")).toBe(true);
    expect(looksLikeSpam("escríbeme a ana@correo.com")).toBe(true);
    expect(looksLikeSpam("La manicura rusa quedó perfecta, 10/10")).toBe(false);
  });

  it("a review from the home page waits for the salon; publishing shows it with a reply", async () => {
    const sent = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Fernanda Ruiz", rating: 5, text: "Excelente atención, muy limpio todo.", service: "Manicura rusa" })));
    expect(sent.status).toBe(201);
    const stored = await db.review.findFirstOrThrow({ where: { name: "Prueba R." } });
    expect(stored).toMatchObject({ status: "PENDING", rating: 5, verified: false, serviceName: "Manicura rusa", publishedAt: null });
    expect((await publishedReviews()).reviews.some((review) => review.id === stored.id)).toBe(false);

    const list = await call<{ reviews: { id: string }[]; pending: number }>(adminReviewsGet(request("/api/admin/reviews", "GET", undefined)));
    expect(list.body.pending).toBeGreaterThanOrEqual(1);
    const published = await call(adminReviewPatch(request("/api/admin/reviews", "PATCH", { id: stored.id, status: "PUBLISHED", reply: "¡Gracias, Fernanda!" })));
    expect(published.status).toBe(200);
    const shown = (await publishedReviews()).reviews.find((review) => review.id === stored.id);
    expect(shown).toMatchObject({ name: "Prueba R.", reply: "¡Gracias, Fernanda!", verified: false });

    // Hidden again, it leaves the page; deleted, it is gone.
    await call(adminReviewPatch(request("/api/admin/reviews", "PATCH", { id: stored.id, status: "HIDDEN" })));
    expect((await publishedReviews()).reviews.some((review) => review.id === stored.id)).toBe(false);
    await call(adminReviewDelete(request("/api/admin/reviews", "DELETE", { id: stored.id })));
    expect(await db.review.count({ where: { id: stored.id } })).toBe(0);
  });

  it("robots, links, missing stars and closed reviews are turned away; specialists cannot moderate", async () => {
    const before = await db.review.count();
    const robot = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Bot", rating: 5, text: "Texto de un robot que llena todo.", website: "http://spam" })));
    expect(robot.status).toBe(201);
    expect(await db.review.count()).toBe(before);
    const link = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Link", rating: 4, text: "Visita https://spam.example para más" })));
    expect(link.body.code).toBe("REVIEW_HAS_LINKS");
    const noStars = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Sin", rating: 0, text: "Me gustó mucho el servicio." })));
    expect(noStars.status).toBe(400);
    const otherSite = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Otro", rating: 5, text: "Me gustó mucho el servicio." }, "https://evil.example")));
    expect(otherSite.status).toBe(403);

    await db.salonSettings.update({ where: { id: "primary" }, data: { reviewsOpen: false } });
    forgetSalonSettings();
    const closed = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Prueba Cerrado", rating: 5, text: "Me gustó mucho el servicio." })));
    expect(closed.body.code).toBe("REVIEWS_CLOSED");
    await db.salonSettings.update({ where: { id: "primary" }, data: { reviewsOpen: true } });
    forgetSalonSettings();

    staff.role = "TECHNICIAN";
    expect((await call(adminReviewsGet(request("/api/admin/reviews", "GET", undefined)))).status).toBe(403);
    staff.role = "RECEPTIONIST";
    expect((await call(adminReviewPatch(request("/api/admin/reviews", "PATCH", { id: "x", status: "PUBLISHED" })))).status).toBe(403);
  });

  it("from her own cita page, a review is verified and allowed once, only after the visit", async () => {
    const cita = await bookAtDesk();
    const early = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Ana", rating: 5, text: "Todavía no voy pero seguro está increíble.", managementToken: cita.managementToken })));
    expect(early.body.code).toBe("REVIEW_BEFORE_VISIT");

    await db.appointment.update({ where: { id: cita.id }, data: { status: "COMPLETED" } });
    const view = publicAppointmentDto(await db.appointment.findUniqueOrThrow({ where: { id: cita.id }, include: appointmentInclude }), await getSalonSettings(undefined, { fresh: true }));
    expect(view.canReview).toBe(true);

    const sent = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Ana María López", rating: 5, text: "La manicura rusa quedó perfecta.", service: "Otra cosa", managementToken: cita.managementToken })));
    expect(sent.status).toBe(201);
    const stored = await db.review.findUniqueOrThrow({ where: { appointmentId: cita.id } });
    expect(stored).toMatchObject({ name: "Ana L.", verified: true, customerId: cita.customerId, serviceName: cita.bookedServiceName });
    const again = await call(reviewPost(request("/api/public/reviews", "POST", { name: "Ana", rating: 4, text: "Otra reseña de la misma cita.", managementToken: cita.managementToken })));
    expect(again.body.code).toBe("REVIEW_ALREADY_LEFT");
    const after = publicAppointmentDto(await db.appointment.findUniqueOrThrow({ where: { id: cita.id }, include: appointmentInclude }), await getSalonSettings());
    expect(after.canReview).toBe(false);
  });

  it("the home page text, Google link and calendar e-mail are saved; wrong links are refused", async () => {
    const current = (await call<{ settings: Record<string, unknown> }>(settingsGet(request("/api/admin/settings", "GET", undefined)))).body.settings;
    const ok = await call<{ settings: Record<string, unknown> }>(settingsPatch(request("/api/admin/settings", "PATCH", {
      ...current,
      heroTitle: "Manicura rusa en Zapopan",
      heroSubtitle: "",
      googleReviewsUrl: "https://www.google.com/maps/place/?q=place_id:ChIJSY11cUCvKIQRM3uzYs56hI0",
      googleRating: 4.94,
      googleReviewCount: 23,
      googleCalendarId: "blackrococo@gmail.com",
    })));
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({ heroTitle: "Manicura rusa en Zapopan", heroSubtitle: null, googleRating: 4.9, googleReviewCount: 23, googleCalendarId: "blackrococo@gmail.com", heroPhotoUrl: null });
    expect(ok.body.settings).not.toHaveProperty("heroPhotoPath");

    const notGoogle = await call(settingsPatch(request("/api/admin/settings", "PATCH", { ...current, googleReviewsUrl: "https://reviews.example.com/black" })));
    expect(notGoogle.body.code).toBe("INVALID_GOOGLE_LINK");
    const badCalendar = await call(settingsPatch(request("/api/admin/settings", "PATCH", { ...current, googleCalendarId: "mi calendario" })));
    expect(badCalendar.body.code).toBe("INVALID_CALENDAR_ID");

    // 1.19: the announcement and the Instagram count.
    const announced = await call<{ settings: Record<string, unknown> }>(settingsPatch(request("/api/admin/settings", "PATCH", { ...current, announcementText: "Agenda de enero abierta", announcementLink: "/booking", announcementUntil: "2027-01-31", instagramFollowers: 4200 })));
    expect(announced.body.settings).toMatchObject({ announcementText: "Agenda de enero abierta", announcementLink: "/booking", announcementUntil: "2027-01-31", instagramFollowers: 4200 });
    const badLink = await call(settingsPatch(request("/api/admin/settings", "PATCH", { ...current, announcementText: "Hola", announcementLink: "javascript:alert(1)" })));
    expect(badLink.body.code).toBe("INVALID_ANNOUNCEMENT_LINK");
    const badDate = await call(settingsPatch(request("/api/admin/settings", "PATCH", { ...current, announcementUntil: "31/01/2027" })));
    expect(badDate.status).toBe(400);
    await db.salonSettings.update({ where: { id: "primary" }, data: { announcementText: null, announcementLink: null, announcementUntil: null, instagramFollowers: null } });
    await db.salonSettings.update({ where: { id: "primary" }, data: { heroTitle: null, googleReviewsUrl: null, googleRating: null, googleReviewCount: null } });
    forgetSalonSettings();
  });

  it("the main photo is uploaded and replaced from Página de inicio; a specialist cannot", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => { calls.push(`${init.method} ${url}`); return new Response(JSON.stringify({ Key: "ok" }), { status: 200 }); }));
    Object.assign(process.env, { SUPABASE_URL: STORAGE, SUPABASE_SECRET_KEY: "sb_secret_test" });
    const upload = (slot: string) => {
      const form = new FormData();
      form.set("slot", slot); form.set("width", "1600"); form.set("height", "1067");
      form.set("file", new File([JPEG], "foto.jpg", { type: "image/jpeg" }));
      return homePhotoPost(new Request(`${ORIGIN}/api/admin/settings/photo`, { method: "POST", headers: { origin: ORIGIN }, body: form }));
    };
    const first = await call<{ url: string }>(upload("hero"));
    expect(first.status).toBe(201);
    const saved = await getSalonSettings(undefined, { fresh: true });
    expect(saved.heroPhotoPath).toMatch(/^home\/hero\/.+\.jpg$/);
    expect(saved).toMatchObject({ heroPhotoWidth: 1600, heroPhotoHeight: 1067 });
    const second = await call(upload("hero"));
    expect(second.status).toBe(201);
    expect(calls.some((line) => line.startsWith("DELETE"))).toBe(true); // the old file is removed
    expect((await call(upload("cover"))).body.code).toBe("INVALID_PHOTO_SLOT");
    await call(homePhotoDelete(request("/api/admin/settings/photo", "DELETE", { slot: "hero" })));
    expect((await getSalonSettings(undefined, { fresh: true })).heroPhotoPath).toBeNull();
    staff.role = "TECHNICIAN";
    expect((await call(upload("hero"))).status).toBe(403);
  });

  it("a confirmed cita is added to Google Calendar, moved when it moves and removed when cancelled", async () => {
    await db.salonSettings.update({ where: { id: "primary" }, data: { googleCalendarId: "blackrococo@gmail.com" } });
    forgetSalonSettings();
    // Older test citas are not this test's business.
    await db.$executeRaw`UPDATE "Appointment" SET "calendarSyncedVersion" = "calendarVersion"`;
    const cita = await bookAtDesk();
    expect(cita.status).toBe("CONFIRMED");
    expect(cita.calendarVersion).toBeGreaterThan(cita.calendarSyncedVersion);

    let calls = google();
    const first = await syncCalendar();
    expect(first).toMatchObject({ connected: true, synced: 1, failed: 0 });
    const insert = calls.find((entry) => entry.method === "POST" && entry.url.endsWith("/events"));
    expect(insert?.url).toBe(`${GOOGLE}/calendar/v3/calendars/blackrococo%40gmail.com/events`);
    expect(insert?.body).toMatchObject({ summary: expect.stringContaining("· Ana L. ("), start: { dateTime: cita.startAt.toISOString(), timeZone: expect.any(String) } });
    expect(String(insert?.body?.description)).toContain(`Referencia: ${cita.reference}`);
    expect(String(insert?.body?.description)).toContain("Teléfono: +52");
    let row = await db.appointment.findUniqueOrThrow({ where: { id: cita.id } });
    expect(row).toMatchObject({ googleEventId: "evt1", calendarSyncError: null });
    expect(row.calendarSyncedVersion).toBe(row.calendarVersion);
    expect(await syncCalendar()).toMatchObject({ synced: 0 }); // nothing changed, nothing sent

    // Moved by an hour (the database raises the version itself).
    const later = new Date(row.startAt.getTime() + 60 * 60_000);
    await db.appointment.update({ where: { id: cita.id }, data: { startAt: later, endAt: new Date(row.endAt.getTime() + 60 * 60_000) } });
    row = await db.appointment.findUniqueOrThrow({ where: { id: cita.id } });
    expect(row.calendarVersion).toBeGreaterThan(row.calendarSyncedVersion);
    vi.unstubAllGlobals();
    calls = google();
    await syncCalendar();
    const put = calls.find((entry) => entry.method === "PUT");
    expect(put?.url).toContain("/events/evt1");
    expect(put?.body).toMatchObject({ start: { dateTime: later.toISOString() } });

    // A change to its services also counts.
    const before = (await db.appointment.findUniqueOrThrow({ where: { id: cita.id } })).calendarVersion;
    await db.appointmentItem.updateMany({ where: { appointmentId: cita.id }, data: { endAt: new Date(later.getTime() + 75 * 60_000) } });
    expect((await db.appointment.findUniqueOrThrow({ where: { id: cita.id } })).calendarVersion).toBe(before + 1);

    // Cancelled from the agenda: the event goes away.
    vi.unstubAllGlobals();
    calls = google();
    const cancelled = await call(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: cita.id, status: "CANCELLED", reason: "La clienta avisó" })));
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    await syncCalendar();
    expect(calls.some((entry) => entry.method === "DELETE" && entry.url.endsWith("/events/evt1"))).toBe(true);
    row = await db.appointment.findUniqueOrThrow({ where: { id: cita.id } });
    expect(row.googleEventId).toBeNull();
    expect(row.calendarSyncedVersion).toBe(row.calendarVersion);
  });

  it("a cita waiting for its anticipo has no event; an event deleted by hand is put back; Google errors wait and retry", async () => {
    await db.salonSettings.update({ where: { id: "primary" }, data: { googleCalendarId: "blackrococo@gmail.com" } });
    forgetSalonSettings();
    await db.$executeRaw`UPDATE "Appointment" SET "calendarSyncedVersion" = "calendarVersion"`;
    const waiting = await bookAtDesk();
    await db.appointment.update({ where: { id: waiting.id }, data: { status: "PENDING" } });
    let calls = google();
    await syncCalendar();
    expect(calls.filter((entry) => entry.url.includes("/events"))).toHaveLength(0);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: waiting.id } })).googleEventId).toBeNull();

    // Confirmed later: added then.
    await db.appointment.update({ where: { id: waiting.id }, data: { status: "CONFIRMED" } });
    await syncCalendar();
    expect((await db.appointment.findUniqueOrThrow({ where: { id: waiting.id } })).googleEventId).toBe("evt1");

    // Someone deleted it in Google Calendar, then the cita changed: it is created again.
    await db.appointment.update({ where: { id: waiting.id }, data: { notes: "Trae su diseño" } });
    vi.unstubAllGlobals();
    calls = google({ missingEvent: true });
    await syncCalendar();
    expect(calls.some((entry) => entry.method === "POST" && entry.url.endsWith("/events"))).toBe(true);
    expect(String(calls.find((entry) => entry.method === "POST" && entry.url.endsWith("/events"))?.body?.description)).toContain("Notas: Trae su diseño");

    // The calendar was unshared: the error is kept for Configuración and the cita waits before retrying.
    await db.appointment.update({ where: { id: waiting.id }, data: { notes: "Cambio" } });
    vi.unstubAllGlobals();
    google({ failWith: 403 });
    expect(await syncCalendar()).toMatchObject({ failed: 1 });
    const failed = await db.appointment.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(failed.calendarSyncError).toContain("Hacer cambios en eventos");
    expect(failed.calendarSyncAttempts).toBe(1);
    expect(failed.calendarNextTryAt?.getTime()).toBeGreaterThan(Date.now());
    expect(await syncCalendar()).toMatchObject({ synced: 0, failed: 0 }); // not due yet

    // Without the key or the calendar e-mail, nothing is sent at all.
    await db.salonSettings.update({ where: { id: "primary" }, data: { googleCalendarId: null } });
    forgetSalonSettings();
    expect(await syncCalendar()).toMatchObject({ connected: false });
  });
});
