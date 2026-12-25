import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { MAX_NOTIFICATION_ATTEMPTS } from "@/lib/notifications/failures";

const schema = z.object({
  id: z.string().trim().min(1).max(100),
  /** Required for a message that may already have been delivered. */
  confirmUncertain: z.boolean().optional(),
});

/** Puts one failed operational message back in the queue, once, with an audit record. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const staff = await requirePermission("notifications:retry");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Solicitud no válida.", 400, "INVALID_NOTIFICATION_RETRY");
    const { id, confirmUncertain } = parsed.data;
    const now = new Date();
    await db.$transaction(async (tx) => {
      const row = await tx.notificationOutbox.findUnique({
        where: { id },
        select: { id: true, type: true, status: true, attempts: true, failureKind: true, appointment: { select: { startAt: true } } },
      });
      if (!row) throw new AppError("No encontramos ese mensaje.", 404, "NOTIFICATION_NOT_FOUND");
      if (row.type === "CUSTOMER_LOGIN_CODE") {
        throw new AppError("Los códigos de acceso no se reenvían: pide a la clienta que solicite uno nuevo.", 409, "LOGIN_CODE_NOT_RETRYABLE");
      }
      if (row.type === "REMINDER" && row.appointment && row.appointment.startAt <= now) {
        throw new AppError("La cita ya pasó; este recordatorio ya no sirve.", 409, "NOTIFICATION_OBSOLETE");
      }
      if (row.failureKind === "UNCERTAIN" && !confirmUncertain) {
        throw new AppError("Confirma con la clienta que no recibió el mensaje antes de reenviarlo.", 409, "NOTIFICATION_CONFIRMATION_REQUIRED");
      }
      // Only a failed message can be queued again, so there is never a second active attempt.
      const queued = await tx.notificationOutbox.updateMany({
        where: { id, status: "FAILED" },
        data: {
          status: "PENDING",
          nextAttemptAt: now,
          failureKind: null,
          lastError: null,
          attempts: Math.min(row.attempts, MAX_NOTIFICATION_ATTEMPTS - 1),
        },
      });
      if (queued.count !== 1) throw new AppError("Ese mensaje ya está en cola o enviándose.", 409, "NOTIFICATION_ALREADY_ACTIVE");
      await writeAudit(tx, {
        staffUserId: staff.id,
        action: "notification.retry",
        entityType: "NotificationOutbox",
        entityId: id,
        details: { type: row.type, previousFailure: row.failureKind, attempts: row.attempts },
      });
    });
    return jsonResponse({ ok: true });
  });
}
