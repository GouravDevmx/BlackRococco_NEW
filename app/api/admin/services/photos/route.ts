import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { deleteServicePhotos, detectPhotoType, MAX_PHOTO_BYTES, MAX_PHOTOS_PER_SERVICE, photoUrl, uploadServicePhoto } from "@/lib/photo-storage";

const dimension = z.coerce.number().int().min(1).max(10_000);
const uploadSchema = z.object({ serviceId: z.string().min(1).max(100), width: dimension, height: dimension });
const reorderSchema = z.object({ serviceId: z.string().min(1).max(100), photoIds: z.array(z.string().min(1).max(100)).max(MAX_PHOTOS_PER_SERVICE) });
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

/** One photo per request, already resized on the phone (see components/admin/photo-resize.ts). */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    if (Number(request.headers.get("content-length") || 0) > MAX_PHOTO_BYTES + 64 * 1024) {
      throw new AppError("La foto es demasiado pesada.", 413, "PHOTO_TOO_LARGE");
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const parsed = uploadSchema.safeParse({ serviceId: form?.get("serviceId"), width: form?.get("width"), height: form?.get("height") });
    if (!parsed.success || !(file instanceof File)) throw new AppError("Elige una foto.", 400, "INVALID_PHOTO_INPUT");
    if (file.size > MAX_PHOTO_BYTES) throw new AppError("La foto es demasiado pesada.", 413, "PHOTO_TOO_LARGE");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = detectPhotoType(bytes);
    if (!type) throw new AppError("Usa una foto JPG, PNG o WebP.", 415, "UNSUPPORTED_PHOTO_TYPE");
    const { serviceId, width, height } = parsed.data;
    if (!(await db.service.findUnique({ where: { id: serviceId }, select: { id: true } }))) {
      throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
    }
    if ((await db.servicePhoto.count({ where: { serviceId } })) >= MAX_PHOTOS_PER_SERVICE) {
      throw new AppError(`Cada servicio admite hasta ${MAX_PHOTOS_PER_SERVICE} fotos.`, 409, "TOO_MANY_PHOTOS");
    }
    const path = await uploadServicePhoto(serviceId, bytes, type);
    // Re-checked after the upload so two uploads at once can never pass the limit.
    const photo = await db.$transaction(async (tx) => {
      const existing = await tx.servicePhoto.findMany({ where: { serviceId }, select: { sortOrder: true } });
      if (existing.length >= MAX_PHOTOS_PER_SERVICE) return null;
      const sortOrder = Math.max(0, ...existing.map((item) => item.sortOrder)) + 1;
      return tx.servicePhoto.create({ data: { serviceId, path, width, height, sortOrder } });
    }, { isolationLevel: "Serializable" }).catch(() => null);
    if (!photo) {
      await deleteServicePhotos([path]);
      throw new AppError(`Cada servicio admite hasta ${MAX_PHOTOS_PER_SERVICE} fotos.`, 409, "TOO_MANY_PHOTOS");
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
    await deleteServicePhotos([photo.path]);
    return jsonResponse({ ok: true });
  });
}
