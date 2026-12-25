import { importPKCS8, SignJWT } from "jose";
import type { Appointment, Customer, SalonSettings, Service, Technician } from "@prisma/client";
import { db } from "../db";
import { AppError } from "../errors";

export type CalendarAppointment = Appointment & {
  customer: Customer;
  service: Service;
  technician: Technician;
};

function provider() {
  return (process.env.CALENDAR_PROVIDER || "none").toLowerCase();
}

async function googleAccessToken() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKeyRaw = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !privateKeyRaw) {
    throw new AppError("Faltan credenciales de Google Calendar.", 500, "CALENDAR_CONFIGURATION_ERROR");
  }
  const privateKey = privateKeyRaw.replace(/\\n/g, "\n");
  const key = await importPKCS8(privateKey, "RS256");
  let assertionBuilder = new SignJWT({
    scope: "https://www.googleapis.com/auth/calendar",
  })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("1h");
  const impersonateUser = process.env.GOOGLE_IMPERSONATE_USER?.trim();
  if (impersonateUser) assertionBuilder = assertionBuilder.setSubject(impersonateUser);
  const assertion = await assertionBuilder.sign(key);

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const data = (await response.json()) as { access_token?: string; error?: string };
  if (!response.ok || !data.access_token) {
    throw new AppError("No fue posible autenticar Google Calendar.", 502, "CALENDAR_AUTH_FAILED", {
      status: response.status,
      error: data.error,
    });
  }
  return data.access_token;
}

async function googleRequest(path: string, init: RequestInit) {
  const token = await googleAccessToken();
  const response = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...Object.fromEntries(new Headers(init.headers).entries()),
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok && response.status !== 404) {
    const text = await response.text();
    throw new AppError("Google Calendar rechazó la operación.", 502, "CALENDAR_SYNC_FAILED", {
      status: response.status,
      response: text.slice(0, 500),
    });
  }
  return response;
}

export async function syncConfirmedAppointment(
  appointment: CalendarAppointment,
  settings: SalonSettings,
): Promise<string | null> {
  if (provider() === "none") return null;
  if (provider() !== "google") {
    throw new AppError("Proveedor de calendario no soportado.", 500, "INVALID_CALENDAR_PROVIDER");
  }
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId) throw new AppError("Falta GOOGLE_CALENDAR_ID.", 500, "CALENDAR_CONFIGURATION_ERROR");
  const body = {
    summary: `${appointment.bookedServiceName} — ${appointment.customer.name}`,
    description: `Reserva ${appointment.reference}\nEspecialista: ${appointment.technician.name}\nTeléfono: ${appointment.customer.phoneDisplay || appointment.customer.phone}`,
    location: settings.address || undefined,
    start: { dateTime: appointment.startAt.toISOString(), timeZone: settings.timezone },
    end: { dateTime: appointment.endAt.toISOString(), timeZone: settings.timezone },
    extendedProperties: { private: { appointmentId: appointment.id, reference: appointment.reference } },
  };
  const collectionPath = `/calendars/${encodeURIComponent(calendarId)}/events`;
  let response: Response;
  if (appointment.calendarEventId) {
    response = await googleRequest(
      `${collectionPath}/${encodeURIComponent(appointment.calendarEventId)}`,
      { method: "PUT", body: JSON.stringify(body) },
    );
    // The event can be removed manually in Google. Recreate it instead of leaving the
    // appointment permanently unsynchronized with a stale remote identifier.
    if (response.status === 404) {
      response = await googleRequest(collectionPath, {
        method: "POST",
        body: JSON.stringify(body),
      });
    }
  } else {
    response = await googleRequest(collectionPath, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
  const event = (await response.json()) as { id?: string };
  if (!event.id) throw new AppError("Google Calendar no devolvió el evento.", 502, "CALENDAR_INVALID_RESPONSE");
  if (event.id !== appointment.calendarEventId) {
    await db.appointment.update({ where: { id: appointment.id }, data: { calendarEventId: event.id } });
  }
  return event.id;
}

export async function deleteAppointmentEvent(appointment: Appointment): Promise<void> {
  if (provider() !== "google" || !appointment.calendarEventId) return;
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId) return;
  await googleRequest(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(appointment.calendarEventId)}`,
    { method: "DELETE" },
  );
  await db.appointment.update({ where: { id: appointment.id }, data: { calendarEventId: null } });
}

export function googleCalendarCreateUrl(input: {
  title: string;
  startAt: string;
  endAt: string;
  details?: string;
  location?: string;
}) {
  const compact = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: input.title,
    dates: `${compact(input.startAt)}/${compact(input.endAt)}`,
    ...(input.details ? { details: input.details } : {}),
    ...(input.location ? { location: input.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
