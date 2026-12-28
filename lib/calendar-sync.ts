import type { Appointment, AppointmentStatus } from "@prisma/client";
import { db } from "./db";
import { configuredAppUrl } from "./app-url";
import { formatMoney } from "./format-money";
import { getSalonSettings } from "./settings";
import { type CalendarEvent, deleteEvent, GoogleCalendarError, insertEvent, serviceAccount, updateEvent } from "./google-calendar";

/**
 * 1.18: keeps the salon's Google Calendar in step with the agenda. The database raises an
 * appointment's calendarVersion whenever its status, time or services change (see the 1.18
 * migration); this job, run every minute by the built-in scheduler, brings each changed cita's
 * event up to date and records the version it synced. A cita has an event while it is confirmed
 * (and after: arrived, in service, completed, no-show); pending or cancelled citas have none.
 */
const SHOWN: AppointmentStatus[] = ["CONFIRMED", "CHECKED_IN", "IN_SERVICE", "COMPLETED", "NO_SHOW"];
/** Connecting the calendar later adds upcoming citas, not old ones. */
const BACKFILL_AFTER_MS = 24 * 60 * 60_000;
const BACKOFF_MINUTES = [1, 2, 5, 15, 30, 60];

export async function calendarStatus() {
  const settings = await getSalonSettings(undefined, { fresh: true });
  const account = serviceAccount();
  const [pending, failing, last] = await Promise.all([
    db.appointment.count({ where: { calendarVersion: { gt: db.appointment.fields.calendarSyncedVersion } } }),
    db.appointment.findFirst({ where: { calendarSyncError: { not: null } }, orderBy: { updatedAt: "desc" }, select: { calendarSyncError: true, reference: true } }),
    db.appointment.findFirst({ where: { googleEventId: { not: null } }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
  ]);
  return {
    keyReady: Boolean(account),
    serviceAccountEmail: account?.clientEmail ?? null,
    calendarId: settings.googleCalendarId,
    connected: Boolean(account && settings.googleCalendarId),
    pending,
    lastError: failing ? { reference: failing.reference, message: failing.calendarSyncError } : null,
    lastEventAt: last?.updatedAt.toISOString() ?? null,
  };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

function load(id: string) {
  return db.appointment.findUnique({
    where: { id },
    include: {
      customer: { select: { name: true, phoneE164: true, phone: true } },
      technician: { select: { name: true } },
      items: { orderBy: { position: "asc" }, include: { technician: { select: { name: true } } } },
    },
  });
}

/** What the salon sees in its calendar: services and client in the title, the rest in the notes. */
export function eventFor(appointment: Loaded, settings: { timezone: string; locale: string; currency: string; address: string; name: string }): CalendarEvent {
  const money = (cents: number) => formatMoney(cents, settings.locale, settings.currency);
  const clock = (date: Date) => new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, hour: "numeric", minute: "2-digit" }).format(date);
  const services = appointment.items.length ? appointment.items.map((item) => item.bookedServiceName) : [appointment.bookedServiceName];
  const words = appointment.customer.name.trim().split(/\s+/);
  const client = words.length > 1 ? `${words[0]} ${words[words.length - 1].charAt(0)}.` : words[0];
  const prefix = appointment.status === "NO_SHOW" ? "No asistió · " : appointment.status === "COMPLETED" ? "✓ " : "";
  const team = [...new Set(appointment.items.map((item) => item.technician?.name).filter(Boolean))].join(" y ") || appointment.technician.name;
  const lines = [
    `Clienta: ${appointment.customer.name}`,
    `Teléfono: ${appointment.customer.phoneE164 || appointment.customer.phone || "—"}`,
    "",
    ...(appointment.items.length
      ? appointment.items.map((item) => `${clock(item.startAt)}–${clock(item.endAt)} · ${item.bookedServiceName}${item.technician?.name ? ` · ${item.technician.name}` : ""}`)
      : [appointment.bookedServiceName]),
    "",
    `Total: ${money(appointment.bookedPriceCents)}${appointment.bookedDepositCents ? ` · anticipo ${money(appointment.bookedDepositCents)}` : ""}`,
    ...(appointment.notes ? [`Notas: ${appointment.notes}`] : []),
    `Referencia: ${appointment.reference}`,
  ];
  const admin = configuredAppUrl();
  if (admin) lines.push(`Agenda: ${admin.replace(/\/$/, "")}/admin`);
  return {
    summary: `${prefix}${services.join(" + ")} · ${client} (${team})`,
    description: lines.join("\n"),
    ...(settings.address ? { location: settings.address } : {}),
    start: { dateTime: appointment.startAt.toISOString(), timeZone: settings.timezone },
    end: { dateTime: appointment.endAt.toISOString(), timeZone: settings.timezone },
    extendedProperties: { private: { blackRococoAppointment: appointment.id, reference: appointment.reference } },
  };
}

function nextTry(attempts: number) {
  return new Date(Date.now() + BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length - 1)] * 60_000);
}

