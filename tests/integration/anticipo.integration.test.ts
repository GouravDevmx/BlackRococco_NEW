import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";

/**
 * 1.17 (GS, 27 Dec 23:40 and 23:49): the anticipo is one yes/no per client.
 * - paid once, it confirms every cita of hers, online or at the desk, with no new anticipo;
 * - it is never taken off the bill and never refunded (an on-time cancellation keeps it);
 * - staff untick it with a note after a no-show or a late cancellation; every change is recorded.
 * Plus the optional client profile and private before/after photos of each visit.
 */

const staff = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN", technicianId: null as string | null }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-anticipo-owner", name: "Paola Recepción", email: "it-anticipo-owner@example.test", role: staff.role, technicianId: staff.technicianId, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission(staff.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { POST as paymentPost } from "../../app/api/admin/appointments/payment/route";
import { PATCH as statusPatch } from "../../app/api/admin/appointments/status/route";
import { DELETE as photoDelete, GET as photoGet, POST as photoPost } from "../../app/api/admin/appointments/photos/route";
import { GET as customersGet, PATCH as customersPatch } from "../../app/api/admin/customers/route";
import { POST as holdsPost } from "../../app/api/public/holds/route";
import { cancelAppointmentForCustomer } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import type { BookingQuote } from "../../lib/booking/quote";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { getSalonSettings } from "../../lib/settings";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, setDepositRule, type TestCatalog } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-anticipo";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const PHONE = "+5233177";
const STORAGE = "https://storage.example.test";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
let catalog: TestCatalog;
let phoneSeq = 0;
let minute = 540;

function request(path: string, method: string, body: unknown, origin = ORIGIN) {
  return new Request(`${ORIGIN}${path}`, { method, headers: { "content-type": "application/json", origin, "user-agent": `vitest-${randomUUID()}` }, body: JSON.stringify(body) });
}
async function call<T = Record<string, unknown>>(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, body: (await result.json()) as T & { code?: string } };
}
function nextPhone() {
  phoneSeq += 1;
  return `${PHONE}${String(phoneSeq).padStart(5, "0")}`;
}
function nextStart(technicianId = catalog.technicianAId) {
  const start = minute;
  minute += 30;
  return { position: 0, serviceId: catalog.depositServiceId, technicianId, startAt: atLocal(catalog.date, start) };
}
/** A visit booked online: hold the time, then book with the total she saw. */
async function bookOnline(phone: string) {
  const item = nextStart();
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const items = [{ ...item, startAt: item.startAt.toISOString() }];
  const held = await holdsPost(request("/api/public/holds", "POST", { token, items }));
  if (held.status !== 201) throw new Error(`hold failed ${held.status} ${await held.text()}`);
  const { quote } = (await held.json()) as { quote: BookingQuote };
  const managementToken = `${randomUUID()}${randomUUID()}`;
  const created = await createBooking({ name: "Clienta Anticipo", phone, idempotencyKey: randomUUID(), managementToken, holdToken: token, expectedVisit: { items }, acceptedQuoteVersion: quote.version });
  return { ...(await load(created.appointment.reference)), managementToken, quote };
}
/** A visit entered by staff from the agenda. */
async function bookAtDesk(phone: string, waiveDeposit = false) {
  const created = await createBooking({ name: "Clienta Anticipo", phone, idempotencyKey: randomUUID(), managementToken: `${randomUUID()}${randomUUID()}`, items: [nextStart(catalog.technicianBId)], createdByStaffId: catalog.staffId, waiveDeposit });
  return load(created.appointment.reference);
}
function load(reference: string) {
  return db.appointment.findUniqueOrThrow({ where: { reference }, include: { payments: true, customer: true, statusHistory: true } });
}
const customerOf = (phone: string) => db.customer.findUniqueOrThrow({ where: { phoneE164: phone }, include: { anticipoEvents: { orderBy: { createdAt: "asc" } } } });
const pay = (id: string, method = "TRANSFER") => call(paymentPost(request("/api/admin/appointments/payment", "POST", { action: "CONFIRM", id, method })));

