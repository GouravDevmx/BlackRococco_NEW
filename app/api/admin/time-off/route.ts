import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";
import {
  dateStringInTimeZone,
  isValidLocalDate,
  zonedDateTimeToUtc,
} from "@/lib/timezone";
import {
  lockTechnicianConfiguration,
  withSerializableRetry,
} from "@/lib/transaction";

const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const createSchema = z.object({
  technicianId: z.string().min(1),
  startAt: z.string().datetime({ offset: true }).optional(),
  endAt: z.string().datetime({ offset: true }).optional(),
  startLocal: localDateTime.optional(),
  endLocal: localDateTime.optional(),
  reason: z.string().trim().max(300).optional(),
}).refine((value) => Boolean((value.startAt && value.endAt) || (value.startLocal && value.endLocal)), {
  message: "Se requiere un periodo completo.",
});
const deleteSchema = z.object({ id: z.string().min(1) });

function localToUtc(value: string, timezone: string) {
  const [date, time] = value.split("T");
  if (!isValidLocalDate(date)) throw new AppError("La fecha de ausencia no es válida.", 400, "INVALID_TIME_OFF_DATE");
  const [hour, minute] = time.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new AppError("La hora de ausencia no es válida.", 400, "INVALID_TIME_OFF_TIME");
  }
  try {
    return zonedDateTimeToUtc(date, hour * 60 + minute, timezone);
  } catch {
    throw new AppError("La hora no existe en la zona horaria del salón.", 400, "INVALID_TIME_OFF_TIMEZONE");
  }
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("team:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Periodo de ausencia inválido.", 400, "INVALID_TIME_OFF_INPUT");
    const settings = await getSalonSettings();
    const startAt = parsed.data.startAt
      ? new Date(parsed.data.startAt)
      : localToUtc(parsed.data.startLocal!, settings.timezone);
    const endAt = parsed.data.endAt
      ? new Date(parsed.data.endAt)
      : localToUtc(parsed.data.endLocal!, settings.timezone);
    if (startAt >= endAt) throw new AppError("La ausencia debe terminar después de iniciar.", 400, "INVALID_TIME_OFF_RANGE");
    if (endAt.getTime() - startAt.getTime() > 730 * 24 * 60 * 60 * 1000) {
      throw new AppError("El periodo de ausencia no puede exceder dos años.", 400, "TIME_OFF_TOO_LONG");
    }

    const item = await withSerializableRetry(async (tx) => {
      await lockTechnicianConfiguration(tx, parsed.data.technicianId);
      if (!await tx.technician.findUnique({ where: { id: parsed.data.technicianId } })) {
        throw new AppError("Especialista no encontrada.", 404, "TECHNICIAN_NOT_FOUND");
      }
      const conflict = await tx.appointment.findFirst({
        where: {
          technicianId: parsed.data.technicianId,
          status: { notIn: ["CANCELLED", "NO_SHOW"] },
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
        select: { reference: true },
      });
      if (conflict) {
        throw new AppError(
          `Hay una cita (${conflict.reference}) dentro de ese periodo. Reprograma o cancela la cita primero.`,
          409,
          "TIME_OFF_APPOINTMENT_CONFLICT",
        );
      }
      const created = await tx.timeOff.create({
        data: {
          technicianId: parsed.data.technicianId,
          startAt,
          endAt,
          reason: parsed.data.reason || null,
        },
      });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "time_off.create",
        entityType: "TimeOff",
        entityId: created.id,
        details: {
          technicianId: parsed.data.technicianId,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          startLocalDate: dateStringInTimeZone(startAt, settings.timezone),
        },
      });
      return created;
    });
    return jsonResponse({ timeOff: item }, { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("team:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Ausencia inválida.", 400, "INVALID_TIME_OFF_INPUT");
    await withSerializableRetry(async (tx) => {
      const item = await tx.timeOff.findUnique({ where: { id: parsed.data.id } });
      if (!item) throw new AppError("Ausencia no encontrada.", 404, "TIME_OFF_NOT_FOUND");
      await lockTechnicianConfiguration(tx, item.technicianId);
      await tx.timeOff.delete({ where: { id: item.id } });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "time_off.delete",
        entityType: "TimeOff",
        entityId: item.id,
      });
    });
    return jsonResponse({ ok: true });
  });
}
