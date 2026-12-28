import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { clientPhotoUrls, deleteClientPhotos, MAX_PHOTOS_PER_VISIT, photoStorageReady, readPhotoUpload, uploadClientPhoto } from "@/lib/photo-storage";

/**
 * 1.17: before and after photos of a visit, taken by the team. They are private (a non-public
 * bucket, links that expire in an hour) and a specialist only sees and adds photos of her own visits.
 */
const kindSchema = z.enum(["BEFORE", "AFTER"]);
const deleteSchema = z.object({ id: z.string().min(1).max(100) });
type Viewer = { id: string; role: string; technicianId?: string | null };

async function visitFor(appointmentId: string, viewer: Viewer) {
  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, customerId: true, items: { select: { technicianId: true } } },
  });
  if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
  if (viewer.role === "TECHNICIAN" && !appointment.items.some((item) => item.technicianId === viewer.technicianId)) {
    throw new AppError("Solo puedes ver las fotos de tus propias citas.", 403, "FORBIDDEN");
  }
  return appointment;
}

async function photosOf(appointmentId: string) {
  const photos = await db.visitPhoto.findMany({ where: { appointmentId }, orderBy: { createdAt: "asc" } });
  const urls = await clientPhotoUrls(photos.map((photo) => photo.path));
  return photos.map((photo) => ({ id: photo.id, kind: photo.kind, width: photo.width, height: photo.height, url: urls.get(photo.path) ?? null, createdAt: photo.createdAt.toISOString() }));
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const user = await requirePermission("appointments:read");
    const appointmentId = new URL(request.url).searchParams.get("appointmentId")?.trim() || "";
    if (!appointmentId || appointmentId.length > 100) throw new AppError("Cita inválida.", 400, "INVALID_PHOTO_INPUT");
    await visitFor(appointmentId, user);
    return jsonResponse({ photoStorageReady: photoStorageReady(), photos: await photosOf(appointmentId) });
  });
}

/** One photo per request: appointmentId, kind (BEFORE or AFTER), the file and its size. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const { form, bytes, type, width, height } = await readPhotoUpload(request);
    const appointmentId = String(form.get("appointmentId") ?? "").trim();
    const kind = kindSchema.safeParse(form.get("kind"));
    if (!appointmentId || appointmentId.length > 100 || !kind.success) throw new AppError("Elige si la foto es de antes o de después.", 400, "INVALID_PHOTO_INPUT");
    const appointment = await visitFor(appointmentId, user);
    const full = () => new AppError(`Cada cita admite hasta ${MAX_PHOTOS_PER_VISIT} fotos.`, 409, "VISIT_PHOTOS_FULL");
    if ((await db.visitPhoto.count({ where: { appointmentId } })) >= MAX_PHOTOS_PER_VISIT) throw full();
    const path = await uploadClientPhoto(`customers/${appointment.customerId}/${appointmentId}`, bytes, type);
    // Re-checked after the upload so two uploads at once can never pass the limit.
    const photo = await db.$transaction(async (tx) => {
      if ((await tx.visitPhoto.count({ where: { appointmentId } })) >= MAX_PHOTOS_PER_VISIT) return null;
      return tx.visitPhoto.create({ data: { appointmentId, customerId: appointment.customerId, kind: kind.data, path, width, height, createdByStaffId: user.id } });
    }, { isolationLevel: "Serializable" }).catch(() => null);
    if (!photo) {
      await deleteClientPhotos([path]);
      throw full();
    }
    return jsonResponse({ photos: await photosOf(appointmentId) }, { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Foto inválida.", 400, "INVALID_PHOTO_INPUT");
    const photo = await db.visitPhoto.findUnique({ where: { id: parsed.data.id }, select: { path: true, appointmentId: true } });
    if (!photo) throw new AppError("Foto no encontrada.", 404, "PHOTO_NOT_FOUND");
    await visitFor(photo.appointmentId, user);
    await db.visitPhoto.delete({ where: { id: parsed.data.id } });
    await deleteClientPhotos([photo.path]);
    return jsonResponse({ photos: await photosOf(photo.appointmentId) });
  });
}
