import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { deletePhotos, MAX_PHOTOS_PER_SERVICE, photoUrl, readPhotoUpload, uploadPhoto } from "@/lib/photo-storage";

const reorderSchema = z.object({ serviceId: z.string().min(1).max(100), photoIds: z.array(z.string().min(1).max(100)).max(MAX_PHOTOS_PER_SERVICE) });
const deleteSchema = z.object({ id: z.string().min(1).max(100) });
const tooMany = () => new AppError(`Cada servicio admite hasta ${MAX_PHOTOS_PER_SERVICE} fotos.`, 409, "TOO_MANY_PHOTOS");

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const { form, bytes, type, width, height } = await readPhotoUpload(request);
    const serviceId = z.string().min(1).max(100).safeParse(form.get("serviceId"));
    if (!serviceId.success) throw new AppError("Elige una foto.", 400, "INVALID_PHOTO_INPUT");
    if (!(await db.service.findUnique({ where: { id: serviceId.data }, select: { id: true } }))) {
      throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
    }
    if ((await db.servicePhoto.count({ where: { serviceId: serviceId.data } })) >= MAX_PHOTOS_PER_SERVICE) throw tooMany();
    const path = await uploadPhoto(`services/${serviceId.data}`, bytes, type);
    // Re-checked after the upload so two uploads at once can never pass the limit.
    const photo = await db.$transaction(async (tx) => {
      const existing = await tx.servicePhoto.findMany({ where: { serviceId: serviceId.data }, select: { sortOrder: true } });
      if (existing.length >= MAX_PHOTOS_PER_SERVICE) return null;
      const sortOrder = Math.max(0, ...existing.map((item) => item.sortOrder)) + 1;
      return tx.servicePhoto.create({ data: { serviceId: serviceId.data, path, width, height, sortOrder } });
    }, { isolationLevel: "Serializable" }).catch(() => null);
    if (!photo) {
      await deletePhotos([path]);
      throw tooMany();
    }
    return jsonResponse({ photo: { id: photo.id, url: photoUrl(photo.path), width, height } }, { status: 201 });
  });
}

/** Saves the order chosen in the admin; the first photo is the cover. */
export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = reorderSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Orden de fotos inválido.", 400, "INVALID_PHOTO_INPUT");
    const { serviceId, photoIds } = parsed.data;
    const current = await db.servicePhoto.findMany({ where: { serviceId }, select: { id: true } });
    if (current.length !== photoIds.length || current.some((photo) => !photoIds.includes(photo.id))) {
      throw new AppError("Las fotos cambiaron; recarga la página.", 409, "PHOTO_SET_CHANGED");
    }
    await db.$transaction(photoIds.map((id, index) => db.servicePhoto.update({ where: { id }, data: { sortOrder: index + 1 } })));
    return jsonResponse({ ok: true });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Foto inválida.", 400, "INVALID_PHOTO_INPUT");
    const photo = await db.servicePhoto.findUnique({ where: { id: parsed.data.id }, select: { path: true } });
    if (!photo) throw new AppError("Foto no encontrada.", 404, "PHOTO_NOT_FOUND");
    await db.servicePhoto.delete({ where: { id: parsed.data.id } });
    await deletePhotos([photo.path]);
    return jsonResponse({ ok: true });
  });
}
