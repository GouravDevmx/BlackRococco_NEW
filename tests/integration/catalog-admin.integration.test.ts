import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hasPermission, type Permission } from "../../lib/permissions";
import { createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

const staff = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN" }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const user = () => ({ id: "it-catalog-staff", name: "Staff", email: "s@example.test", role: staff.role, technicianId: null, mustChangePassword: false });
  return {
    ...actual,
    requireStaff: vi.fn(async () => user()),
    requirePermission: vi.fn(async (permission: Permission) => {
      if (!hasPermission(staff.role, permission)) throw new AppError("Sin permiso.", 403, "FORBIDDEN");
      return user();
    }),
  };
});

import { DELETE as galleryDelete, GET as galleryGet, PATCH as galleryPatch, POST as galleryPost } from "../../app/api/admin/gallery/route";
import { DELETE as categoryDelete, GET as categoryGet, PATCH as categoryPatch, POST as categoryPost } from "../../app/api/admin/categories/route";
import { DELETE as photoDelete, PATCH as photoPatch, POST as photoPost } from "../../app/api/admin/services/photos/route";
import { DELETE as serviceDelete, GET as serviceGet, POST as servicePost } from "../../app/api/admin/services/route";
import { publicCatalog, publicGallery } from "../../lib/public-catalog";

/** The owner builds the menu: categories → subcategories → services with up to six photos. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-catalog";
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const STORAGE = "https://storage.example.test";
let catalog: TestCatalog;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function json(method: string, body: unknown, origin = ORIGIN) {
  return new Request(`${ORIGIN}/api/admin/test`, { method, headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
}
async function call<T = Record<string, unknown>>(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, body: (await result.json()) as T & { code?: string } };
}
function photoForm(bytes: Uint8Array<ArrayBuffer> = JPEG, name = "foto.jpg") {
  const form = new FormData();
  form.set("width", "1600");
  form.set("height", "1200");
  form.set("file", new File([bytes], name, { type: "image/jpeg" }));
  return form;
}
function upload(serviceId: string, bytes: Uint8Array<ArrayBuffer> = JPEG, name = "foto.jpg") {
  const form = photoForm(bytes, name);
  form.set("serviceId", serviceId);
  return photoPost(new Request(`${ORIGIN}/api/admin/services/photos`, { method: "POST", headers: { origin: ORIGIN }, body: form }));
}
const galleryUpload = () => galleryPost(new Request(`${ORIGIN}/api/admin/gallery`, { method: "POST", headers: { origin: ORIGIN }, body: photoForm() }));
/** Supabase Storage stand-in: records every request the app makes to it. */
function storage() {
  const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? "GET", url, headers: init.headers as Record<string, string>, body: init.body });
    return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
  }));
  Object.assign(process.env, { SUPABASE_URL: STORAGE, SUPABASE_SECRET_KEY: "sb_secret_test" });
  return calls;
}

