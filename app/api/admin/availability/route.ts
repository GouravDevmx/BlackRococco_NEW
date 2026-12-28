import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { requirePermission } from "@/lib/auth";
import { getAvailability } from "@/lib/booking/availability-service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const schema = z.object({
  services: z.array(z.object({
    serviceId: z.string().min(1).max(100),
    technicianId: z.string().min(1).max(100).optional().nullable(),
    bundleId: z.string().min(1).max(100).optional().nullable(),
    extraIds: extraIdsSchema,
  })).min(1).max(6),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  excludeAppointmentId: z.string().min(1).max(100).optional(),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:read");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Consulta de disponibilidad inválida.", 400, "INVALID_AVAILABILITY_QUERY", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    if (
      user.role === "TECHNICIAN" &&
      parsed.data.services.some(
        (item) => item.technicianId && item.technicianId !== user.technicianId,
      )
    ) {
      throw new AppError("Solo puedes consultar tu propia agenda.", 403, "FORBIDDEN");
    }
    return jsonResponse(await getAvailability({ ...parsed.data, staff: true }));
  });
}
