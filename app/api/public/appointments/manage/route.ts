import { z } from "zod";
import { getAppointmentForCustomer } from "@/lib/booking/appointment-service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { localizeVisit } from "@/lib/menu-english";
import { requestLang } from "@/lib/i18n/server";

const schema = z.object({
  managementToken: z.string().min(32).max(200).optional(),
  accessToken: z.string().min(20).max(2000).optional(),
}).refine((value) => Boolean(value.managementToken || value.accessToken), {
  message: "Se requiere un token de acceso.",
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "appointment-manage", 30, 15 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("El enlace de la cita no es válido.", 400, "INVALID_APPOINTMENT_ACCESS");
    return jsonResponse({ appointment: await localizeVisit(await getAppointmentForCustomer(parsed.data), requestLang(request)) });
  });
}