describeDb("catalog admin: categories, services and photos", () => {
  let topId: string;
  let subId: string;
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    staff.role = "OWNER";
  });
  afterAll(async () => {
    await db.galleryPhoto.deleteMany({ where: { path: { startsWith: "gallery/" } } });
    await db.service.deleteMany({ where: { name: { startsWith: "IT Cat " } } });
    await db.serviceCategory.deleteMany({ where: { name: { startsWith: "IT Cat " }, parentId: { not: null } } });
    await db.serviceCategory.deleteMany({ where: { name: { startsWith: "IT Cat " } } });
    await resetTestScope(prefix);
  });

  it("builds two levels only: a category, a subcategory inside it, and nothing deeper", async () => {
    const top = await call<{ category: { id: string } }>(categoryPost(json("POST", { name: "IT Cat Manos" })));
    expect(top.status).toBe(201);
    topId = top.body.category.id;
    const sub = await call<{ category: { id: string; parentId: string } }>(categoryPost(json("POST", { name: "IT Cat Gelish", parentId: topId })));
    expect(sub.status).toBe(201);
    subId = sub.body.category.id;
    expect(sub.body.category.parentId).toBe(topId);
    expect((await call(categoryPost(json("POST", { name: "IT Cat Profunda", parentId: subId })))).body.code).toBe("INVALID_PARENT_CATEGORY");
    expect((await call(categoryPost(json("POST", { name: "X" })))).status).toBe(400);
    expect((await call(categoryPost(json("POST", { name: "IT Cat Otra" }, "https://evil.example")))).status).toBe(403);
    const list = await call<{ categories: { id: string }[] }>(categoryGet(new Request(`${ORIGIN}/api/admin/categories`)));
    expect(list.body.categories.map((category) => category.id)).toEqual(expect.arrayContaining([topId, subId]));
  });

  it("only owner and manager change the menu; front desk and specialists can only read it", async () => {
    for (const role of ["RECEPTIONIST", "TECHNICIAN"] as const) {
      staff.role = role;
      expect((await categoryPost(json("POST", { name: "IT Cat Prohibida" }))).status).toBe(403);
      expect((await servicePost(json("POST", { name: "IT Cat Prohibido", categoryId: subId, description: null, priceCents: 1, durationMinutes: 30, technicianIds: [] }))).status).toBe(403);
      expect((await categoryGet(new Request(`${ORIGIN}/api/admin/categories`))).status).toBe(200);
    }
    staff.role = "MANAGER";
    expect((await categoryPatch(json("PATCH", { id: subId, name: "IT Cat Gelish semipermanente" }))).status).toBe(200);
  });

  it("a service lives in a category or a subcategory, and clients see it once a scheduled specialist does it", async () => {
    const base = { name: "IT Cat Gelish clásico", description: "Color que dura", priceCents: 35050, durationMinutes: 60 };
    expect((await call(servicePost(json("POST", { ...base, categoryId: "no-such-category" })))).status).toBe(400);
    expect((await call(servicePost(json("POST", { ...base, categoryId: subId, technicianIds: ["no-such-specialist"] })))).status).toBe(400);
    // Directly in the main category: the whole active team offers a new service by default.
    const direct = await call<{ service: { id: string } }>(servicePost(json("POST", { ...base, name: "IT Cat Directo", categoryId: topId })));
    expect(direct.status).toBe(201);
    const team = await db.technicianService.findMany({ where: { serviceId: direct.body.service.id } });
    expect(team.length).toBe(await db.technician.count({ where: { active: true } }));
    expect((await publicCatalog()).categories.find((category) => category.id === topId)!.services.map((service) => service.id)).toContain(direct.body.service.id);
    await db.service.delete({ where: { id: direct.body.service.id } });
    const created = await call<{ service: { id: string } }>(servicePost(json("POST", { ...base, categoryId: subId, technicianIds: [] })));
    expect(created.status).toBe(201);
    const serviceId = created.body.service.id;
    const shown = async () => (await publicCatalog()).categories.flatMap((category) => category.subcategories.flatMap((sub) => sub.services)).some((service) => service.id === serviceId);
    expect(await shown()).toBe(false); // nobody does it yet
    await db.technicianService.create({ data: { technicianId: catalog.technicianAId, serviceId } });
    expect(await shown()).toBe(true);
    const menu = (await publicCatalog()).categories.find((category) => category.id === topId)!;
    expect(menu.subcategories[0]).toMatchObject({ id: subId, name: "IT Cat Gelish semipermanente" });
    expect(menu.subcategories[0].services[0]).toMatchObject({ id: serviceId, priceCents: 35050, technicianIds: [catalog.technicianAId] });
    // Hiding the category hides everything inside it.
    await categoryPatch(json("PATCH", { id: topId, active: false }));
    expect(await shown()).toBe(false);
    await categoryPatch(json("PATCH", { id: topId, active: true }));
    expect(await shown()).toBe(true);
  });

  it("without the storage key, photos are refused clearly and nothing is saved", async () => {
    const service = await db.service.findFirstOrThrow({ where: { name: "IT Cat Gelish clásico" } });
    const response = await call(upload(service.id));
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("PHOTO_STORAGE_NOT_CONFIGURED");
    expect(await db.servicePhoto.count({ where: { serviceId: service.id } })).toBe(0);
    expect((await call<{ photoStorageReady: boolean }>(serviceGet(new Request(`${ORIGIN}/api/admin/services`)))).body.photoStorageReady).toBe(false);
  });

  it("uploads up to six real photos to the private-key storage and shows them to clients in the chosen order", async () => {
    const calls = storage();
    const service = await db.service.findFirstOrThrow({ where: { name: "IT Cat Gelish clásico" } });
    const ids: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      const added = await call<{ photo: { id: string; url: string } }>(upload(service.id));
      expect(added.status).toBe(201);
      expect(added.body.photo.url).toMatch(new RegExp(`^${STORAGE}/storage/v1/object/public/service-photos/services/${service.id}/[0-9a-f-]+\\.jpg$`));
      ids.push(added.body.photo.id);
    }
    expect(calls).toHaveLength(6);
    expect(calls[0]).toMatchObject({ method: "POST", headers: { apikey: "sb_secret_test", Authorization: "Bearer sb_secret_test", "Content-Type": "image/jpeg" } });
    expect((await call(upload(service.id))).body.code).toBe("TOO_MANY_PHOTOS");
    expect(calls).toHaveLength(6); // the seventh never reached storage

    const reversed = [...ids].reverse();
    expect((await photoPatch(json("PATCH", { serviceId: service.id, photoIds: reversed }))).status).toBe(200);
    expect((await call(photoPatch(json("PATCH", { serviceId: service.id, photoIds: reversed.slice(1) })))).body.code).toBe("PHOTO_SET_CHANGED");
    const listed = await call<{ services: { id: string; photos: { id: string }[] }[] }>(serviceGet(new Request(`${ORIGIN}/api/admin/services`)));
    expect(listed.body.services.find((item) => item.id === service.id)!.photos.map((photo) => photo.id)).toEqual(reversed);
    const clientPhotos = (await publicCatalog()).categories.find((category) => category.id === topId)!.subcategories[0].services[0].photos;
    expect(clientPhotos).toHaveLength(6);
    expect(clientPhotos[0]).toMatchObject({ width: 1600, height: 1200 });

    const removed = await db.servicePhoto.findUniqueOrThrow({ where: { id: ids[0] } });
    expect((await photoDelete(json("DELETE", { id: ids[0] }))).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `${STORAGE}/storage/v1/object/service-photos` });
    expect(JSON.parse(String(calls.at(-1)!.body))).toEqual({ prefixes: [removed.path] });
    expect((await photoDelete(json("DELETE", { id: ids[0] }))).status).toBe(404);
  });

  it("refuses files that are not photos, whatever their name says", async () => {
    storage();
    const service = await db.service.findFirstOrThrow({ where: { name: "IT Cat Gelish clásico" } });
    await db.servicePhoto.deleteMany({ where: { serviceId: service.id } });
    const fake = new TextEncoder().encode("<script>alert(1)</script>");
    expect((await call(upload(service.id, fake, "foto.jpg"))).body.code).toBe("UNSUPPORTED_PHOTO_TYPE");
    expect((await call(upload("no-such-service"))).status).toBe(404);
    staff.role = "RECEPTIONIST";
    expect((await upload(service.id)).status).toBe(403);
  });

  it("a category with something inside cannot be deleted; deleting a service also removes its photo files", async () => {
    const calls = storage();
    expect((await call(categoryDelete(json("DELETE", { id: topId })))).body.code).toBe("CATEGORY_NOT_EMPTY");
    const service = await db.service.findFirstOrThrow({ where: { name: "IT Cat Gelish clásico" } });
    await upload(service.id);
    const path = (await db.servicePhoto.findFirstOrThrow({ where: { serviceId: service.id } })).path;
    expect((await serviceDelete(json("DELETE", { id: service.id }))).status).toBe(200);
    expect(JSON.parse(String(calls.at(-1)!.body))).toEqual({ prefixes: [path] });
    expect((await categoryDelete(json("DELETE", { id: subId }))).status).toBe(200);
    expect((await categoryDelete(json("DELETE", { id: topId }))).status).toBe(200);
  });

  it("a service with bookings cannot be deleted, only hidden", async () => {
    await db.appointment.create({
      data: {
        reference: `BR-IT-CAT-${Date.now().toString(36).toUpperCase()}`,
        customer: { create: { name: "Clienta Catálogo", phone: "+523314699999", phoneE164: "+523314699999", email: `${prefix}-c@example.test` } },
        service: { connect: { id: catalog.serviceAId } },
        technician: { connect: { id: catalog.technicianAId } },
        startAt: new Date(Date.now() + 86_400_000),
        endAt: new Date(Date.now() + 90_000_000),
        bookedServiceName: "Manicure integration",
        bookedServiceCategory: "Integración",
        bookedPriceCents: 45000,
        bookedDurationMinutes: 120,
        bookedDepositCents: 0,
      },
    });
    expect((await call(serviceDelete(json("DELETE", { id: catalog.serviceAId })))).body.code).toBe("SERVICE_HAS_APPOINTMENTS");
  });
  it("the gallery: owner and manager upload real photos (newest first), reorder and delete; clients see them in that order", async () => {
    await db.galleryPhoto.deleteMany();
    expect((await call(galleryUpload())).body.code).toBe("PHOTO_STORAGE_NOT_CONFIGURED");
    const calls = storage();
    const first = await call<{ photo: { id: string; url: string } }>(galleryUpload());
    const second = await call<{ photo: { id: string } }>(galleryUpload());
    expect(first.status).toBe(201);
    expect(first.body.photo.url).toMatch(new RegExp(`^${STORAGE}/storage/v1/object/public/service-photos/gallery/[0-9a-f-]+\\.jpg$`));
    expect(calls.filter((item) => item.method === "POST")).toHaveLength(2);
    const listed = await call<{ photos: { id: string }[]; photoStorageReady: boolean }>(galleryGet(new Request(`${ORIGIN}/api/admin/gallery`)));
    expect(listed.body.photoStorageReady).toBe(true);
    expect(listed.body.photos.map((photo) => photo.id)).toEqual([second.body.photo.id, first.body.photo.id]);
    expect((await galleryPatch(json("PATCH", { photoIds: [first.body.photo.id, second.body.photo.id] }))).status).toBe(200);
    expect((await call(galleryPatch(json("PATCH", { photoIds: [first.body.photo.id] })))).body.code).toBe("PHOTO_SET_CHANGED");
    expect((await publicGallery()).map((photo) => photo.url)).toEqual([first.body.photo.url, expect.stringContaining("/gallery/")]);
    const fake = await galleryPost(new Request(`${ORIGIN}/api/admin/gallery`, { method: "POST", headers: { origin: ORIGIN }, body: photoForm(new TextEncoder().encode("not a photo"), "x.jpg") }));
    expect(fake.status).toBe(415);
    staff.role = "RECEPTIONIST";
    expect((await galleryUpload()).status).toBe(403);
    expect((await galleryGet(new Request(`${ORIGIN}/api/admin/gallery`))).status).toBe(200);
    staff.role = "MANAGER";
    const path = (await db.galleryPhoto.findUniqueOrThrow({ where: { id: second.body.photo.id } })).path;
    expect((await galleryDelete(json("DELETE", { id: second.body.photo.id }))).status).toBe(200);
    expect(JSON.parse(String(calls.at(-1)!.body))).toEqual({ prefixes: [path] });
    expect(await db.galleryPhoto.count()).toBe(1);
  });

  it("the gallery stops at 60 photos", async () => {
    storage();
    await db.galleryPhoto.createMany({ data: Array.from({ length: 59 }, (_, index) => ({ path: `gallery/it-fill-${index}.jpg`, width: 10, height: 10 })) });
    expect(await db.galleryPhoto.count()).toBe(60);
    expect((await call(galleryUpload())).body.code).toBe("GALLERY_FULL");
  });
});
