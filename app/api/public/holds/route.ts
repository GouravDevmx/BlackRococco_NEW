import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { createOrMoveHold, releaseHold } from "@/lib/booking/hold-service";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { AppError } from "@/lib/errors";

const itemSchema = z.object({
  position: z.number().int().min(0).max(5),
  serviceId: z.string().min(1).max(100),
  technicianId: z.string().min(1).max(100),
  startAt: z.string().datetime({ offset: true }),
  bundleId: z.string().min(1).max(100).nullable().optional(),
  extraIds: extraIdsSchema,
});
const createSchema = z.object({
  token: z.string().min(32).max(200),
  items: z.array(itemSchema).min(1).max(6),
  // The client's earlier hold tokens in this booking (see createOrMoveHold).
  replaces: z.array(z.string().min(32).max(200)).max(10).optional(),
});
const deleteSchema = z.object({ token: z.string().min(32).max(200) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "booking-hold", 30, 10 * 60_000);
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Horario temporal inválido.", 400, "INVALID_HOLD_REQUEST", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    return jsonResponse({ quote: await createOrMoveHold(parsed.data) }, { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Reserva temporal inválida.", 400, "INVALID_HOLD_REQUEST");
    await releaseHold(parsed.data.token);
    return jsonResponse({ ok: true });
  });
}
