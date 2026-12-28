import { createSign } from "node:crypto";

/**
 * 1.18 (GS, 28 Dec: "once cita confirmed it must add automatically in google calendar of salon").
 * A small client for the Google Calendar API with a service account: the salon shares its calendar
 * with the account's e-mail ("Hacer cambios en eventos") and pastes the account's key in Railway
 * as GOOGLE_SERVICE_ACCOUNT_JSON. No Google library: one signed token, then plain HTTPS calls.
 */

export type ServiceAccount = { clientEmail: string; privateKey: string };

const TOKEN_URL = () => process.env.GOOGLE_OAUTH_TOKEN_URL?.trim() || "https://oauth2.googleapis.com/token";
const API_BASE = () => (process.env.GOOGLE_CALENDAR_API_BASE?.trim() || "https://www.googleapis.com/calendar/v3").replace(/\/$/, "");
const SCOPE = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";

export class GoogleCalendarError extends Error {
  constructor(message: string, readonly status: number, readonly reason?: string) {
    super(message);
    this.name = "GoogleCalendarError";
  }
}

/** The key from Railway: the whole JSON file, or GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY. */
export function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  let clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() || "";
  let privateKey = process.env.GOOGLE_PRIVATE_KEY || "";
  if (raw) {
    try {
      // Railway may keep the JSON as typed, or with its line breaks escaped once more.
      const parsed = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")) as { client_email?: string; private_key?: string };
      clientEmail = parsed.client_email?.trim() || clientEmail;
      privateKey = parsed.private_key || privateKey;
    } catch {
      return null;
    }
  }
  privateKey = privateKey.replace(/\\n/g, "\n").trim();
  if (!/^[^@\s]+@[^@\s]+$/.test(clientEmail) || !privateKey.includes("PRIVATE KEY")) return null;
  return { clientEmail, privateKey };
}

const base64url = (value: Buffer | string) => Buffer.from(value).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

const memory = globalThis as unknown as { __googleToken?: { email: string; token: string; expiresAt: number } };

async function accessToken(account: ServiceAccount) {
  const cached = memory.__googleToken;
  if (cached && cached.email === account.clientEmail && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iss: account.clientEmail, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  let signature: string;
  try {
    signature = base64url(createSign("RSA-SHA256").update(`${header}.${claims}`).sign(account.privateKey));
  } catch {
    throw new GoogleCalendarError("La clave de Google guardada en Railway no es válida.", 401, "invalid_key");
  }
  const response = await fetch(TOKEN_URL(), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${signature}` }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !data.access_token) {
    throw new GoogleCalendarError("Google no aceptó la clave guardada en Railway. Revisa que sea la de la cuenta de servicio correcta.", 401, data.error || "token_failed");
  }
  memory.__googleToken = { email: account.clientEmail, token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

/** Forget the cached token (tests, or after the key changes). */
export function forgetGoogleToken() {
  delete memory.__googleToken;
}

async function call<T>(account: ServiceAccount, method: string, path: string, body?: unknown): Promise<T | null> {
  const token = await accessToken(account);
  const response = await fetch(`${API_BASE()}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (response.status === 204) return null;
  const data = (await response.json().catch(() => ({}))) as T & { error?: { message?: string; errors?: { reason?: string }[] } };
  if (!response.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    throw new GoogleCalendarError(friendly(response.status, reason), response.status, reason);
  }
  return data;
}

function friendly(status: number, reason?: string) {
  if (status === 404) return "No encontramos ese calendario, o no está compartido con la cuenta de servicio.";
  if (status === 403) return reason === "rateLimitExceeded" || reason === "userRateLimitExceeded"
    ? "Google pidió esperar un momento; se reintenta solo."
    : "El calendario está compartido sin permiso para hacer cambios. Compártelo con «Hacer cambios en eventos».";
  if (status === 401) return "Google no aceptó la clave guardada en Railway.";
  if (status === 410) return "El evento ya no existe en Google Calendar.";
  return `Google Calendar respondió con un error (${status}). Se reintenta solo.`;
}

export type CalendarEvent = {
  summary: string;
  description: string;
  location?: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  extendedProperties?: { private: Record<string, string> };
  colorId?: string;
};

const calendarPath = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}`;

export async function insertEvent(account: ServiceAccount, calendarId: string, event: CalendarEvent) {
  const created = await call<{ id: string }>(account, "POST", `${calendarPath(calendarId)}/events`, event);
  if (!created?.id) throw new GoogleCalendarError("Google Calendar no devolvió el evento.", 502);
  return created.id;
}

export async function updateEvent(account: ServiceAccount, calendarId: string, eventId: string, event: CalendarEvent) {
  await call(account, "PUT", `${calendarPath(calendarId)}/events/${encodeURIComponent(eventId)}`, event);
}

/** Removing an event that is already gone counts as done. */
export async function deleteEvent(account: ServiceAccount, calendarId: string, eventId: string) {
  try {
    await call(account, "DELETE", `${calendarPath(calendarId)}/events/${encodeURIComponent(eventId)}`);
  } catch (error) {
    if (error instanceof GoogleCalendarError && (error.status === 404 || error.status === 410)) return;
    throw error;
  }
}

/** Reads the calendar's name, to check that it is shared with the account. */
export async function calendarInfo(account: ServiceAccount, calendarId: string) {
  const data = await call<{ summary?: string; timeZone?: string }>(account, "GET", calendarPath(calendarId));
  return { summary: data?.summary ?? calendarId, timeZone: data?.timeZone ?? null };
}