/** Supabase Storage stand-in. `missingBucket`: the first upload answers "Bucket not found". */
function storage(missingBucket = false) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  let missing = missingBucket;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? "GET", url, body: init.body });
    if (missing && url.includes("/storage/v1/object/client-photos/")) {
      missing = false;
      return new Response(JSON.stringify({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }), { status: 400 });
    }
    if (url.includes("/storage/v1/object/sign/")) {
      const { paths } = JSON.parse(String(init.body)) as { paths: string[] };
      return new Response(JSON.stringify(paths.map((path) => ({ path, signedURL: `/object/sign/client-photos/${path}?token=t`, error: null }))), { status: 200 });
    }
    return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
  }));
  Object.assign(process.env, { SUPABASE_URL: STORAGE, SUPABASE_SECRET_KEY: "sb_secret_test" });
  return calls;
}
function photoUpload(appointmentId: string, kind: string) {
  const form = new FormData();
  form.set("appointmentId", appointmentId);
  form.set("kind", kind);
  form.set("width", "1200");
  form.set("height", "1600");
  form.set("file", new File([JPEG], "foto.jpg", { type: "image/jpeg" }));
  return photoPost(new Request(`${ORIGIN}/api/admin/appointments/photos`, { method: "POST", headers: { origin: ORIGIN }, body: form }));
}

