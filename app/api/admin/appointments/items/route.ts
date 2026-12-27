import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { removeAppointmentItem } from "@/lib/booking/appointment-service";
import { adminAppointmentDto } from "@/lib/dto";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const schema = z.object({
  appointmentId: z.string().min(1).max(100),
  itemId: z.string().min(1).max(100),
});

/** Takes one service out of a visit (spec NAIL-702); its specialist is free at once. */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos inválidos.", 400, "INVALID_INPUT");
    const appointment = await removeAppointmentItem({ appointmentId: parsed.data.appointmentId, itemId: parsed.data.itemId, actor: user });
    return jsonResponse({ appointment: adminAppointmentDto(appointment, user) });
  });
}
