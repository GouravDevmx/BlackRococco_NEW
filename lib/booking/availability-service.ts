import { createHash } from "node:crypto";
import type { SalonSettings } from "@prisma/client";
import { categoryLabel, mainCategory, serviceCategoryInclude } from "../catalog";
import { db } from "../db";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import { addLocalDays, compareLocalDates, dayOfWeekForLocalDate, isValidLocalDate, localDayBounds, localToday } from "../timezone";
import { loadVisitBundles } from "./bundles";
import { priceVisit } from "./pricing";
import { buildVisitPlans, type PlanService, type RequestedService, type VisitPlan } from "./visit-plan";

type AvailabilityPlanItem = {
  position: number;
  serviceId: string;
  serviceName: string;
  serviceCategory: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianId: string;
  technicianName: string;
  bundleId: string | null;
  startAt: string;
  endAt: string;
};

export type AvailabilityPlan = {
  id: string;
  startAt: string;
  endAt: string;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: AvailabilityPlanItem[];
};

/** Days looked at, after an empty day, to suggest the next free ones. */
const NEXT_DATES_SCAN_DAYS = 21;
const NEXT_DATES_COUNT = 3;

function serializePlan(plan: VisitPlan): AvailabilityPlan {
  const canonical = [
    plan.startAt.toISOString(),
    plan.endAt.toISOString(),
    ...plan.items.map((item) => `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}:${item.endAt.toISOString()}`),
  ].join("|");
  return {
    id: createHash("sha256").update(canonical).digest("base64url").slice(0, 24),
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
      bundleId: item.bundleId,
      startAt: item.startAt.toISOString(),
      endAt: item.endAt.toISOString(),
    })),
  };
}

