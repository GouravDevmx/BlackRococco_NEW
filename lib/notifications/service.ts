import type {
  Prisma,
  Appointment,
  Customer,
  NotificationChannel,
  NotificationOutbox,
  NotificationType,
  SalonSettings,
  Service,
  Technician,
} from "@prisma/client";
import { db } from "../db";
import {
  classifyFailure,
  MAX_NOTIFICATION_ATTEMPTS,
  retryDelayMinutes,
  safeLastError,
} from "./failures";
import { utcTimestamp } from "../sql-time";
import { AppError } from "../errors";
import { formatInTimeZone } from "../timezone";

export type NotificationAppointment = Appointment & {
  customer: Customer;
  service: Service;
  technician: Technician;
};

function configuredChannel(): NotificationChannel | null {
  const provider = (process.env.NOTIFICATION_PROVIDER || "console").toLowerCase();
  if (provider === "none") return null;
  if (provider === "console") return "CONSOLE";
  if (provider === "whatsapp") return "WHATSAPP";
  if (provider === "email") return "EMAIL";
  throw new AppError(`Proveedor de notificaciones no soportado: ${provider}`, 500, "INVALID_NOTIFICATION_PROVIDER");
}

/** What the staff message log says about the configured channel. Never returns secrets. */
export function notificationChannelStatus() {
  const provider = (process.env.NOTIFICATION_PROVIDER || "console").toLowerCase();
  if (provider === "none") return { provider, sendsToClients: false, configured: false, note: "Los mensajes a clientas están desactivados." };
  if (provider === "console") return { provider, sendsToClients: false, configured: true, note: "Modo de prueba: los mensajes se registran pero no llegan a las clientas." };
  if (provider === "whatsapp") {
    const ok = Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_GRAPH_VERSION);
    return { provider, sendsToClients: ok, configured: ok, note: ok ? "Mensajes por WhatsApp." : "Faltan datos de configuración de WhatsApp." };
  }
  if (provider === "email") {
    const ok = Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
    return { provider, sendsToClients: ok, configured: ok, note: ok ? "Mensajes por correo." : "Faltan datos de configuración del correo." };
  }
  return { provider, sendsToClients: false, configured: false, note: "Proveedor de mensajes no reconocido." };
}

/** Where a customer message goes for the configured channel, or null when it cannot be delivered. */
export function customerRecipient(customer: { phoneE164: string | null; phone: string; email: string | null }) {
  const channel = configuredChannel();
  if (!channel) return null;
  if (channel === "EMAIL") return customer.email ? { channel, recipient: customer.email } : null;
  const phone = customer.phoneE164 || customer.phone;
  return phone ? { channel, recipient: phone } : null;
}

type NotificationCopy = { message: string; parameters: string[] };

function copyFor(
  type: NotificationType,
  appointment: NotificationAppointment,
  settings: SalonSettings,
): NotificationCopy {
  const date = formatInTimeZone(appointment.startAt, settings.timezone, settings.locale, {
    dateStyle: "full",
    timeStyle: "short",
  });
  const values = {
    reference: appointment.reference,
    service: appointment.bookedServiceName,
    technician: appointment.technician.name,
    date,
    salon: settings.name,
  };
  switch (type) {
    case "BOOKING_RECEIVED":
      return {
        message: `Recibimos tu reserva ${values.reference} para ${values.service} el ${values.date}. Te avisaremos cuando quede confirmada.`,
        parameters: [values.reference, values.service, values.date],
      };
    case "BOOKING_CONFIRMED":
      return {
        message: `Tu cita ${values.reference} está confirmada: ${values.service} con ${values.technician}, ${values.date}.`,
        parameters: [values.reference, values.service, values.technician, values.date],
      };
    case "BOOKING_CANCELLED":
      return {
        message: `Tu cita ${values.reference} para ${values.service} fue cancelada.`,
        parameters: [values.reference, values.service],
      };
    case "BOOKING_RESCHEDULED":
      return {
        message: `Tu cita ${values.reference} fue reprogramada: ${values.service} con ${values.technician}, ${values.date}.`,
        parameters: [values.reference, values.service, values.technician, values.date],
      };
    case "PAYMENT_RECEIVED":
      return {
        message: `Recibimos el depósito de tu cita ${values.reference}. Tu cita está confirmada para ${values.date}.`,
        parameters: [values.reference, values.date],
      };
    case "REMINDER":
      return {
        message: `Recordatorio de ${values.salon}: tu cita ${values.reference} es ${values.date} con ${values.technician}.`,
        parameters: [values.reference, values.date, values.technician],
      };
    default:
      throw new AppError("Tipo de notificación no soportado.", 500, "NOTIFICATION_TYPE_UNSUPPORTED");
  }
}

