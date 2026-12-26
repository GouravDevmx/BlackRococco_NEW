import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { MAX_NOTIFICATION_ATTEMPTS, NEEDS_STAFF } from "@/lib/notifications/failures";
import { notificationMode } from "@/lib/notifications/service";

const LABELS = {
  BOOKING_RECEIVED: "Reserva recibida",
  BOOKING_CONFIRMED: "Cita confirmada",
  PAYMENT_RECEIVED: "Anticipo recibido",
  BOOKING_RESCHEDULED: "Cita cambiada",
  REMINDER: "Recordatorio",
  BOOKING_CANCELLED: "Cita cancelada",
  CUSTOMER_LOGIN_CODE: "Código de acceso",
} as const;

const updateSchema = z.object({ id: z.string().min(1).max(100), action: z.enum(["sent", "dismiss"]) });

/** A message stops mattering once its visit has passed or moved on to another state. */
function stillRelevant(type: keyof typeof LABELS, appointment: { status: string; startAt: Date } | null, now: Date) {
  if (!appointment) return false;
  if (type === "BOOKING_CANCELLED") return appointment.status === "CANCELLED";
  if (appointment.startAt <= now || ["CANCELLED", "NO_SHOW", "COMPLETED"].includes(appointment.status)) return false;
  if (type === "BOOKING_RECEIVED") return appointment.status === "PENDING";
  return true;
}

/**
 * WhatsApp messages waiting for staff: all of them while the studio sends from its own
 * phone (NOTIFICATION_PROVIDER=app), and automatic ones that could not be delivered.
 */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("messages:send");
    const now = new Date();
    const rows = await db.notificationOutbox.findMany({
      where: {
        type: { not: "CUSTOMER_LOGIN_CODE" },
        createdAt: { gte: new Date(now.getTime() - 14 * 24 * 60 * 60_000) },
        OR: [
          { channel: "MANUAL", status: "PENDING" },
          { channel: "WHATSAPP", status: "FAILED", OR: [{ attempts: { gte: MAX_NOTIFICATION_ATTEMPTS } }, { failureKind: { in: [...NEEDS_STAFF] } }] },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { appointment: { select: { reference: true, status: true, startAt: true, customer: { select: { name: true } } } } },
    });
    const items = rows
      .filter((row) => stillRelevant(row.type, row.appointment, now))
      .map((row) => ({
        id: row.id,
        type: row.type,
        label: LABELS[row.type],
        clientName: row.appointment!.customer.name,
        phoneDigits: row.recipient.replace(/\D/g, ""),
        message: row.message,
        reference: row.appointment!.reference,
        startAt: row.appointment!.startAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        failed: row.channel === "WHATSAPP",
      }));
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
