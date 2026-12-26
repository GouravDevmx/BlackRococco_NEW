import type {
  Appointment,
  Customer,
  NotificationChannel,
  NotificationOutbox,
  NotificationType,
  Prisma,
  SalonSettings,
  Technician,
} from "@prisma/client";
import { appOrigin } from "../app-url";
import { db } from "../db";
import { AppError } from "../errors";
import { utcTimestamp } from "../sql-time";
import { formatInTimeZone } from "../timezone";
import { classifyFailure, MAX_NOTIFICATION_ATTEMPTS, retryDelayMinutes, safeLastError } from "./failures";

export type NotificationAppointment = Appointment & { customer: Customer; technician: Technician };

/**
 * How client messages leave the studio (NOTIFICATION_PROVIDER):
 * - "app" (default): each message waits in the admin; staff send it with one tap from their WhatsApp.
 * - "whatsapp": sent automatically through Meta's WhatsApp Business API.
 * - "console": logged only, for development and tests.
 */
export type NotificationMode = "app" | "whatsapp" | "console";

export function notificationMode(): NotificationMode {
  const value = (process.env.NOTIFICATION_PROVIDER || "app").toLowerCase();
  if (value === "app" || value === "whatsapp" || value === "console") return value;
  throw new AppError(`Proveedor de notificaciones no soportado: ${value}`, 500, "INVALID_NOTIFICATION_PROVIDER");
}

export function whatsappApiConfigured() {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_GRAPH_VERSION);
}

/** Login codes cannot wait for staff: they only go out automatically. */
function channelFor(type: NotificationType): NotificationChannel | null {
  const mode = notificationMode();
  if (mode === "console") return "CONSOLE";
  if (mode === "whatsapp") return "WHATSAPP";
  return type === "CUSTOMER_LOGIN_CODE" ? null : "MANUAL";
}

/** The private link that opens a booking without an account. */
function manageUrl(managementToken: string) {
  return `${appOrigin()}/appointment/manage#${encodeURIComponent(`m:${managementToken}`)}`;
}

type NotificationCopy = { message: string; parameters: string[] };

/**
 * Message text and the WhatsApp template parameters, in order. Templates on
 * Meta must use the same parameters: see DEPLOY.md, "WhatsApp templates".
 */
function copyFor(type: NotificationType, appointment: NotificationAppointment, settings: SalonSettings, link: string | null): NotificationCopy {
  const name = appointment.customer.name.split(" ")[0];
  const date = formatInTimeZone(appointment.startAt, settings.timezone, settings.locale, { dateStyle: "full", timeStyle: "short" });
  // "12:00 p.m." already ends in a period: never write "p.m..".
  const dateEnd = date.endsWith(".") ? date : `${date}.`;
  const service = appointment.bookedServiceName;
  const reference = appointment.reference;
  const technician = appointment.technician.name;
  const linkLine = link ? ` Consulta o cancela tu cita aquí: ${link}` : "";
  switch (type) {
    case "BOOKING_RECEIVED":
      return {
        message: `Hola ${name}, recibimos tu reserva ${reference} en ${settings.name}: ${service}, ${dateEnd} Te confirmamos en cuanto recibamos tu anticipo.${linkLine}`,
        parameters: [name, reference, service, date, ...(link ? [link] : [])],
      };
    case "BOOKING_CONFIRMED":
      return {
        message: `Hola ${name}, tu cita ${reference} en ${settings.name} está confirmada: ${service} con ${technician}, ${dateEnd}${linkLine}`,
        parameters: [name, reference, service, technician, date, ...(link ? [link] : [])],
      };
    case "PAYMENT_RECEIVED":
      return {
        message: `Hola ${name}, recibimos tu anticipo. Tu cita ${reference} queda confirmada: ${service}, ${dateEnd}`,
        parameters: [name, reference, service, date],
      };
    case "BOOKING_RESCHEDULED":
      return {
        message: `Hola ${name}, cambiamos tu cita ${reference}: ${service} con ${technician}, ${dateEnd}`,
        parameters: [name, reference, service, technician, date],
      };
    case "REMINDER":
      return {
        message: `Hola ${name}, te recordamos tu cita en ${settings.name} mañana: ${service} con ${technician}, ${dateEnd} ¡Te esperamos!`,
        parameters: [name, service, technician, date],
      };
    case "BOOKING_CANCELLED":
      return {
        message: `Hola ${name}, tu cita ${reference} (${service}, ${date}) quedó cancelada.`,
        parameters: [name, reference, service, date],
      };
    default:
      throw new AppError("Tipo de notificación no soportado.", 500, "NOTIFICATION_TYPE_UNSUPPORTED");
  }
}

