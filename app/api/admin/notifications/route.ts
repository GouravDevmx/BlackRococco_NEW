import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { MAX_NOTIFICATION_ATTEMPTS, NEEDS_STAFF, type FailureKind } from "@/lib/notifications/failures";
import { notificationMode } from "@/lib/notifications/service";
import { getSalonSettings } from "@/lib/settings";
import { localToday } from "@/lib/timezone";

const LABELS = {
  BOOKING_RECEIVED: "Reserva recibida",
  BOOKING_CONFIRMED: "Cita confirmada",
  PAYMENT_RECEIVED: "Anticipo recibido",
  BOOKING_RESCHEDULED: "Cita cambiada",
  REMINDER: "Recordatorio",
  BOOKING_CANCELLED: "Cita cancelada",
  CUSTOMER_LOGIN_CODE: "Código de acceso",
  REBOOK_REMINDER: "Invitar a volver",
  WAITLIST_OPENING: "Se liberó un horario",
} as const;

const updateSchema = z.object({ id: z.string().min(1).max(100), action: z.enum(["sent", "dismiss"]) });

/** A message stops mattering once its visit has passed or moved on to another state. */
function stillRelevant(type: keyof typeof LABELS, appointment: { status: string; startAt: Date } | null, now: Date, payload?: WaitlistPayload | null, today?: string) {
  // A waitlist opening matters until its day passes; "invitar a volver" for 14 days (the query's window).
  if (type === "WAITLIST_OPENING") return Boolean(payload?.date && today && payload.date >= today);
  if (type === "REBOOK_REMINDER") return Boolean(appointment);
  if (!appointment) return false;
  if (type === "BOOKING_CANCELLED") return appointment.status === "CANCELLED";
  if (appointment.startAt <= now || ["CANCELLED", "NO_SHOW", "COMPLETED"].includes(appointment.status)) return false;
  if (type === "BOOKING_RECEIVED") return appointment.status === "PENDING";
  return true;
}

type WaitlistPayload = { clientName?: string; date?: string; startAt?: string; services?: string; waitlistEntryId?: string };
const waitlistPayload = (payload: unknown): WaitlistPayload | null => (payload && typeof payload === "object" ? (payload as WaitlistPayload) : null);

const waitingForStaff = [
  { channel: "MANUAL" as const, status: "PENDING" as const },
  { channel: "WHATSAPP" as const, status: "FAILED" as const, OR: [{ attempts: { gte: MAX_NOTIFICATION_ATTEMPTS } }, { failureKind: { in: [...NEEDS_STAFF] } }] },
];

/**
 * WhatsApp messages for staff:
 * - default: those waiting to be sent (all of them while the studio sends from its own phone,
 *   NOTIFICATION_PROVIDER=app, and automatic ones that could not be delivered);
 * - `view=sent`: what went out (or was set aside) in the last 14 days;
 * - `appointmentId`: every message of one visit, waiting or sent, for the visit's own panel.
 */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("messages:send");
    const now = new Date();
    const url = new URL(request.url);
    const appointmentId = url.searchParams.get("appointmentId")?.slice(0, 100) || "";
    const view = url.searchParams.get("view") === "sent" ? "sent" : "pending";
    const since = new Date(now.getTime() - 14 * 24 * 60 * 60_000);
    const rows = await db.notificationOutbox.findMany({
      where: appointmentId
        ? { appointmentId, type: { not: "CUSTOMER_LOGIN_CODE" } }
        : view === "sent"
          ? { type: { not: "CUSTOMER_LOGIN_CODE" }, status: "SENT", channel: { in: ["MANUAL", "WHATSAPP"] }, updatedAt: { gte: since } }
          : { type: { not: "CUSTOMER_LOGIN_CODE" }, createdAt: { gte: since }, OR: waitingForStaff },
      orderBy: view === "sent" && !appointmentId ? { updatedAt: "desc" } : { createdAt: "asc" },
      take: 100,
      include: { appointment: { select: { id: true, reference: true, status: true, startAt: true, bookedServiceName: true, customer: { select: { name: true } } } } },
    });
    const settings = await getSalonSettings();
    const today = localToday(settings.timezone, now);
    const waiting = (row: (typeof rows)[number]) =>
      (row.channel === "MANUAL" && row.status === "PENDING") ||
      (row.channel === "WHATSAPP" && row.status === "FAILED" && (row.attempts >= MAX_NOTIFICATION_ATTEMPTS || (row.failureKind !== null && NEEDS_STAFF.has(row.failureKind as FailureKind))));
    const items = rows
      .filter((row) => (row.appointment || row.type === "WAITLIST_OPENING") && (appointmentId || view === "sent" || stillRelevant(row.type, row.appointment, now, waitlistPayload(row.payload), today)))
      .map((row) => {
        // A waitlist message has no visit yet: who and when come from the request.
        const extra = row.appointment ? null : waitlistPayload(row.payload);
        return {
          id: row.id,
          type: row.type,
          label: LABELS[row.type],
          clientName: row.appointment?.customer.name ?? extra?.clientName ?? "",
          phoneDigits: row.recipient.replace(/\D/g, ""),
          message: row.message,
          reference: row.appointment?.reference ?? "",
          appointmentId: row.appointment?.id ?? null,
          services: row.appointment?.bookedServiceName ?? extra?.services ?? "",
          startAt: row.appointment?.startAt.toISOString() ?? extra?.startAt ?? row.createdAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          failed: row.channel === "WHATSAPP" && row.status === "FAILED",
          state: waiting(row) ? (stillRelevant(row.type, row.appointment, now, waitlistPayload(row.payload), today) ? "pending" : "outdated") : row.status === "SENT" ? (row.lastError === "Descartado por el personal." ? "dismissed" : "sent") : "queued",
          sentAt: row.sentAt?.toISOString() ?? null,
        };
      });
    return jsonResponse({ mode: notificationMode(), items });
  });
}

/** Staff confirm they sent the message from their WhatsApp, or that it is not needed. */
export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("messages:send");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Aviso inválido.", 400, "INVALID_NOTIFICATION_INPUT");
    const updated = await db.notificationOutbox.updateMany({
      where: { id: parsed.data.id, status: { in: ["PENDING", "FAILED"] }, type: { not: "CUSTOMER_LOGIN_CODE" } },
      data: {
        status: "SENT",
        sentAt: new Date(),
        failureKind: null,
        lastError: parsed.data.action === "dismiss" ? "Descartado por el personal." : "Enviado por el personal desde WhatsApp.",
      },
    });
    if (!updated.count) throw new AppError("Ese aviso ya no está pendiente.", 409, "NOTIFICATION_NOT_PENDING");
    return jsonResponse({ ok: true });
  });
}
