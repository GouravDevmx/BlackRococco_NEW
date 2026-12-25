import { createHash } from "node:crypto";
import type { VisitLayout } from "@prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import {
  addLocalDays,
  compareLocalDates,
  dayOfWeekForLocalDate,
  isValidLocalDate,
  localDayBounds,
  localToday,
} from "../timezone";
import { withSerializableRetry } from "../transaction";
import { cleanupExpiredReservations } from "./slot-policy";
import {
  buildVisitPlans,
  type RequestedService,
  type VisitPlan,
} from "./visit-plan";

export type AvailabilityPlanItem = {
  position: number;
  serviceId: string;
  serviceName: string;
  serviceCategory: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianId: string;
  technicianName: string;
  startAt: string;
  endAt: string;
};

export type AvailabilityPlan = {
  id: string;
  layout: VisitLayout;
  startAt: string;
  endAt: string;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: AvailabilityPlanItem[];
};

function serializePlan(plan: VisitPlan): AvailabilityPlan {
  const canonical = [
    plan.layout,
    plan.startAt.toISOString(),
    plan.endAt.toISOString(),
    ...plan.items.map(
      (item) =>
        `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}:${item.endAt.toISOString()}`,
    ),
  ].join("|");
  return {
    id: createHash("sha256").update(canonical).digest("base64url").slice(0, 24),
    layout: plan.layout,
    startAt: plan.startAt.toISOString(),
    endAt: plan.endAt.toISOString(),
    visitDurationMinutes: plan.visitDurationMinutes,
    totalPriceCents: plan.totalPriceCents,
    totalDepositCents: plan.totalDepositCents,
    items: plan.items.map((item) => ({
      position: item.position,
      serviceId: item.serviceId,
      serviceName: item.serviceName,
      serviceCategory: item.serviceCategory,
      priceCents: item.priceCents,
      durationMinutes: item.durationMinutes,
      depositCents: item.depositCents,
      technicianId: item.technicianId,
      technicianName: item.technicianName,
      startAt: item.startAt.toISOString(),
      endAt: item.endAt.toISOString(),
    })),
  };
}

export async function getAvailability(input: {
  services: RequestedService[];
  layout: VisitLayout;
  date: string;
  now?: Date;
  excludeAppointmentId?: string;
  limit?: number;
}): Promise<{
  plans: AvailabilityPlan[];
  timezone: string;
  date: string;
  layout: VisitLayout;
}> {
  const now = input.now ?? new Date();
  const settings = await getSalonSettings();
  if (!isValidLocalDate(input.date)) {
    throw new AppError("Selecciona una fecha válida.", 400, "INVALID_DATE");
  }
  if (!input.services.length || input.services.length > 6) {
    throw new AppError(
      "Selecciona entre uno y seis servicios.",
      400,
      "INVALID_SERVICE_SELECTION",
    );
  }
  if (new Set(input.services.map((item) => item.serviceId)).size !== input.services.length) {
    throw new AppError(
      "Cada servicio puede seleccionarse una sola vez por cita.",
      400,
      "DUPLICATE_SERVICE_SELECTION",
    );
  }

  const today = localToday(settings.timezone, now);
  const latest = addLocalDays(today, settings.bookingHorizonDays);
  if (compareLocalDates(input.date, today) < 0 || compareLocalDates(input.date, latest) > 0) {
    throw new AppError(
      "La fecha está fuera del periodo disponible para reservar.",
      400,
      "DATE_OUT_OF_RANGE",
    );
  }

  const serviceIds = input.services.map((item) => item.serviceId);
  const serviceRows = await db.service.findMany({
    where: { id: { in: serviceIds }, active: true },
  });
  if (serviceRows.length !== serviceIds.length) {
    throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SERVICE");
  }

  await withSerializableRetry((tx) => cleanupExpiredReservations(tx, now));

  const dayOfWeek = dayOfWeekForLocalDate(input.date);
  const { start: dayStart, end: dayEnd } = localDayBounds(input.date, settings.timezone);
  const requestedTechnicianIds = input.services
    .map((item) => item.technicianId)
    .filter((value): value is string => Boolean(value));
  const technicians = await db.technician.findMany({
    where: {
      active: true,
      services: { some: { serviceId: { in: serviceIds } } },
      schedules: { some: { dayOfWeek } },
    },
    include: {
      services: { where: { serviceId: { in: serviceIds } }, select: { serviceId: true } },
      schedules: { where: { dayOfWeek }, orderBy: { startMinutes: "asc" } },
      timeOff: {
        where: { active: true, startAt: { lt: dayEnd }, endAt: { gt: dayStart } },
        select: { startAt: true, endAt: true },
      },
    },
    orderBy: { name: "asc" },
  });

  if (requestedTechnicianIds.length) {
    const availableIds = new Set(technicians.map((technician) => technician.id));
    for (const request of input.services) {
      if (!request.technicianId) continue;
      const technician = technicians.find((item) => item.id === request.technicianId);
      if (
        !availableIds.has(request.technicianId) ||
        !technician?.services.some((item) => item.serviceId === request.serviceId)
      ) {
        throw new AppError(
          "Una especialista seleccionada no ofrece el servicio indicado ese día.",
          400,
          "INVALID_TECHNICIAN",
        );
      }
    }
  }

  const technicianIds = technicians.map((technician) => technician.id);
  const [appointmentItems, holdItems] = await Promise.all([
    db.appointmentItem.findMany({
      where: {
        technicianId: { in: technicianIds },
        blocksSchedule: true,
        ...(input.excludeAppointmentId ? { appointmentId: { not: input.excludeAppointmentId } } : {}),
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      select: { technicianId: true, startAt: true, endAt: true },
    }),
    db.bookingHoldItem.findMany({
      where: {
        technicianId: { in: technicianIds },
        bookingHold: { expiresAt: { gt: now } },
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      select: { technicianId: true, startAt: true, endAt: true },
    }),
  ]);

  const plans = buildVisitPlans({
    date: input.date,
    timezone: settings.timezone,
    dayOfWeek,
    slotMinutes: settings.slotMinutes,
    minimumStart: new Date(now.getTime() + settings.minLeadMinutes * 60_000),
    layout: input.layout,
    requests: input.services,
    services: serviceRows.map((service) => ({
      id: service.id,
      name: service.name,
      category: service.category,
      priceCents: service.priceCents,
      durationMinutes: service.durationMinutes,
      depositCents: service.depositCents,
    })),
    technicians: technicians.map((technician) => ({
      id: technician.id,
      name: technician.name,
      serviceIds: technician.services.map((item) => item.serviceId),
      schedules: technician.schedules,
      timeOff: technician.timeOff,
    })),
    busy: [...appointmentItems, ...holdItems],
    limit: input.limit,
  }).map(serializePlan);

  return { plans, timezone: settings.timezone, date: input.date, layout: input.layout };
}