/** Brings up to `limit` changed citas into the calendar. Does nothing until the calendar is connected. */
export async function syncCalendar(limit = 25) {
  const account = serviceAccount();
  const settings = await getSalonSettings(undefined, { fresh: true });
  const calendarId = settings.googleCalendarId;
  if (!account || !calendarId) return { connected: false, synced: 0, failed: 0 };

  const now = new Date();
  const due: Pick<Appointment, "id" | "calendarVersion">[] = await db.appointment.findMany({
    where: {
      calendarVersion: { gt: db.appointment.fields.calendarSyncedVersion },
      OR: [{ calendarNextTryAt: null }, { calendarNextTryAt: { lte: now } }],
    },
    orderBy: { startAt: "asc" },
    take: limit,
    select: { id: true, calendarVersion: true },
  });

  let synced = 0;
  let failed = 0;
  for (const row of due) {
    const appointment = await load(row.id);
    if (!appointment) continue;
    const version = appointment.calendarVersion;
    try {
      let eventId = appointment.googleEventId;
      const wanted = SHOWN.includes(appointment.status);
      if (wanted) {
        const event = eventFor(appointment, settings);
        if (eventId) {
          try {
            await updateEvent(account, calendarId, eventId, event);
          } catch (error) {
            // Deleted by hand in Google Calendar: put it back.
            if (error instanceof GoogleCalendarError && (error.status === 404 || error.status === 410)) eventId = await insertEvent(account, calendarId, event);
            else throw error;
          }
        } else if (appointment.endAt.getTime() > now.getTime() - BACKFILL_AFTER_MS) {
          eventId = await insertEvent(account, calendarId, event);
        }
      } else if (eventId) {
        await deleteEvent(account, calendarId, eventId);
        eventId = null;
      }
      // The version read, not the current one: a change made meanwhile is synced on the next run.
      await db.appointment.update({
        where: { id: appointment.id },
        data: { googleEventId: eventId, calendarSyncedVersion: version, calendarSyncAttempts: 0, calendarNextTryAt: null, calendarSyncError: null },
      });
      synced += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof GoogleCalendarError ? error.message : "No se pudo conectar con Google Calendar. Se reintenta solo.";
      console.error("CALENDAR_SYNC_FAILED", { reference: appointment.reference, status: error instanceof GoogleCalendarError ? error.status : null });
      await db.appointment.update({
        where: { id: appointment.id },
        data: { calendarSyncAttempts: { increment: 1 }, calendarNextTryAt: nextTry(appointment.calendarSyncAttempts), calendarSyncError: message.slice(0, 300) },
      });
      // The key or the sharing is wrong: every other cita would fail the same way.
      if (error instanceof GoogleCalendarError && [401, 403, 404].includes(error.status) && error.reason !== "rateLimitExceeded") break;
    }
  }
  return { connected: true, synced, failed };
}
