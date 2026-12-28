import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { calendarStatus, syncCalendar } from "@/lib/calendar-sync";
import { AppError } from "@/lib/errors";
import { calendarInfo, deleteEvent, GoogleCalendarError, insertEvent, serviceAccount } from "@/lib/google-calendar";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";

/** 1.18: Configuración › Google Calendar: is it connected, and a test that writes one event. */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("settings:write");
    return jsonResponse(await calendarStatus());
  });
}

const schema = z.object({ action: z.enum(["test", "sync"]) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("settings:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Acción no válida.", 400, "INVALID_CALENDAR_ACTION");
    const account = serviceAccount();
    if (!account) throw new AppError("Falta la clave de Google en Railway (GOOGLE_SERVICE_ACCOUNT_JSON).", 409, "CALENDAR_KEY_MISSING");
    const settings = await getSalonSettings(undefined, { fresh: true });
    if (!settings.googleCalendarId) throw new AppError("Escribe el correo de tu Google Calendar y guarda la configuración.", 409, "CALENDAR_ID_MISSING");
    if (parsed.data.action === "sync") return jsonResponse({ ...(await syncCalendar(100)), status: await calendarStatus() });
    try {
      const info = await calendarInfo(account, settings.googleCalendarId);
      // Writes and removes a short event, so the test proves the salon can see new citas.
      const start = new Date(Date.now() + 10 * 60_000);
      const id = await insertEvent(account, settings.googleCalendarId, {
        summary: `Prueba de ${settings.name}: ya puedes borrar esto`,
        description: "Evento de prueba de la conexión con tu sistema de reservas. Se borra solo.",
        start: { dateTime: start.toISOString(), timeZone: settings.timezone },
        end: { dateTime: new Date(start.getTime() + 15 * 60_000).toISOString(), timeZone: settings.timezone },
      });
      await deleteEvent(account, settings.googleCalendarId, id);
      return jsonResponse({ ok: true, calendar: info.summary });
    } catch (error) {
      if (error instanceof GoogleCalendarError) throw new AppError(error.message, 409, "CALENDAR_TEST_FAILED");
      throw new AppError("No se pudo conectar con Google. Intenta de nuevo en un momento.", 502, "CALENDAR_TEST_FAILED");
    }
  });
}
