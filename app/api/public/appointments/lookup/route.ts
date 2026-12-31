import { z } from "zod";
import { lookupAppointment } from "@/lib/booking/appointment-service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { localizeVisit } from "@/lib/menu-english";
import { requestLang } from "@/lib/i18n/server";

const schema = z.object({
  reference: z.string().trim().min(5).max(40),
  phone: z.string().trim().min(7).max(30),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const body = await readJson(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new AppError("Revisa el código y el teléfono.", 400, "INVALID_LOOKUP_INPUT");
    await enforceRateLimit(request, "appointment-lookup", 10, 15 * 60_000, parsed.data.reference.toUpperCase());
    // 1.28: the code is short now, so trying codes against one phone is limited too.
    await enforceTargetRateLimit("appointment-lookup-phone", parsed.data.phone.replace(/\D/g, "").slice(-10), 30, 60 * 60_000);
    const found = await lookupAppointment(parsed.data.reference, parsed.data.phone);
    return jsonResponse({ ...found, appointment: await localizeVisit(found.appointment, requestLang(request)) });
  });
}
