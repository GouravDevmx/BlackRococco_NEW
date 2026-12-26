import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { deletePhotos, MAX_GALLERY_PHOTOS, photoStorageReady, photoUrl, readPhotoUpload, uploadPhoto } from "@/lib/photo-storage";

const reorderSchema = z.object({ photoIds: z.array(z.string().min(1).max(100)).max(MAX_GALLERY_PHOTOS) });
const deleteSchema = z.object({ id: z.string().min(1).max(100) });
const full = () => new AppError(`La galería admite hasta ${MAX_GALLERY_PHOTOS} fotos. Elimina alguna para subir otra.`, 409, "GALLERY_FULL");
const view = (photo: { id: string; path: string; width: number; height: number }) => ({ id: photo.id, url: photoUrl(photo.path), width: photo.width, height: photo.height });

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const photos = await db.galleryPhoto.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    return jsonResponse({ photoStorageReady: photoStorageReady(), photos: photos.map(view) });
  });
}

/** One photo per request; new photos go first. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const { bytes, type, width, height } = await readPhotoUpload(request);
    if ((await db.galleryPhoto.count()) >= MAX_GALLERY_PHOTOS) throw full();
    const path = await uploadPhoto("gallery", bytes, type);
    // Re-checked after the upload so two uploads at once can never pass the limit.
    const photo = await db.$transaction(async (tx) => {
      if ((await tx.galleryPhoto.count()) >= MAX_GALLERY_PHOTOS) return null;
      const first = await tx.galleryPhoto.aggregate({ _min: { sortOrder: true } });
      return tx.galleryPhoto.create({ data: { path, width, height, sortOrder: (first._min.sortOrder ?? 1) - 1 } });
    }, { isolationLevel: "Serializable" }).catch(() => null);
    if (!photo) {
      await deletePhotos([path]);
      throw full();
    }
    return jsonResponse({ photo: view(photo) }, { status: 201 });
  });
}

/** Saves the order chosen in the admin. */
export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = reorderSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Orden de fotos inválido.", 400, "INVALID_PHOTO_INPUT");
    const current = await db.galleryPhoto.findMany({ select: { id: true } });
    if (current.length !== parsed.data.photoIds.length || current.some((photo) => !parsed.data.photoIds.includes(photo.id))) {
      throw new AppError("Las fotos cambiaron; recarga la página.", 409, "PHOTO_SET_CHANGED");
    }
    await db.$transaction(parsed.data.photoIds.map((id, index) => db.galleryPhoto.update({ where: { id }, data: { sortOrder: index + 1 } })));
    return jsonResponse({ ok: true });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Foto inválida.", 400, "INVALID_PHOTO_INPUT");
    const photo = await db.galleryPhoto.findUnique({ where: { id: parsed.data.id }, select: { path: true } });
    if (!photo) throw new AppError("Foto no encontrada.", 404, "PHOTO_NOT_FOUND");
    await db.galleryPhoto.delete({ where: { id: parsed.data.id } });
    await deletePhotos([photo.path]);
    return jsonResponse({ ok: true });
  });
}
