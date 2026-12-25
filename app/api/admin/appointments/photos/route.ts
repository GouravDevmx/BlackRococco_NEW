import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { uploadImage } from "@/lib/uploads/images";

type Staff = { id: string; role: string; technicianId: string | null };

async function assertCanTouch(user: Staff, appointmentId: string) {
  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, items: { select: { technicianId: true } } },
  });
  if (!appointment) throw new AppError("La cita no existe.", 404, "APPOINTMENT_NOT_FOUND");
  if (user.role === "TECHNICIAN" && !appointment.items.some((item) => item.technicianId === user.technicianId)) {
    throw new AppError("Solo puedes subir fotos de tus propias citas.", 403, "FORBIDDEN");
  }
  return appointment;
}

/** Upload a finished-work photo to a visit (multipart: file, appointmentId, caption). */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const appointmentId = String(form?.get("appointmentId") || "");
    const caption = String(form?.get("caption") || "").trim().slice(0, 120) || null;
    if (!(file instanceof File)) throw new AppError("Selecciona una foto.", 400, "IMAGE_REQUIRED");
    if (!appointmentId) throw new AppError("Falta la cita.", 400, "APPOINTMENT_REQUIRED");
    await assertCanTouch(user, appointmentId);
    const count = await db.appointmentPhoto.count({ where: { appointmentId } });
    if (count >= 12) throw new AppError("Esta cita ya tiene 12 fotos.", 409, "PHOTO_LIMIT");
    const uploaded = await uploadImage(file, "visits");
    const photo = await db.$transaction(async (tx) => {
      const created = await tx.appointmentPhoto.create({
        data: { appointmentId, imageUrl: uploaded.url, caption, uploadedByStaffId: user.id },
      });
      await writeAudit(tx, { staffUserId: user.id, action: "appointment.photo.add", entityType: "Appointment", entityId: appointmentId, details: { photoId: created.id } });
      return created;
    });
    return jsonResponse({ photo: { id: photo.id, imageUrl: photo.imageUrl, caption: photo.caption, createdAt: photo.createdAt.toISOString() } }, { status: 201 });
  });
}

const deleteSchema = z.object({ id: z.string().trim().min(1).max(100) });

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Foto no válida.", 400, "INVALID_PHOTO");
    const photo = await db.appointmentPhoto.findUnique({ where: { id: parsed.data.id } });
    if (!photo) throw new AppError("La foto ya no existe.", 404, "PHOTO_NOT_FOUND");
    await assertCanTouch(user, photo.appointmentId);
    await db.$transaction(async (tx) => {
      await tx.appointmentPhoto.delete({ where: { id: photo.id } });
      await writeAudit(tx, { staffUserId: user.id, action: "appointment.photo.remove", entityType: "Appointment", entityId: photo.appointmentId, details: { photoId: photo.id } });
    });
    return jsonResponse({ ok: true });
  });
}