export async function enqueueAppointmentNotification(
  type: NotificationType,
  appointment: NotificationAppointment,
  settings: SalonSettings,
  options: { managementToken?: string } = {},
) {
  const channel = channelFor(type);
  const recipient = appointment.customer.phoneE164 || appointment.customer.phone;
  if (!channel || !recipient) return null;
  let link: string | null = null;
  if (options.managementToken) {
    try {
      link = manageUrl(options.managementToken);
    } catch {
      link = null; // No public address configured: the message goes without the link.
    }
  }
  const copy = copyFor(type, appointment, settings, link);
  const version = ["BOOKING_RESCHEDULED", "REMINDER"].includes(type) ? `:${appointment.startAt.toISOString()}` : "";
  const dedupeKey = `${type}:${appointment.id}${version}`;
  return db.notificationOutbox.upsert({
    where: { dedupeKey },
    create: {
      appointmentId: appointment.id,
      dedupeKey,
      type,
      channel,
      recipient,
      message: copy.message,
      payload: { parameters: copy.parameters },
      nextAttemptAt: new Date(),
    },
    update: {},
  });
}

/** Sends a login code; returns null when codes cannot be delivered automatically. */
export async function enqueueLoginCode(input: { recipient: string; message: string; code: string; dedupeKey: string }) {
  const channel = channelFor("CUSTOMER_LOGIN_CODE");
  if (!channel) return null;
  const payload: Prisma.InputJsonObject = { parameters: [input.code], buttonParameter: input.code };
  return db.notificationOutbox.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: {
      dedupeKey: input.dedupeKey,
      type: "CUSTOMER_LOGIN_CODE",
      channel,
      recipient: input.recipient,
      message: input.message,
      payload,
      nextAttemptAt: new Date(),
    },
    update: {},
  });
}

function templateFor(type: NotificationType): string {
  const names: Record<NotificationType, string | undefined> = {
    BOOKING_RECEIVED: process.env.WHATSAPP_TEMPLATE_BOOKING_RECEIVED,
    BOOKING_CONFIRMED: process.env.WHATSAPP_TEMPLATE_BOOKING_CONFIRMED,
    BOOKING_CANCELLED: process.env.WHATSAPP_TEMPLATE_BOOKING_CANCELLED,
    BOOKING_RESCHEDULED: process.env.WHATSAPP_TEMPLATE_BOOKING_RESCHEDULED,
    PAYMENT_RECEIVED: process.env.WHATSAPP_TEMPLATE_PAYMENT_RECEIVED,
    REMINDER: process.env.WHATSAPP_TEMPLATE_REMINDER,
    CUSTOMER_LOGIN_CODE: process.env.WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE,
  };
  const name = names[type];
  if (!name) throw new AppError(`Falta la plantilla de WhatsApp para ${type}.`, 500, "WHATSAPP_TEMPLATE_REQUIRED");
  return name;
}

