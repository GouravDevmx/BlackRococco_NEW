import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { requirePermission } from "@/lib/auth";
import { previewAppointmentMove, rescheduleAppointment, swapServiceAndMove } from "@/lib/booking/appointment-service";
import { adminAppointmentDto } from "@/lib/dto";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const itemSchema = z.object({
  position: z.number().int().min(0).max(5),
  serviceId: z.string().min(1).max(100),
  technicianId: z.string().min(1).max(100),
  startAt: z.string().datetime({ offset: true }),
  extraIds: extraIdsSchema,
});

const schema = z.object({
  id: z.string().min(1).max(100),
  items: z.array(itemSchema).min(1).max(6),
  /** Check only (late arrival, drag-and-drop preview): what it would run into, nothing saved. */
  dryRun: z.boolean().optional(),
  /** NAIL-703 trim: this service becomes a shorter one of its category, then the visit moves. */
  swap: z.object({ itemId: z.string().min(1).max(100), serviceId: z.string().min(1).max(100) }).optional(),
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

    if (parsed.data.dryRun) {
      return jsonResponse({ preview: await previewAppointmentMove({ appointmentId: parsed.data.id, items: parsed.data.items, actor: user }) });
    }
    const appointment = parsed.data.swap
      ? await swapServiceAndMove({ appointmentId: parsed.data.id, itemId: parsed.data.swap.itemId, serviceId: parsed.data.swap.serviceId, items: parsed.data.items, actor: user })
      : await rescheduleAppointment({ appointmentId: parsed.data.id, items: parsed.data.items, actor: user });

    return jsonResponse({ appointment: adminAppointmentDto(appointment, user) });
  });
}
