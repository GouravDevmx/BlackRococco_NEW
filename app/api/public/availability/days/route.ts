import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { availabilityByDay } from "@/lib/booking/availability-service";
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
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.number().int().min(1).max(31),
});

/** NAIL-901: one dot per day under the booking calendar (two at once, one after the other, full). */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "availability-days", 30, 60_000);
    const parsed = bodySchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Faltan datos para consultar disponibilidad.", 400, "INVALID_AVAILABILITY_QUERY", { fields: parsed.error.flatten().fieldErrors });
    }
    const services = parsed.data.services.map((item) => ({ serviceId: item.serviceId, technicianId: item.technicianId ?? undefined, bundleId: item.bundleId ?? undefined, extraIds: item.extraIds }));
    return jsonResponse(await availabilityByDay({ services, from: parsed.data.from, days: parsed.data.days }));
  });
}
