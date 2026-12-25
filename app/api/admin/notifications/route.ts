import type { NotificationOutbox, Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiHandler, jsonResponse } from "@/lib/http";
import {
  maskDestination,
  MAX_NOTIFICATION_ATTEMPTS,
  NEEDS_STAFF,
  operatorStatus,
  type FailureKind,
  type OperatorStatus,
} from "@/lib/notifications/failures";
import { notificationChannelStatus } from "@/lib/notifications/service";

const needsStaff = [...NEEDS_STAFF] as string[];

/** Prisma filters for each status staff see. */
const filters: Record<OperatorStatus, Prisma.NotificationOutboxWhereInput> = {
  queued: { status: "PENDING" },
  sending: { status: "PROCESSING" },
  sent: { status: "SENT" },
  failed: {
    status: "FAILED",
    attempts: { lt: MAX_NOTIFICATION_ATTEMPTS },
    OR: [{ failureKind: null }, { failureKind: { notIn: needsStaff } }],
  },
  exhausted: {
    status: "FAILED",
    OR: [{ attempts: { gte: MAX_NOTIFICATION_ATTEMPTS } }, { failureKind: { in: needsStaff } }],
  },
};

function retryable(row: Pick<NotificationOutbox, "type" | "status" | "failureKind">, appointmentStart: Date | null, now: Date) {
  if (row.type === "CUSTOMER_LOGIN_CODE") return false;
  if (row.status !== "FAILED") return false;
  if (row.type === "REMINDER" && appointmentStart && appointmentStart <= now) return false;
  return true;
}

/**
 * Message log for the front desk. Shows what is needed to follow up and never
 * the message text, login codes or full contact data.
 */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("notifications:read");
    const url = new URL(request.url);
    const status = url.searchParams.get("status") as OperatorStatus | null;
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
    const where = status && status in filters ? filters[status] : {};
    const now = new Date();
    const [rows, ...counts] = await Promise.all([
      db.notificationOutbox.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          type: true,
          channel: true,
          recipient: true,
          status: true,
          attempts: true,
          failureKind: true,
          lastError: true,
          lastAttemptAt: true,
          nextAttemptAt: true,
          sentAt: true,
          createdAt: true,
          appointment: { select: { reference: true, startAt: true } },
        },
      }),
      ...(Object.keys(filters) as OperatorStatus[]).map((key) => db.notificationOutbox.count({ where: filters[key] })),
    ]);
    const keys = Object.keys(filters) as OperatorStatus[];
    return jsonResponse({
      channel: notificationChannelStatus(),
      maxAttempts: MAX_NOTIFICATION_ATTEMPTS,
      counts: Object.fromEntries(keys.map((key, index) => [key, counts[index]])),
      items: rows.map((row) => {
        const state = operatorStatus(row);
        return {
          id: row.id,
          type: row.type,
          channel: row.channel,
          destination: maskDestination(row.recipient),
          appointmentReference: row.appointment?.reference ?? null,
          status: state,
          attempts: row.attempts,
          failureKind: row.failureKind as FailureKind | null,
          // Rows from before 1.4.0 may hold raw provider text; show it only once it is a safe reason.
          reason: row.status === "SENT" ? null : row.failureKind ? row.lastError : row.lastError ? "Error registrado antes de esta versión; revisa el canal o reintenta." : null,
          lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
          nextAttemptAt: state === "failed" || state === "queued" ? row.nextAttemptAt.toISOString() : null,
          sentAt: row.sentAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          canRetry: retryable(row, row.appointment?.startAt ?? null, now),
          needsConfirmation: row.failureKind === "UNCERTAIN",
          guidance:
            row.type === "CUSTOMER_LOGIN_CODE" && row.status === "FAILED"
              ? "Los códigos de acceso no se reenvían: pide a la clienta que solicite uno nuevo."
              : null,
        };
      }),
    });
  });
}