export async function enqueueAppointmentNotification(
  type: NotificationType,
  appointment: NotificationAppointment,
  settings: SalonSettings,
) {
  const channel = configuredChannel();
  if (!channel) return null;
  const recipient =
    channel === "EMAIL"
      ? appointment.customer.email
      : appointment.customer.phoneE164 || appointment.customer.phone;
  if (!recipient) return null;
  const copy = copyFor(type, appointment, settings);
  const version = ["BOOKING_RESCHEDULED", "REMINDER"].includes(type)
    ? `:${appointment.startAt.toISOString()}`
    : "";
  const dedupeKey = `${type}:${channel}:${appointment.id}${version}`;
  return db.notificationOutbox.upsert({
    where: { dedupeKey },
    create: {
      appointmentId: appointment.id,
      dedupeKey,
      type,
      channel,
      recipient,
      subject: `${settings.name}: ${type === "REMINDER" ? "recordatorio de cita" : "actualización de tu cita"}`,
      message: copy.message,
      payload: { parameters: copy.parameters },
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
    WAITLIST_SLOT_AVAILABLE: process.env.WHATSAPP_TEMPLATE_WAITLIST_SLOT_AVAILABLE,
    CUSTOMER_LOGIN_CODE: process.env.WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE,
    LOYALTY_REWARD: process.env.WHATSAPP_TEMPLATE_LOYALTY_REWARD,
    COUPON_AVAILABLE: process.env.WHATSAPP_TEMPLATE_COUPON_AVAILABLE,
  };
  const name = names[type];
  if (!name) throw new AppError(`Falta la plantilla de WhatsApp para ${type}.`, 500, "WHATSAPP_TEMPLATE_REQUIRED");
  return name;
}

async function sendWhatsApp(row: NotificationOutbox) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION;
  if (!token || !phoneNumberId || !graphVersion) {
    throw new AppError(
      "Faltan WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID o WHATSAPP_GRAPH_VERSION.",
      500,
      "WHATSAPP_CONFIGURATION_ERROR",
    );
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
    `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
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

async function sendEmail(row: NotificationOutbox) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    throw new AppError(
      "Faltan RESEND_API_KEY o EMAIL_FROM.",
      500,
      "EMAIL_CONFIGURATION_ERROR",
    );
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": row.dedupeKey || row.id,
    },
    body: JSON.stringify({
      from,
      to: [row.recipient],
      subject: row.subject || "Actualización de tu cita",
      text: row.message,
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok) {
    const text = await response.text();
    throw new AppError("El proveedor de correo rechazó la notificación.", 502, "EMAIL_SEND_FAILED", {
      status: response.status,
      response: text.slice(0, 500),
    });
  }
}

export async function enqueueCustomNotification(input: {
  type: NotificationType;
  recipient: string;
  message: string;
  subject?: string | null;
  dedupeKey: string;
  channel?: NotificationChannel;
  payload?: Prisma.InputJsonObject;
}) {
  const channel = input.channel ?? configuredChannel();
  if (!channel) return null;
  return db.notificationOutbox.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: {
      dedupeKey: input.dedupeKey,
      type: input.type,
      channel,
      recipient: input.recipient,
      subject: input.subject ?? null,
      message: input.message,
      payload: input.payload,
      nextAttemptAt: new Date(),
    },
    update: {},
  });
}

async function dispatch(row: NotificationOutbox) {
  if (row.channel === "CONSOLE") {
    console.info("NOTIFICATION_SENT", { id: row.id, type: row.type, appointmentId: row.appointmentId });
    return;
  }
  if (row.channel === "WHATSAPP") {
    await sendWhatsApp(row);
    return;
  }
  if (row.channel === "EMAIL") {
    await sendEmail(row);
    return;
  }
  throw new AppError(`Canal no implementado: ${row.channel}`, 500, "NOTIFICATION_CHANNEL_UNSUPPORTED");
}

/** Locks the notifications that are due now. Correct whatever the database session time zone is. */
export async function claimDueNotifications(tx: Prisma.TransactionClient, now: Date, limit: number) {
  return tx.$queryRaw<NotificationOutbox[]>`
    SELECT * FROM "NotificationOutbox"
    WHERE "status" IN ('PENDING', 'FAILED')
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
  const loginCodeMinutes = (await db.salonSettings.findUnique({ where: { id: "primary" }, select: { customerLoginCodeMinutes: true } }))
    ?.customerLoginCodeMinutes ?? 10;
  const rows = await db.$transaction(async (tx) => {
    // Recover claims from a worker that stopped mid-send. Email and console sends are
    // idempotent and are retried; a WhatsApp send may already have been delivered, so
    // it is marked uncertain for staff instead of being sent again.
    await tx.notificationOutbox.updateMany({
      where: { status: "PROCESSING", updatedAt: { lte: staleBefore }, channel: { in: ["EMAIL", "CONSOLE"] } },
      data: { status: "FAILED", nextAttemptAt: now, failureKind: "TIMEOUT", lastError: safeLastError("TIMEOUT", null) },
    });
    await tx.notificationOutbox.updateMany({
      where: { status: "PROCESSING", updatedAt: { lte: staleBefore }, channel: { notIn: ["EMAIL", "CONSOLE"] } },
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
    const attempts = row.attempts + 1;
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
      await dispatch(row);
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
        channel: row.channel,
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
          // PERMANENT and UNCERTAIN are excluded from claims until staff act (see claimDueNotifications).
          nextAttemptAt: new Date(now.getTime() + retryDelayMinutes(attempts) * 60_000),
        },
      });
      failed += 1;
    }
  }
  return { claimed: rows.length, sent, failed };
}

export async function enqueueUpcomingReminders(now = new Date()) {
  const start = new Date(now.getTime() + 23 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + 25 * 60 * 60 * 1000);
  const settings = await db.salonSettings.findUnique({ where: { id: "primary" } });
  if (!settings) return { queued: 0 };
  const appointments = await db.appointment.findMany({
    where: { status: "CONFIRMED", startAt: { gte: start, lt: end } },
    include: { customer: true, service: true, technician: true },
  });
  let queued = 0;
  for (const appointment of appointments) {
    const result = await enqueueAppointmentNotification("REMINDER", appointment, settings);
    if (result) queued += 1;
  }
  return { queued };
}


export async function enqueueCancellationNotifications(appointmentIds: string[]) {
  if (!appointmentIds.length) return { queued: 0 };
  const settings = await db.salonSettings.findUnique({ where: { id: "primary" } });
  if (!settings) return { queued: 0 };
  const appointments = await db.appointment.findMany({
    where: { id: { in: appointmentIds }, status: "CANCELLED" },
    include: { customer: true, service: true, technician: true },
  });
  let queued = 0;
  for (const appointment of appointments) {
    const result = await enqueueAppointmentNotification("BOOKING_CANCELLED", appointment, settings);
    if (result) queued += 1;
  }
  return { queued };
}
