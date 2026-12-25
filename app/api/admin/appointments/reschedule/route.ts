import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { rescheduleAppointment } from "@/lib/booking/appointment-service";
import { adminAppointmentDto } from "@/lib/dto";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const itemSchema = z.object({
  position: z.number().int().min(0).max(5),
  serviceId: z.string().min(1).max(100),
  technicianId: z.string().min(1).max(100),
  startAt: z.string().datetime({ offset: true }),
});

const schema = z.object({
  id: z.string().min(1).max(100),
  layout: z.enum(["SEQUENTIAL", "PARALLEL"]),
  items: z.array(itemSchema).min(1).max(6),
  reason: z.string().trim().max(300).optional(),
});

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = schema.safeParse(await readJson(request));

    if (!parsed.success) {
      throw new AppError("Datos de reprogramación inválidos.", 400, "INVALID_RESCHEDULE_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }

    const { id, layout, items, reason } = parsed.data;
    const appointment = await rescheduleAppointment({
      appointmentId: id,
      layout,
      items,
      reason,
      actor: user,
    });

    return jsonResponse({ appointment: adminAppointmentDto(appointment, user) });
  });
}
