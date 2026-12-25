import { z } from "zod";
import { getAvailability } from "@/lib/booking/availability-service";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { AppError } from "@/lib/errors";

const serviceSchema = z.object({
  serviceId: z.string().min(1).max(100),
  technicianId: z.string().min(1).max(100).optional().nullable(),
});
const bodySchema = z.object({
  services: z.array(serviceSchema).min(1).max(6),
  layout: z.enum(["SEQUENTIAL", "PARALLEL"]).default("SEQUENTIAL"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "availability", 120, 60_000);
    const parsed = bodySchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError(
        "Faltan datos para consultar disponibilidad.",
        400,
        "INVALID_AVAILABILITY_QUERY",
        { fields: parsed.error.flatten().fieldErrors },
      );
    }
    return jsonResponse(await getAvailability(parsed.data));
  });
}

// Backward-compatible single-service query for bookmarks and older clients.
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await enforceRateLimit(request, "availability", 120, 60_000);
    const url = new URL(request.url);
    const parsed = bodySchema.safeParse({
      services: [
        {
          serviceId: url.searchParams.get("serviceId") || "",
          technicianId: url.searchParams.get("technicianId") || undefined,
        },
      ],
      layout: "SEQUENTIAL",
      date: url.searchParams.get("date") || "",
    });
    if (!parsed.success) {
      throw new AppError(
        "Faltan datos para consultar disponibilidad.",
        400,
        "INVALID_AVAILABILITY_QUERY",
      );
    }
    const result = await getAvailability(parsed.data);
    return jsonResponse({
      ...result,
      slots: result.plans.map((plan) => ({
        startAt: plan.startAt,
        endAt: plan.endAt,
        technicianId: plan.items[0].technicianId,
        technicianName: plan.items[0].technicianName,
      })),
    });
  });
}
