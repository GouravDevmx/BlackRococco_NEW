import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { getAvailability } from "@/lib/booking/availability-service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const bodySchema = z.object({
  services: z.array(z.object({
    serviceId: z.string().min(1).max(100),
    technicianId: z.string().min(1).max(100).optional().nullable(),
    bundleId: z.string().min(1).max(100).optional().nullable(),
    extraIds: extraIdsSchema,
  })).min(1).max(6),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  advance: z.boolean().optional(),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "availability", 120, 60_000);
    const parsed = bodySchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Faltan datos para consultar disponibilidad.", 400, "INVALID_AVAILABILITY_QUERY", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    return jsonResponse(await getAvailability({ ...parsed.data, suggestNextDates: true }));
  });
}