describeDb("1.17: the anticipo as one yes/no per client, her profile and visit photos", () => {
  beforeAll(async () => {
    Object.assign(process.env, { NOTIFICATION_PROVIDER: "console", NEXT_PUBLIC_APP_URL: ORIGIN });
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    catalog = await createTestCatalog(prefix);
    await db.staffUser.upsert({
      where: { id: "it-anticipo-owner" },
      create: { id: "it-anticipo-owner", name: "Paola Recepción", email: "it-anticipo-owner@example.test", passwordHash: "x", role: "OWNER", mustChangePassword: false },
      update: {},
    });
    await setDepositRule(20000);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    staff.role = "OWNER";
    staff.technicianId = null;
  });
  afterAll(async () => {
    await db.appointment.deleteMany({ where: { customer: { phoneE164: { startsWith: PHONE } } } });
    await db.customer.deleteMany({ where: { phoneE164: { startsWith: PHONE } } });
    await db.staffUser.deleteMany({ where: { id: "it-anticipo-owner" } });
    await resetTestScope(prefix);
  });

  it("the first cita asks for the anticipo; the booking shows the whole total at the salon", async () => {
    const phone = nextPhone();
    const first = await bookOnline(phone);
    expect(first.quote).toMatchObject({ depositCents: 20000, balanceCents: first.quote.totalCents });
    expect(first).toMatchObject({ status: "PENDING", paymentStatus: "PENDING", bookedDepositCents: 20000, coveredByAnticipo: false });
    expect(first.customer.anticipoPaid).toBe(false);
  });

  it("confirming her payment ticks her anticipo, records who and why, and confirms her other waiting citas", async () => {
    const phone = nextPhone();
    const first = await bookOnline(phone);
    const second = await bookOnline(phone); // booked before the transfer arrived: also waiting
    expect(second.status).toBe("PENDING");
    const paid = await pay(first.id);
    expect(paid.status).toBe(200);

    const customer = await customerOf(phone);
    expect(customer).toMatchObject({ anticipoPaid: true, anticipoCents: 20000 });
    expect(customer.anticipoEvents).toHaveLength(1);
    expect(customer.anticipoEvents[0]).toMatchObject({ paid: true, amountCents: 20000, reference: first.reference, actorLabel: "Paola Recepción", actorStaffId: "it-anticipo-owner" });
    expect(customer.anticipoEvents[0].note).toBe(`Recibido por transferencia (${first.reference}).`);

    const other = await load(second.reference);
    expect(other).toMatchObject({ status: "CONFIRMED", paymentStatus: "NOT_REQUIRED", coveredByAnticipo: true, bookedDepositCents: 0, paymentExpiresAt: null });
    expect(other.payments).toHaveLength(0);
    expect(other.statusHistory.some((entry) => entry.reason === "Confirmada con su anticipo.")).toBe(true);
    // She is told, with the usual confirmation.
    const message = await db.notificationOutbox.findFirst({ where: { appointmentId: second.id, type: "BOOKING_CONFIRMED" } });
    expect(message?.message).toContain("está confirmada");

    // Her next citas, online or at the desk, are confirmed at once with nothing to pay now.
    const third = await bookOnline(phone);
    expect(third).toMatchObject({ status: "CONFIRMED", paymentStatus: "NOT_REQUIRED", coveredByAnticipo: true, bookedDepositCents: 0 });
    expect(third.payments).toHaveLength(0);
    const view = publicAppointmentDto(await db.appointment.findUniqueOrThrow({ where: { id: third.id }, include: appointmentInclude }), await getSalonSettings());
    expect(view).toMatchObject({ status: "CONFIRMED", depositDue: false, coveredByAnticipo: true, totalDepositCents: 0 });
    const desk = await bookAtDesk(phone);
    expect(desk).toMatchObject({ status: "CONFIRMED", coveredByAnticipo: true });
  });

  it("an on-time cancellation keeps her anticipo; nothing is refunded", async () => {
    const phone = nextPhone();
    const first = await bookOnline(phone);
    await pay(first.id, "CASH");
    const cancelled = await cancelAppointmentForCustomer({ managementToken: first.managementToken, reason: "No puedo" });
    expect(cancelled.refundPending).toBe(false);
    const after = await load(first.reference);
    expect(after).toMatchObject({ status: "CANCELLED", paymentStatus: "PAID" });
    expect(after.payments[0].status).toBe("PAID");
    expect((await customerOf(phone)).anticipoPaid).toBe(true);
    // Staff cancelling another cita without ticking the box: it stays too.
    const next = await bookOnline(phone);
    const staffCancel = await call(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: next.id, status: "CANCELLED", reason: "Cambio de planes" })));
    expect(staffCancel.status).toBe(200);
    expect((await customerOf(phone)).anticipoPaid).toBe(true);
  });

  it("a no-show with the box ticked takes the anticipo away with its note; her next cita asks for one again", async () => {
    const phone = nextPhone();
    const first = await bookOnline(phone);
    await pay(first.id);
    const visit = await bookOnline(phone);
    expect(visit.status).toBe("CONFIRMED");

    // A note is required, and a specialist cannot take it away.
    const noNote = await call(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: visit.id, status: "NO_SHOW", removeAnticipo: true, anticipoNote: "" })));
    expect(noNote.body.code).toBe("ANTICIPO_NOTE_REQUIRED");
    expect((await load(visit.reference)).status).toBe("CONFIRMED"); // nothing changed
    staff.role = "TECHNICIAN";
    staff.technicianId = catalog.technicianAId;
    const tech = await call(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: visit.id, status: "NO_SHOW", removeAnticipo: true, anticipoNote: "No vino" })));
    expect(tech.status).toBe(403);
    staff.role = "RECEPTIONIST";
    staff.technicianId = null;

    const done = await call<{ appointment: { status: string; customer: { anticipoPaid: boolean } } }>(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: visit.id, status: "NO_SHOW", removeAnticipo: true, anticipoNote: "No asistió a su cita del 28 dic." })));
    expect(done.status).toBe(200);
    expect(done.body.appointment).toMatchObject({ status: "NO_SHOW", customer: { anticipoPaid: false } });
    const customer = await customerOf(phone);
    expect(customer.anticipoPaid).toBe(false);
    expect(customer.anticipoEvents.at(-1)).toMatchObject({ paid: false, note: "No asistió a su cita del 28 dic.", reference: visit.reference, actorLabel: "Paola Recepción" });

    const again = await bookOnline(phone);
    expect(again).toMatchObject({ status: "PENDING", paymentStatus: "PENDING", bookedDepositCents: 20000, coveredByAnticipo: false });
  });

  it("a late cancellation by staff can take the anticipo away too", async () => {
    const phone = nextPhone();
    const first = await bookOnline(phone);
    await pay(first.id);
    const visit = await bookOnline(phone);
    const result = await call(statusPatch(request("/api/admin/appointments/status", "PATCH", { id: visit.id, status: "CANCELLED", reason: "Avisó el mismo día", removeAnticipo: true, anticipoNote: "Canceló tarde su cita del 28 dic." })));
    expect(result.status).toBe(200);
    expect((await load(visit.reference)).status).toBe("CANCELLED");
    expect((await customerOf(phone)).anticipoPaid).toBe(false);
  });

  it("in Clientes staff tick or untick it by hand (unticking needs a note) and keep her optional profile", async () => {
    const phone = nextPhone();
    const waiting = await bookOnline(phone);
    const customer = await customerOf(phone);

    const untickWithoutNote = await call(customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, anticipo: { paid: false } })));
    expect(untickWithoutNote.body.code).toBe("ANTICIPO_NOTE_REQUIRED"); // unticking always says why
    const ticked = await call<{ confirmed: number; customer: { anticipoPaid: boolean; anticipoEvents: { note: string; paid: boolean }[] } }>(customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, anticipo: { paid: true, note: "Pagó en efectivo en el salón" } })));
    expect(ticked.status).toBe(200);
    expect(ticked.body.confirmed).toBe(1);
    expect(ticked.body.customer.anticipoPaid).toBe(true);
    expect(ticked.body.customer.anticipoEvents[0]).toMatchObject({ paid: true, note: "Pagó en efectivo en el salón" });
    expect((await load(waiting.reference))).toMatchObject({ status: "CONFIRMED", coveredByAnticipo: true });

    const noReason = await call(customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, anticipo: { paid: false, note: "  " } })));
    expect(noReason.body.code).toBe("ANTICIPO_NOTE_REQUIRED");
    staff.role = "TECHNICIAN";
    expect((await customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, anticipo: { paid: false, note: "x" } }))).status).toBe(403);
    staff.role = "OWNER";
    expect((await customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, favoriteDrink: "Café" }, "https://evil.example"))).status).toBe(403);

    const profile = await call<{ customer: Record<string, unknown> }>(customersPatch(request("/api/admin/customers", "PATCH", {
      id: customer.id, favoriteDrink: "Capuchino", nailShape: "Almendra", nailLength: "Media", favoriteColors: "Nude y rojo", styleNotes: "Diseños finos, nada de piedras", photoConsent: true,
    })));
    expect(profile.status).toBe(200);
    expect(profile.body.customer).toMatchObject({ favoriteDrink: "Capuchino", nailShape: "Almendra", nailLength: "Media", favoriteColors: "Nude y rojo", styleNotes: "Diseños finos, nada de piedras", photoConsent: true, anticipoPaid: true });
    // An empty field clears it; fields not sent stay.
    const cleared = await call<{ customer: Record<string, unknown> }>(customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, favoriteDrink: "" })));
    expect(cleared.body.customer).toMatchObject({ favoriteDrink: null, nailShape: "Almendra" });
    const tooLong = await call(customersPatch(request("/api/admin/customers", "PATCH", { id: customer.id, styleNotes: "x".repeat(601) })));
    expect(tooLong.status).toBe(400);

    const list = await call<{ customers: { id: string; anticipoPaid: boolean }[] }>(customersGet(new Request(`${ORIGIN}/api/admin/customers?search=${encodeURIComponent(phone.slice(-10))}`)));
    expect(list.body.customers.find((item) => item.id === customer.id)?.anticipoPaid).toBe(true);
  });

  it("before/after photos are private: stored in their own bucket (created when missing) and shown through expiring links", async () => {
    const phone = nextPhone();
    const visit = await bookAtDesk(phone, true);
    const calls = storage(true);
    const before = await call<{ photos: { kind: string; url: string }[] }>(photoUpload(visit.id, "BEFORE"));
    expect(before.status).toBe(201);
    // The bucket did not exist: it was created private, then the photo went in.
    const created = calls.find((entry) => entry.url === `${STORAGE}/storage/v1/bucket`);
    expect(created && JSON.parse(String(created.body))).toMatchObject({ id: "client-photos", public: false });
    expect(calls.filter((entry) => entry.url.startsWith(`${STORAGE}/storage/v1/object/client-photos/customers/`))).toHaveLength(2);
    expect(before.body.photos).toHaveLength(1);
    expect(before.body.photos[0].url).toMatch(new RegExp(`^${STORAGE}/storage/v1/object/sign/client-photos/customers/[^/]+/${visit.id}/[0-9a-f-]+\\.jpg\\?token=t$`));
    expect(before.body.photos[0].url).not.toContain("/public/");

    expect((await photoUpload(visit.id, "AFTER")).status).toBe(201);
    expect((await photoUpload(visit.id, "SIDE")).status).toBe(400);
    const listed = await call<{ photos: { id: string; kind: string }[] }>(photoGet(new Request(`${ORIGIN}/api/admin/appointments/photos?appointmentId=${visit.id}`)));
    expect(listed.body.photos.map((photo) => photo.kind)).toEqual(["BEFORE", "AFTER"]);

    // They are kept with her history in Clientes.
    const detail = await call<{ customer: { appointments: { id: string; photos: { kind: string; url: string }[] }[] } }>(customersGet(new Request(`${ORIGIN}/api/admin/customers?id=${visit.customerId}`)));
    expect(detail.body.customer.appointments.find((item) => item.id === visit.id)?.photos.map((photo) => photo.kind)).toEqual(["BEFORE", "AFTER"]);

    // A specialist only sees and changes photos of her own visits.
    staff.role = "TECHNICIAN";
    staff.technicianId = catalog.technicianAId; // the visit is with technician B
    expect((await photoGet(new Request(`${ORIGIN}/api/admin/appointments/photos?appointmentId=${visit.id}`))).status).toBe(403);
    expect((await photoUpload(visit.id, "AFTER")).status).toBe(403);
    staff.technicianId = catalog.technicianBId;
    expect((await photoGet(new Request(`${ORIGIN}/api/admin/appointments/photos?appointmentId=${visit.id}`))).status).toBe(200);
    staff.role = "OWNER";
    staff.technicianId = null;

    const removed = await call<{ photos: unknown[] }>(photoDelete(request("/api/admin/appointments/photos", "DELETE", { id: listed.body.photos[0].id })));
    expect(removed.body.photos).toHaveLength(1);
    expect(calls.at(-2)).toMatchObject({ method: "DELETE", url: `${STORAGE}/storage/v1/object/client-photos` });

    // At most eight per visit.
    for (let index = 0; index < 7; index += 1) expect((await photoUpload(visit.id, "AFTER")).status).toBe(201);
    expect((await call(photoUpload(visit.id, "AFTER"))).body.code).toBe("VISIT_PHOTOS_FULL");
  });

  it("without the storage key photos are refused clearly", async () => {
    const visit = await bookAtDesk(nextPhone(), true);
    const refused = await call(photoUpload(visit.id, "BEFORE"));
    expect(refused).toMatchObject({ status: 503, body: { code: "PHOTO_STORAGE_NOT_CONFIGURED" } });
    const listed = await call<{ photoStorageReady: boolean; photos: unknown[] }>(photoGet(new Request(`${ORIGIN}/api/admin/appointments/photos?appointmentId=${visit.id}`)));
    expect(listed.body).toMatchObject({ photoStorageReady: false, photos: [] });
  });
});
