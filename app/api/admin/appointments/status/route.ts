import { z } from "zod";
import type { AppointmentStatus } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import {
  cancelAppointmentByStaff,
  changeAppointmentStatus,
} from "@/lib/booking/appointment-service";
import { adminAppointmentDto, appointmentInclude } from "@/lib/dto";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const schema = z.object({
  id: z.string().min(1),
  status: z.enum(["PENDING", "CONFIRMED", "CHECKED_IN", "IN_SERVICE", "COMPLETED", "CANCELLED", "NO_SHOW"]),
  reason: z.string().trim().max(300).optional(),
  /** 1.17: on a no-show or cancellation, also take away her anticipo, with this note. */
  removeAnticipo: z.boolean().optional(),
  anticipoNote: z.string().trim().max(300).optional(),
});

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Cambio de estado inválido.", 400, "INVALID_STATUS_REQUEST");
    const anticipo = parsed.data.removeAnticipo && ["CANCELLED", "NO_SHOW"].includes(parsed.data.status)
      ? { remove: true, note: parsed.data.anticipoNote }
      : undefined;
    if (anticipo) await requirePermission("payments:write");

    if (parsed.data.status === "CANCELLED") {
      await requirePermission("appointments:cancel");
      if (!parsed.data.reason) {
        throw new AppError("Indica el motivo de cancelación.", 400, "CANCELLATION_REASON_REQUIRED");
      }
      await cancelAppointmentByStaff({
        appointmentId: parsed.data.id,
        reason: parsed.data.reason,
        actor: user,
        anticipo,
      });
    } else {
      await changeAppointmentStatus({
        appointmentId: parsed.data.id,
        nextStatus: parsed.data.status as AppointmentStatus,
        reason: parsed.data.reason,
        actor: user,
        anticipo,
      });
    }

    const appointment = await db.appointment.findUnique({
      where: { id: parsed.data.id },
      include: appointmentInclude,
    });
    if (!appointment) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
    return jsonResponse({ appointment: adminAppointmentDto(appointment, user) });
  });
}