async function sendWhatsApp(row: NotificationOutbox) {
  if (!whatsappApiConfigured()) {
    throw new AppError("Faltan WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID o WHATSAPP_GRAPH_VERSION.", 500, "WHATSAPP_CONFIGURATION_ERROR");
  }
  const payload = (row.payload ?? {}) as { parameters?: string[]; buttonParameter?: string };
  const components: Record<string, unknown>[] = [
    { type: "body", parameters: (payload.parameters || []).map((text) => ({ type: "text", text })) },
  ];
  // Meta "authentication" templates require the code again for the copy-code button.
  if (payload.buttonParameter && process.env.WHATSAPP_LOGIN_CODE_BUTTON !== "false") {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: payload.buttonParameter }] });
  }
  const response = await fetch(
    `https://graph.facebook.com/${encodeURIComponent(process.env.WHATSAPP_GRAPH_VERSION!)}/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: row.recipient.replace(/\D/g, ""),
        type: "template",
        template: {
          name: templateFor(row.type),
          language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "es_MX" },
          components,
        },
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new AppError("WhatsApp rechazó la notificación.", 502, "WHATSAPP_SEND_FAILED", {
      status: response.status,
      response: text.slice(0, 500),
    });
  }
}

/** Locks the automatic messages that are due now. Staff-sent (MANUAL) messages are never claimed. */
export async function claimDueNotifications(tx: Prisma.TransactionClient, now: Date, limit: number) {
  return tx.$queryRaw<NotificationOutbox[]>`
    SELECT * FROM "NotificationOutbox"
    WHERE "status" IN ('PENDING', 'FAILED')
      AND "channel" <> 'MANUAL'
      AND "nextAttemptAt" <= ${utcTimestamp(now)}
      AND "attempts" < ${MAX_NOTIFICATION_ATTEMPTS}
      -- Failures that need a person are never retried automatically.
      AND ("failureKind" IS NULL OR "failureKind" NOT IN ('PERMANENT', 'UNCERTAIN', 'EXPIRED'))
    ORDER BY "createdAt" ASC
    FOR UPDATE SKIP LOCKED
    LIMIT ${Math.max(1, Math.min(limit, 100))}
  `;
}

/** A claim older than this is treated as abandoned by a worker that stopped. */
const STALE_CLAIM_MINUTES = 15;

export async function processNotificationOutbox(limit = 20, now = new Date()) {
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MINUTES * 60_000);
  const loginCodeMinutes =
    (await db.salonSettings.findUnique({ where: { id: "primary" }, select: { customerLoginCodeMinutes: true } }))?.customerLoginCodeMinutes ?? 10;
  const rows = await db.$transaction(async (tx) => {
    // Recover claims from a worker that stopped mid-send. Console sends are retried;
    // a WhatsApp send may already have been delivered, so staff decide instead.
    await tx.notificationOutbox.updateMany({
      where: { status: "PROCESSING", updatedAt: { lte: staleBefore }, channel: "CONSOLE" },
      data: { status: "FAILED", nextAttemptAt: now, failureKind: "TIMEOUT", lastError: safeLastError("TIMEOUT", null) },
    });
    await tx.notificationOutbox.updateMany({
      where: { status: "PROCESSING", updatedAt: { lte: staleBefore }, channel: "WHATSAPP" },
      data: { status: "FAILED", failureKind: "UNCERTAIN", lastError: safeLastError("UNCERTAIN", null) },
    });
    const claimed = await claimDueNotifications(tx, now, limit);
    if (!claimed.length) return [];
    await tx.notificationOutbox.updateMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      data: { status: "PROCESSING", attempts: { increment: 1 }, lastAttemptAt: now },
    });
    return claimed;
  });

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    // A login code that expired while queued is useless: never send it late.
    if (row.type === "CUSTOMER_LOGIN_CODE" && row.createdAt.getTime() + loginCodeMinutes * 60_000 <= now.getTime()) {
      await db.notificationOutbox.update({
        where: { id: row.id },
        data: { status: "FAILED", failureKind: "EXPIRED", lastError: safeLastError("EXPIRED", null) },
      });
      failed += 1;
      continue;
    }
    try {
      if (row.channel === "WHATSAPP") await sendWhatsApp(row);
      else console.info("NOTIFICATION_SENT", { id: row.id, type: row.type, appointmentId: row.appointmentId });
      await db.notificationOutbox.update({
        where: { id: row.id },
        data: { status: "SENT", sentAt: new Date(), lastError: null, failureKind: null },
      });
      sent += 1;
    } catch (error) {
      const { kind, httpStatus } = classifyFailure(error, row.channel);
      // Server logs keep the technical detail; the row keeps only a safe reason.
      console.error("NOTIFICATION_SEND_FAILED", {
        id: row.id,
        type: row.type,
        kind,
        httpStatus,
        code: error instanceof AppError ? error.code : error instanceof Error ? error.name : "unknown",
      });
      await db.notificationOutbox.update({
        where: { id: row.id },
        data: {
          status: "FAILED",
          failureKind: kind,
          lastError: safeLastError(kind, httpStatus),
          nextAttemptAt: new Date(now.getTime() + retryDelayMinutes(row.attempts + 1) * 60_000),
        },
      });
      failed += 1;
    }
  }
  return { claimed: rows.length, sent, failed };
}

async function enqueueFor(where: Prisma.AppointmentWhereInput, type: NotificationType) {
  const settings = await db.salonSettings.findUnique({ where: { id: "primary" } });
  if (!settings) return { queued: 0 };
  const appointments = await db.appointment.findMany({ where, include: { customer: true, technician: true } });
  let queued = 0;
  for (const appointment of appointments) {
    if (await enqueueAppointmentNotification(type, appointment, settings)) queued += 1;
  }
  return { queued };
}

export function enqueueUpcomingReminders(now = new Date()) {
  const start = new Date(now.getTime() + 23 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + 25 * 60 * 60 * 1000);
  return enqueueFor({ status: "CONFIRMED", startAt: { gte: start, lt: end } }, "REMINDER");
}

export function enqueueCancellationNotifications(appointmentIds: string[]) {
  if (!appointmentIds.length) return Promise.resolve({ queued: 0 });
  return enqueueFor({ id: { in: appointmentIds }, status: "CANCELLED" }, "BOOKING_CANCELLED");
}
