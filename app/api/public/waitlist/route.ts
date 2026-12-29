import { z } from "zod";
import { joinWaitlist } from "@/lib/booking/waitlist";
import { requestLang } from "@/lib/i18n/server";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(8).max(30),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceIds: z.array(z.string().min(1).max(100)).min(1).max(6),
  technicianId: z.string().min(1).max(100).nullable().optional(),
});

/** NAIL-503: "Avísame si se libera un horario" for a day with no times that suit her. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "waitlist", 10, 60 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa tu nombre y tu WhatsApp.", 400, "INVALID_WAITLIST_REQUEST", { fields: parsed.error.flatten().fieldErrors });
    }
    return jsonResponse(await joinWaitlist({ ...parsed.data, language: requestLang(request) }), { status: 201 });
  });
}
