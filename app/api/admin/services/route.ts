import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { deletePhotos, photoStorageReady, photoUrl } from "@/lib/photo-storage";

const fields = {
  name: z.string().trim().min(2).max(100),
  categoryId: z.string().min(1).max(100),
  subcategoryId: z.string().min(1).max(100).nullable(),
  description: z.string().trim().max(500).nullable(),
  priceCents: z.number().int().min(0).max(10_000_000),
  durationMinutes: z.number().int().min(5).max(720),
  active: z.boolean(),
  sortOrder: z.number().int().min(-10_000).max(10_000),
  technicianIds: z.array(z.string().min(1).max(100)).max(100),
};
const createSchema = z.object({
  ...fields,
  subcategoryId: fields.subcategoryId.default(null),
  sortOrder: fields.sortOrder.optional(),
  active: fields.active.default(true),
  technicianIds: fields.technicianIds.optional(),
});
const updateSchema = z.object({ id: z.string().min(1).max(100) }).extend(z.object(fields).partial().shape);
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

function invalid(message = "Revisa los datos del servicio.") {
  return new AppError(message, 400, "INVALID_SERVICE_INPUT");
}

/** Every specialist named must exist; returns the ids without repeats. */
async function existingTechnicians(ids: string[]) {
  const unique = [...new Set(ids)];
  if ((await db.technician.count({ where: { id: { in: unique } } })) !== unique.length) throw invalid("Una de las especialistas elegidas ya no existe.");
  return unique;
}

/** A service has a category and, optionally, a subcategory: any subcategory fits any category. */
async function assertCategory(categoryId: string) {
  if (!(await db.serviceCategory.findUnique({ where: { id: categoryId }, select: { id: true } }))) {
    throw invalid("Elige la categoría del servicio.");
  }
}

async function assertSubcategory(subcategoryId: string | null | undefined) {
  if (subcategoryId && !(await db.serviceSubcategory.findUnique({ where: { id: subcategoryId }, select: { id: true } }))) {
    throw invalid("La subcategoría elegida ya no existe.");
  }
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const services = await db.service.findMany({
      where: { archivedAt: null },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        technicians: { select: { technicianId: true } },
        photos: { orderBy: { sortOrder: "asc" } },
      },
    });
    return jsonResponse({
      photoStorageReady: photoStorageReady(),
      services: services.map(({ technicians, photos, ...service }) => ({
        ...service,
        technicianIds: technicians.map((item) => item.technicianId),
        photos: photos.map((photo) => ({ id: photo.id, url: photoUrl(photo.path), width: photo.width, height: photo.height })),
      })),
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const { technicianIds, sortOrder, ...data } = parsed.data;
    await assertCategory(data.categoryId);
    await assertSubcategory(data.subcategoryId);
    // A new service is offered by the whole team; a specialist can be taken off it in Equipo.
    const ids = technicianIds
      ? await existingTechnicians(technicianIds)
      : (await db.technician.findMany({ where: { active: true }, select: { id: true } })).map((technician) => technician.id);
    const last = await db.service.aggregate({ where: { categoryId: data.categoryId }, _max: { sortOrder: true } });
    const service = await db.service.create({
      data: {
        ...data,
        description: data.description || null,
        sortOrder: sortOrder ?? (last._max.sortOrder ?? 0) + 10,
        technicians: { create: ids.map((technicianId) => ({ technicianId })) },
      },
    });
    return jsonResponse({ service }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const { id, technicianIds, ...data } = parsed.data;
    const current = await db.service.findUnique({ where: { id } });
    if (!current || current.archivedAt) throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
    if (data.categoryId) await assertCategory(data.categoryId);
    await assertSubcategory(data.subcategoryId);
    const ids = technicianIds && (await existingTechnicians(technicianIds));
    const service = await db.service.update({
      where: { id },
      data: {
        ...data,
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(ids ? { technicians: { deleteMany: {}, create: ids.map((technicianId) => ({ technicianId })) } } : {}),
      },
    });
    return jsonResponse({ service });
  });
}

/**
 * Deletes a service. One with booking history is archived instead: it disappears from the
 * admin and the menu, and past appointments keep showing it. A service in a bundle stays
 * until it is taken out of the bundle.
 */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const service = await db.service.findUnique({
      where: { id: parsed.data.id },
      select: {
        archivedAt: true,
        photos: { select: { path: true } },
        bundleItems: { select: { bundle: { select: { name: true } } } },
        _count: { select: { appointmentItems: true, appointments: true, bookingHolds: true, bookingHoldItems: true } },
      },
    });
    if (!service || service.archivedAt) throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
    if (service.bundleItems.length) {
      const names = [...new Set(service.bundleItems.map((item) => `«${item.bundle.name}»`))].join(", ");
      throw new AppError(`Este servicio está en el paquete ${names}: quítalo del paquete primero.`, 409, "SERVICE_IN_BUNDLE");
    }
    const { appointmentItems, appointments, bookingHolds, bookingHoldItems } = service._count;
    if (appointmentItems || appointments || bookingHolds || bookingHoldItems) {
      await db.service.update({ where: { id: parsed.data.id }, data: { active: false, archivedAt: new Date() } });
      return jsonResponse({ ok: true, archived: true });
    }
    await db.service.delete({ where: { id: parsed.data.id } });
    await deletePhotos(service.photos.map((photo) => photo.path));
    return jsonResponse({ ok: true, archived: false });
  });
}