async function plansForDate(input: {
  date: string;
  services: RequestedService[];
  planServices: PlanService[];
  settings: SalonSettings;
  now: Date;
  excludeAppointmentId?: string;
  limit?: number;
}) {
  const serviceIds = input.services.map((item) => item.serviceId);
  const dayOfWeek = dayOfWeekForLocalDate(input.date);
  const { start: dayStart, end: dayEnd } = localDayBounds(input.date, input.settings.timezone);
  const technicians = await db.technician.findMany({
    where: { active: true, services: { some: { serviceId: { in: serviceIds } } }, schedules: { some: { dayOfWeek } } },
    include: {
      services: { where: { serviceId: { in: serviceIds } }, select: { serviceId: true } },
      schedules: { where: { dayOfWeek }, orderBy: { startMinutes: "asc" } },
      timeOff: { where: { active: true, startAt: { lt: dayEnd }, endAt: { gt: dayStart } }, select: { startAt: true, endAt: true } },
    },
    orderBy: { name: "asc" },
  });
  if (!technicians.length) return [];
  const technicianIds = technicians.map((technician) => technician.id);
  const [appointmentItems, holdItems] = await Promise.all([
    db.appointmentItem.findMany({
      where: {
        technicianId: { in: technicianIds },
        blocksSchedule: true,
        // An unpaid booking past its payment time no longer holds the time, even before the
        // clean-up job (or the next hold or booking) cancels it.
        NOT: { appointment: { status: "PENDING", paymentExpiresAt: { lte: input.now } } },
        ...(input.excludeAppointmentId ? { appointmentId: { not: input.excludeAppointmentId } } : {}),
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      select: { technicianId: true, startAt: true, endAt: true },
    }),
    db.bookingHoldItem.findMany({
      where: { technicianId: { in: technicianIds }, bookingHold: { expiresAt: { gt: input.now } }, startAt: { lt: dayEnd }, endAt: { gt: dayStart } },
      select: { technicianId: true, startAt: true, endAt: true },
    }),
  ]);
  return buildVisitPlans({
    date: input.date,
    timezone: input.settings.timezone,
    dayOfWeek,
    slotMinutes: input.settings.slotMinutes,
    minimumStart: new Date(input.now.getTime() + input.settings.minLeadMinutes * 60_000),
    requests: input.services,
    services: input.planServices,
    technicians: technicians.map((technician) => ({
      id: technician.id,
      name: technician.name,
      serviceIds: technician.services.map((item) => item.serviceId),
      schedules: technician.schedules,
      timeOff: technician.timeOff,
    })),
    busy: [...appointmentItems, ...holdItems],
    limit: input.limit,
  });
}

/**
 * Free visit plans for the chosen services on one day. When the day has none,
 * `nextDates` lists the next days that do (for the client, not for staff reschedules).
 */
export async function getAvailability(input: {
  services: RequestedService[];
  date: string;
  now?: Date;
  excludeAppointmentId?: string;
  limit?: number;
  suggestNextDates?: boolean;
  /** When the day has nothing, answer with the first day that does (one trip instead of two). */
  advance?: boolean;
}): Promise<{ plans: AvailabilityPlan[]; timezone: string; date: string; nextDates: string[]; advancedFrom?: string }> {
  const now = input.now ?? new Date();
  const settings = await getSalonSettings();
  if (!isValidLocalDate(input.date)) throw new AppError("Selecciona una fecha válida.", 400, "INVALID_DATE");
  if (!input.services.length || input.services.length > 6) {
    throw new AppError("Selecciona entre uno y seis servicios.", 400, "INVALID_SERVICE_SELECTION");
  }
  if (new Set(input.services.map((item) => item.serviceId)).size !== input.services.length) {
    throw new AppError("Cada servicio puede seleccionarse una sola vez por cita.", 400, "DUPLICATE_SERVICE_SELECTION");
  }
  const today = localToday(settings.timezone, now);
  const latest = addLocalDays(today, settings.bookingHorizonDays);
  if (compareLocalDates(input.date, today) < 0 || compareLocalDates(input.date, latest) > 0) {
    throw new AppError("La fecha está fuera del periodo disponible para reservar.", 400, "DATE_OUT_OF_RANGE");
  }

  const serviceIds = input.services.map((item) => item.serviceId);
  const serviceRows = await db.service.findMany({
    where: { id: { in: serviceIds }, active: true },
    include: serviceCategoryInclude,
  });
  if (serviceRows.length !== serviceIds.length) {
    throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SERVICE");
  }
  for (const request of input.services) {
    if (!request.technicianId) continue;
    const offers = await db.technicianService.findUnique({
      where: { technicianId_serviceId: { technicianId: request.technicianId, serviceId: request.serviceId } },
      select: { technician: { select: { active: true } } },
    });
    if (!offers?.technician.active) {
      throw new AppError("La especialista elegida no ofrece este servicio.", 400, "INVALID_TECHNICIAN");
    }
  }
  // Reading only: expired holds and unpaid bookings are skipped by the queries below, and
  // cleaned up by the next hold, booking or the maintenance job. No write per page view.

  const bundles = await loadVisitBundles(db, input.services);
  const priced = priceVisit(
    input.services.map((request) => ({
      serviceId: request.serviceId,
      priceCents: serviceRows.find((service) => service.id === request.serviceId)!.priceCents,
      bundleId: request.bundleId,
    })),
    bundles,
    settings,
  );
  const planServices = input.services.map((request, index) => {
    const service = serviceRows.find((row) => row.id === request.serviceId)!;
    return {
      id: service.id,
      name: service.name,
      category: categoryLabel(service),
      priceCents: priced.prices[index],
      durationMinutes: service.durationMinutes,
      depositCents: priced.deposits[index],
      ...mainCategory(service.category),
    };
  });
  const common = { services: input.services, planServices, settings, now, excludeAppointmentId: input.excludeAppointmentId };
  const plans = await plansForDate({ ...common, date: input.date, limit: input.limit });

  const nextDates: string[] = [];
  if (!plans.length && input.suggestNextDates) {
    for (let offset = 1; offset <= NEXT_DATES_SCAN_DAYS && nextDates.length < NEXT_DATES_COUNT; offset += 1) {
      const date = addLocalDays(input.date, offset);
      if (compareLocalDates(date, latest) > 0) break;
      if ((await plansForDate({ ...common, date, limit: 1 })).length) nextDates.push(date);
    }
  }
  if (!plans.length && input.advance && nextDates.length) {
    const advanced = await plansForDate({ ...common, date: nextDates[0], limit: input.limit });
    if (advanced.length) return { plans: advanced.map(serializePlan), timezone: settings.timezone, date: nextDates[0], nextDates: [], advancedFrom: input.date };
  }
  return { plans: plans.map(serializePlan), timezone: settings.timezone, date: input.date, nextDates };
}


/** Days looked at for the home page's "next free time". */
const NEXT_OPEN_SCAN_DAYS = 7;
const nextOpenCache = new Map<string, { at: number; value: { serviceId: string; startAt: string } | null }>();

/**
 * The next free start time for one service (for the home page). It reads only
 * (no clean-up of expired holds) and is kept for one minute, so a busy home
 * page never adds load to booking. Null when nothing is free in the next week.
 */
export async function nextOpenTime(serviceId: string, now = new Date()) {
  const cached = nextOpenCache.get(serviceId);
  if (cached && now.getTime() - cached.at < 60_000) return cached.value;
  const settings = await getSalonSettings();
  const service = await db.service.findFirst({ where: { id: serviceId, active: true }, include: serviceCategoryInclude });
  let value: { serviceId: string; startAt: string } | null = null;
  if (service) {
    const planServices = [{
      id: service.id,
      name: service.name,
      category: categoryLabel(service),
      priceCents: service.priceCents,
      durationMinutes: service.durationMinutes,
      depositCents: 0,
      ...mainCategory(service.category),
    }];
    const today = localToday(settings.timezone, now);
    for (let offset = 0; offset < Math.min(NEXT_OPEN_SCAN_DAYS, settings.bookingHorizonDays + 1); offset += 1) {
      const date = addLocalDays(today, offset);
      const [plan] = await plansForDate({ date, services: [{ serviceId }], planServices, settings, now, limit: 1 });
      if (plan) { value = { serviceId, startAt: plan.startAt.toISOString() }; break; }
    }
  }
  nextOpenCache.set(serviceId, { at: now.getTime(), value });
  return value;
}

/** The service clients book most (last 60 days), or the first one on the menu. */
/**
 * The services clients book most (last 60 days, real visits, at least `minimum` each), most booked first.
 * Used for the "Lo más pedido" mark; with too few bookings there is no mark at all.
 */
export async function popularServiceIds(limit = 2, minimum = 3) {
  const since = new Date(Date.now() - 60 * 86_400_000);
  const rows = await db.$queryRaw<{ serviceId: string }[]>`
    SELECT i."serviceId"
    FROM "AppointmentItem" i
    JOIN "Appointment" a ON a."id" = i."appointmentId"
    JOIN "Service" s ON s."id" = i."serviceId"
    WHERE i."startAt" >= ${since} AND a."status" <> 'CANCELLED' AND s."active"
    GROUP BY i."serviceId"
    HAVING count(*) >= ${minimum}
    ORDER BY count(*) DESC, i."serviceId" ASC
    LIMIT ${limit}`;
  return rows.map((row) => row.serviceId);
}

export async function popularServiceId(fallback: string | null) {
  const [top] = await popularServiceIds(1, 1);
  return top ?? fallback;
}
