import { z } from "zod";
import { cancelAppointmentForCustomer } from "@/lib/booking/appointment-service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { localizeVisit } from "@/lib/menu-english";
import { requestLang } from "@/lib/i18n/server";

const schema = z.object({
  managementToken: z.string().min(32).max(200).optional(),
  accessToken: z.string().min(20).max(2000).optional(),
  reason: z.string().trim().max(300).optional(),
}).refine((value) => Boolean(value.managementToken || value.accessToken), {
  message: "Se requiere un token de acceso.",
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "appointment-cancel", 5, 30 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Solicitud de cancelación inválida.", 400, "INVALID_CANCELLATION_INPUT");
    const result = await cancelAppointmentForCustomer(parsed.data);
    return jsonResponse({ ...result, appointment: await localizeVisit(result.appointment, requestLang(request)) });
  });
}
