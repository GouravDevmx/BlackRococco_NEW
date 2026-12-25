import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { validateScheduleWindows, type ScheduleInput } from "@/lib/schedules";
import { getSalonSettings } from "@/lib/settings";
import {
  dateStringInTimeZone,
  dayOfWeekForLocalDate,
  minutesInTimeZone,
} from "@/lib/timezone";
import {
  lockTechnicianConfiguration,
  withSerializableRetry,
} from "@/lib/transaction";

const scheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startMinutes: z.number().int().min(0).max(1439),
  endMinutes: z.number().int().min(1).max(1440),
});
const technicianFields = z.object({
  name: z.string().trim().min(2).max(100),
  bio: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  active: z.boolean().default(true),
  serviceIds: z.array(z.string().min(1)).max(100).default([]),
  schedules: z.array(scheduleSchema).max(50).default([]),
});
const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(2).max(100).optional(),
  bio: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  active: z.boolean().optional(),
  serviceIds: z.array(z.string().min(1)).max(100).optional(),
  schedules: z.array(scheduleSchema).max(50).optional(),
});

const technicianInclude = {
  services: { select: { serviceId: true } },
  schedules: { orderBy: [{ dayOfWeek: "asc" as const }, { startMinutes: "asc" as const }] },
  timeOff: {
    where: { active: true, endAt: { gte: new Date() } },
    orderBy: { startAt: "asc" as const },
    take: 20,
  },
  staffUser: { select: { id: true, email: true, role: true, active: true } },
};

async function technicianList() {
  return db.technician.findMany({
    orderBy: { name: "asc" },
    include: technicianInclude,
  });
}

type ScheduledAppointment = {
  reference: string;
  serviceId: string;
  startAt: Date;
  endAt: Date;
  bookedDurationMinutes: number;
};

function assertScheduleChangeSafe(input: {
  appointments: ScheduledAppointment[];
  active: boolean;
  serviceIds?: string[];
  schedules?: ScheduleInput[];
  timezone: string;
}) {
  const first = input.appointments[0];
  if (!input.active && first) {
    throw new AppError(
      `La especialista tiene la cita ${first.reference}. Reprograma o cancela sus citas antes de desactivarla.`,
      409,
      "TECHNICIAN_HAS_APPOINTMENTS",
    );
  }

  if (input.serviceIds) {
    const allowed = new Set(input.serviceIds);
    const conflict = input.appointments.find((appointment) => !allowed.has(appointment.serviceId));
    if (conflict) {
      throw new AppError(
        `La cita ${conflict.reference} usa un servicio que intentas retirar. Reprograma o cancela la cita primero.`,
        409,
        "TECHNICIAN_SERVICE_IN_USE",
      );
    }
  }

  if (input.schedules) {
    for (const appointment of input.appointments) {
      const localDate = dateStringInTimeZone(appointment.startAt, input.timezone);
      const dayOfWeek = dayOfWeekForLocalDate(localDate);
      const startMinutes = minutesInTimeZone(appointment.startAt, input.timezone);
      const fits = input.schedules.some(
        (window) =>
          window.dayOfWeek === dayOfWeek &&
          window.startMinutes <= startMinutes &&
          startMinutes + appointment.bookedDurationMinutes <= window.endMinutes,
      );
      if (!fits) {
        throw new AppError(
          `El nuevo horario dejaría fuera la cita ${appointment.reference}. Reprográmala antes de guardar.`,
          409,
          "SCHEDULE_CONFLICTS_WITH_APPOINTMENT",
        );
      }
    }
  }
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!await requireStaff()) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    return jsonResponse({ technicians: await technicianList() });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("team:write");
    const parsed = technicianFields.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de la especialista.", 400, "INVALID_TECHNICIAN_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const schedules = validateScheduleWindows(parsed.data.schedules);
    const uniqueServiceIds = [...new Set(parsed.data.serviceIds)];
    const services = await db.service.count({ where: { id: { in: uniqueServiceIds } } });
    if (services !== uniqueServiceIds.length) {
      throw new AppError("Uno de los servicios no existe.", 400, "INVALID_SERVICE_SELECTION");
    }
    const technician = await db.$transaction(async (tx) => {
      const created = await tx.technician.create({
        data: {
          name: parsed.data.name,
          bio: parsed.data.bio || null,
          active: parsed.data.active,
          services: { create: uniqueServiceIds.map((serviceId) => ({ serviceId })) },
          schedules: { create: schedules },
        },
        include: technicianInclude,
      });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "technician.create",
        entityType: "Technician",
        entityId: created.id,
        details: { name: created.name },
      });
      return created;
    });
    return jsonResponse({ technician }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("team:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de la especialista.", 400, "INVALID_TECHNICIAN_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const { id, serviceIds, schedules: scheduleInput, ...patch } = parsed.data;
    const schedules = scheduleInput === undefined ? undefined : validateScheduleWindows(scheduleInput);
    const uniqueServiceIds: string[] | undefined =
      serviceIds === undefined ? undefined : [...new Set<string>(serviceIds)];
    const settings = await getSalonSettings();

    const technician = await withSerializableRetry(async (tx) => {
      await lockTechnicianConfiguration(tx, id);
      const current = await tx.technician.findUnique({ where: { id } });
      if (!current) throw new AppError("Especialista no encontrada.", 404, "TECHNICIAN_NOT_FOUND");

      if (uniqueServiceIds !== undefined) {
        const count = await tx.service.count({ where: { id: { in: uniqueServiceIds } } });
        if (count !== uniqueServiceIds.length) {
          throw new AppError("Uno de los servicios no existe.", 400, "INVALID_SERVICE_SELECTION");
        }
      }

      if (patch.active === false || uniqueServiceIds !== undefined || schedules !== undefined) {
        const scheduledItems = await tx.appointmentItem.findMany({
          where: {
            technicianId: id,
            appointment: {
              status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] },
            },
            endAt: { gt: new Date() },
          },
          select: {
            serviceId: true,
            startAt: true,
            endAt: true,
            bookedDurationMinutes: true,
            appointment: { select: { reference: true } },
          },
          orderBy: { startAt: "asc" },
        });
        const appointments = scheduledItems.map((item) => ({
          reference: item.appointment.reference,
          serviceId: item.serviceId,
          startAt: item.startAt,
          endAt: item.endAt,
          bookedDurationMinutes: item.bookedDurationMinutes,
        }));
        assertScheduleChangeSafe({
          appointments,
          active: patch.active ?? current.active,
          serviceIds: uniqueServiceIds,
          schedules,
          timezone: settings.timezone,
        });
      }

      if (uniqueServiceIds !== undefined) {
        await tx.technicianService.deleteMany({ where: { technicianId: id } });
        if (uniqueServiceIds.length) {
          await tx.technicianService.createMany({
            data: uniqueServiceIds.map((serviceId) => ({ technicianId: id, serviceId })),
          });
        }
      }
      if (schedules !== undefined) {
        await tx.workSchedule.deleteMany({ where: { technicianId: id } });
        if (schedules.length) {
          await tx.workSchedule.createMany({
            data: schedules.map((window) => ({ technicianId: id, ...window })),
          });
        }
      }
      const updated = await tx.technician.update({
        where: { id },
        data: {
          ...patch,
          ...(patch.bio !== undefined ? { bio: patch.bio || null } : {}),
        },
        include: technicianInclude,
      });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "technician.update",
        entityType: "Technician",
        entityId: id,
        details: { ...patch, serviceIds: uniqueServiceIds, schedules },
      });
      return updated;
    });
    return jsonResponse({ technician });
  });
}
