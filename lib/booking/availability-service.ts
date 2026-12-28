import { createHash } from "node:crypto";
import type { SalonSettings } from "@prisma/client";
import { categoryLabel, mainCategory, serviceCategoryInclude } from "../catalog";
import { db } from "../db";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import { addLocalDays, compareLocalDates, dayOfWeekForLocalDate, isValidLocalDate, localDayBounds, localToday, zonedDateTimeToUtc } from "../timezone";
import { loadVisitBundles } from "./bundles";
import { depositApplies, priceVisit, splitCents, visitShape, type DepositRule } from "./pricing";
import { resolveExtras } from "./extras";
import { buildVisitPlans, stationUse, type PlanService, type RequestedService, type StationLimits, type VisitMode, type VisitPlan } from "./visit-plan";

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
  /** 1.15: extras chosen with this service (in its minutes and price). */
  extraIds: string[];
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
  /** together / staggered (one part joins later) / sequential (one after the other). */
  mode: VisitMode;
  waitMinutes: number;
  /** Minutes saved against one service after the other ("Ahorras 1 h 30 min"). */
  savedMinutes: number;
  /** Leaves a useless gap in a specialist's day: shown under "Más horarios" on quiet days. */
  leavesGap: boolean;
  items: AvailabilityPlanItem[];
};

/** What the planner needs to know about a service, besides price and duration. */
function planFields(service: { name: string; stage: number; bufferMinutes: number; parallelOk: boolean; category: Parameters<typeof mainCategory>[0] }) {
  return { ...mainCategory(service.category), stage: service.stage, bufferMinutes: service.bufferMinutes, parallelOk: service.parallelOk };
}

/** Days looked at, after an empty day, to suggest the next free ones. */
const NEXT_DATES_SCAN_DAYS = 21;
const NEXT_DATES_COUNT = 3;

function serializePlan(plan: VisitPlan): AvailabilityPlan {
  const canonical = [
    plan.startAt.toISOString(),
    plan.endAt.toISOString(),
    ...plan.items.map((item) => `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}:${item.endAt.toISOString()}:${item.extraIds.join(",")}`),
  ].join("|");
  return {
    id: createHash("sha256").update(canonical).digest("base64url").slice(0, 24),
    startAt: plan.startAt.toISOString(),
    endAt: plan.endAt.toISOString(),
    visitDurationMinutes: plan.visitDurationMinutes,
    totalPriceCents: plan.totalPriceCents,
    totalDepositCents: plan.totalDepositCents,
    mode: plan.mode,
    waitMinutes: plan.waitMinutes,
    savedMinutes: plan.savedMinutes,
    leavesGap: plan.leavesGap,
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
      extraIds: item.extraIds,
      startAt: item.startAt.toISOString(),
      endAt: item.endAt.toISOString(),
    })),
  };
}

type DayPlans = { plans: VisitPlan[]; utilization: number; working?: boolean };

async function plansForDate(input: {
  date: string;
  services: RequestedService[];
  planServices: PlanService[];
  settings: SalonSettings;
  now: Date;
  excludeAppointmentId?: string;
  limit?: number;
  staff?: boolean;
}): Promise<DayPlans> {
  const serviceIds = input.services.map((item) => item.serviceId);
  const dayOfWeek = dayOfWeekForLocalDate(input.date);
  const { start: dayStart, end: dayEnd } = localDayBounds(input.date, input.settings.timezone);
  const stationsOn = input.settings.pedicureChairs != null || input.settings.manicureTables != null;
  const [technicians, shortest] = await Promise.all([
    db.technician.findMany({
      where: { active: true, services: { some: { serviceId: { in: serviceIds } } }, schedules: { some: { dayOfWeek } } },
      include: {
        services: { where: { serviceId: { in: serviceIds } }, select: { serviceId: true, durationMinutes: true } },
        schedules: { where: { dayOfWeek }, orderBy: { startMinutes: "asc" } },
        timeOff: { where: { active: true, startAt: { lt: dayEnd }, endAt: { gt: dayStart } }, select: { startAt: true, endAt: true } },
      },
      orderBy: { name: "asc" },
    }),
    // The shortest service on the menu decides which leftover gaps can still be booked.
    db.service.aggregate({ where: { active: true, archivedAt: null }, _min: { durationMinutes: true } }),
  ]);
  if (!technicians.length) return { plans: [], utilization: 0, working: false };
  const technicianIds = technicians.map((technician) => technician.id);
  // Stations are shared by everyone, so with station limits every visit of the day counts.
  const whoBusy = stationsOn ? {} : { technicianId: { in: technicianIds } };
  const [appointmentItems, holdItems] = await Promise.all([
    db.appointmentItem.findMany({
      where: {
        ...whoBusy,
        blocksSchedule: true,
        // An unpaid booking past its payment time no longer holds the time, even before the
        // clean-up job (or the next hold or booking) cancels it.
        NOT: { appointment: { status: "PENDING", paymentExpiresAt: { lte: input.now } } },
        ...(input.excludeAppointmentId ? { appointmentId: { not: input.excludeAppointmentId } } : {}),
        startAt: { lt: dayEnd },
        blockedUntil: { gt: dayStart },
      },
      select: { appointmentId: true, technicianId: true, startAt: true, endAt: true, blockedUntil: true, service: { select: { category: { select: { area: true } } } } },
    }),
    db.bookingHoldItem.findMany({
      where: { ...whoBusy, bookingHold: { expiresAt: { gt: input.now } }, startAt: { lt: dayEnd }, blockedUntil: { gt: dayStart } },
      select: { bookingHoldId: true, technicianId: true, startAt: true, endAt: true, blockedUntil: true, service: { select: { category: { select: { area: true } } } } },
    }),
  ]);
  // Busy until the end of the cleanup.
  const busy = [...appointmentItems, ...holdItems].map((item) => ({ technicianId: item.technicianId, startAt: item.startAt, endAt: item.blockedUntil ?? item.endAt }));
  let stations: StationLimits | undefined;
  if (stationsOn) {
    const visits = new Map<string, Parameters<typeof stationUse>[0]>();
    for (const item of appointmentItems) {
      const list = visits.get(`a:${item.appointmentId}`) ?? [];
      list.push({ startAt: item.startAt, endAt: item.endAt, blockedUntil: item.blockedUntil ?? item.endAt, area: item.service.category.area });
      visits.set(`a:${item.appointmentId}`, list);
    }
    for (const item of holdItems) {
      const list = visits.get(`h:${item.bookingHoldId}`) ?? [];
      list.push({ startAt: item.startAt, endAt: item.endAt, blockedUntil: item.blockedUntil ?? item.endAt, area: item.service.category.area });
      visits.set(`h:${item.bookingHoldId}`, list);
    }
    const uses = [...visits.values()].map(stationUse);
    stations = {
      chairs: input.settings.pedicureChairs,
      tables: input.settings.manicureTables,
      chairBusy: uses.flatMap((use) => use.chairs),
      tableBusy: uses.flatMap((use) => use.tables),
    };
  }
  // How full these specialists' day already is (busy minutes inside their hours).
  let open = 0;
  let taken = 0;
  for (const technician of technicians) {
    for (const window of technician.schedules) {
      const from = zonedDateTimeToUtc(input.date, window.startMinutes, input.settings.timezone).getTime();
      const to = zonedDateTimeToUtc(input.date, window.endMinutes, input.settings.timezone).getTime();
      open += to - from;
      for (const item of busy.filter((entry) => entry.technicianId === technician.id)) {
        taken += Math.max(0, Math.min(to, item.endAt.getTime()) - Math.max(from, item.startAt.getTime()));
      }
    }
  }
  const plans = buildVisitPlans({
    date: input.date,
    timezone: input.settings.timezone,
    dayOfWeek,
    slotMinutes: input.settings.slotMinutes,
    minimumStart: new Date(input.now.getTime() + (input.staff ? 0 : input.settings.minLeadMinutes) * 60_000),
    requests: input.services,
    services: input.planServices,
    technicians: technicians.map((technician) => ({
      id: technician.id,
      name: technician.name,
      serviceIds: technician.services.map((item) => item.serviceId),
      durations: Object.fromEntries(technician.services.filter((item) => item.durationMinutes).map((item) => [item.serviceId, item.durationMinutes!])),
      schedules: technician.schedules,
      timeOff: technician.timeOff,
    })),
    busy: stationsOn ? busy.filter((item) => technicianIds.includes(item.technicianId)) : busy,
    limit: input.limit,
    bufferBeforeClose: input.settings.bufferBeforeClose,
    stations,
    minBookableMinutes: shortest._min.durationMinutes ?? undefined,
  });
  return { plans, utilization: open ? taken / open : 0, working: true };
}

/** Checks the chosen services (and a day) and prices them; shared by the day's times and the day dots. */
async function prepareVisit(services: RequestedService[], date: string, now: Date) {
  const settings = await getSalonSettings();
  if (!isValidLocalDate(date)) throw new AppError("Selecciona una fecha válida.", 400, "INVALID_DATE");
  if (!services.length || services.length > 6) {
    throw new AppError("Selecciona entre uno y seis servicios.", 400, "INVALID_SERVICE_SELECTION");
  }
  if (new Set(services.map((item) => item.serviceId)).size !== services.length) {
    throw new AppError("Cada servicio puede seleccionarse una sola vez por cita.", 400, "DUPLICATE_SERVICE_SELECTION");
  }
  const today = localToday(settings.timezone, now);
  const latest = addLocalDays(today, settings.bookingHorizonDays);
  if (compareLocalDates(date, today) < 0 || compareLocalDates(date, latest) > 0) {
    throw new AppError("La fecha está fuera del periodo disponible para reservar.", 400, "DATE_OUT_OF_RANGE");
  }

  const serviceIds = services.map((item) => item.serviceId);
  const serviceRows = await db.service.findMany({
    where: { id: { in: serviceIds }, active: true },
    include: serviceCategoryInclude,
  });
  if (serviceRows.length !== serviceIds.length) {
    throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SERVICE");
  }
  for (const request of services) {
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

  const bundles = await loadVisitBundles(db, services);
  // 1.15: the extras of each service lengthen its block and add to the price.
  const chosen = await resolveExtras(db, services.map((request, position) => ({ position, serviceId: request.serviceId, extraIds: request.extraIds })));
  const priced = priceVisit(
    services.map((request, index) => ({
      serviceId: request.serviceId,
      priceCents: serviceRows.find((service) => service.id === request.serviceId)!.priceCents,
      bundleId: request.bundleId,
      extraCents: chosen.get(index)?.priceCents ?? 0,
    })),
    bundles,
    settings,
  );
  const planServices = services.map((request, index) => {
    const service = serviceRows.find((row) => row.id === request.serviceId)!;
    return {
      id: service.id,
      name: service.name,
      category: categoryLabel(service),
      priceCents: priced.prices[index] + (chosen.get(index)?.priceCents ?? 0),
      durationMinutes: service.durationMinutes,
      depositCents: priced.deposits[index],
      extraMinutes: chosen.get(index)?.minutes ?? 0,
      ...planFields(service),
    };
  });
  return { settings, today, latest, priced, planServices };
}

/**
 * The smart deposit (NAIL-501) depends on each time's shape: a short visit with one specialist
 * pays nothing up front, a long one or two specialists at once pays the salon's rule.
 */
function smartDeposit(plan: VisitPlan, rule: DepositRule, fullDepositCents: number): VisitPlan {
  if (!rule.depositSmart) return plan;
  const applies = depositApplies(rule, visitShape(plan.items));
  if (applies && plan.totalDepositCents === fullDepositCents) return plan;
  const total = applies ? fullDepositCents : 0;
  const deposits = splitCents(total, plan.items.map((item) => item.priceCents));
  return { ...plan, totalDepositCents: total, items: plan.items.map((item, index) => ({ ...item, depositCents: deposits[index] })) };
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
  /** Staff at the desk: no minimum notice, so a walk-in can be booked for now. */
  staff?: boolean;
}): Promise<{ plans: AvailabilityPlan[]; timezone: string; date: string; nextDates: string[]; advancedFrom?: string; utilization: number }> {
  const now = input.now ?? new Date();
  const { settings, latest, priced, planServices } = await prepareVisit(input.services, input.date, now);
  const common = { services: input.services, planServices, settings, now, excludeAppointmentId: input.excludeAppointmentId, staff: input.staff };
  const day = await plansForDate({ ...common, date: input.date, limit: input.limit });
  const plans = day.plans.map((plan) => smartDeposit(plan, settings, priced.totalDepositCents));

  const nextDates: string[] = [];
  if (!plans.length && input.suggestNextDates) {
    for (let offset = 1; offset <= NEXT_DATES_SCAN_DAYS && nextDates.length < NEXT_DATES_COUNT; offset += 1) {
      const date = addLocalDays(input.date, offset);
      if (compareLocalDates(date, latest) > 0) break;
      if ((await plansForDate({ ...common, date, limit: 1 })).plans.length) nextDates.push(date);
    }
  }
  if (!plans.length && input.advance && nextDates.length) {
    const advanced = await plansForDate({ ...common, date: nextDates[0], limit: input.limit });
    if (advanced.plans.length) return { plans: advanced.plans.map((plan) => smartDeposit(plan, settings, priced.totalDepositCents)).map(serializePlan), timezone: settings.timezone, date: nextDates[0], nextDates: [], advancedFrom: input.date, utilization: advanced.utilization };
  }
  return { plans: plans.map(serializePlan), timezone: settings.timezone, date: input.date, nextDates, utilization: day.utilization };
}


/** Days looked at for the home page's "next free time". */
const NEXT_OPEN_SCAN_DAYS = 7;

/**
 * The next free start time for one service (for the home page). It reads only
 * (no clean-up of expired holds) and is kept for one minute, so a busy home
 * page never adds load to booking. Null when nothing is free in the next week.
 */
export type Openings = {
  /** The next free start (any day in the next week), or null. */
  next: { serviceId: string; startAt: string } | null;
  /** Free start times left today and tomorrow (real availability, for "quedan N horarios"). */
  today: number;
  tomorrow: number;
};
const openingsCache = new Map<string, { at: number; value: Openings }>();

/**
 * Real availability for one service, for the home page: the next free time and how many free
 * start times are left today and tomorrow. Read-only and kept for one minute, so a busy home
 * page never adds load to booking.
 */
export async function openings(serviceId: string, now = new Date()): Promise<Openings> {
  const cached = openingsCache.get(serviceId);
  if (cached && now.getTime() - cached.at < 60_000) return cached.value;
  const settings = await getSalonSettings();
  const service = await db.service.findFirst({ where: { id: serviceId, active: true }, include: serviceCategoryInclude });
  const value: Openings = { next: null, today: 0, tomorrow: 0 };
  if (service) {
    const planServices = [{
      id: service.id,
      name: service.name,
      category: categoryLabel(service),
      priceCents: service.priceCents,
      durationMinutes: service.durationMinutes,
      depositCents: 0,
      ...planFields(service),
    }];
    const common = { services: [{ serviceId }], planServices, settings, now };
    const starts = (plans: { startAt: Date }[]) => [...new Set(plans.map((plan) => plan.startAt.toISOString()))].sort();
    const today = localToday(settings.timezone, now);
    const days = Math.min(NEXT_OPEN_SCAN_DAYS, settings.bookingHorizonDays + 1);
    for (let offset = 0; offset < days; offset += 1) {
      const date = addLocalDays(today, offset);
      // Today and tomorrow are counted in full; later days only need to know if anything is free.
      const found = starts((await plansForDate({ ...common, date, limit: offset < 2 ? 200 : 1 })).plans);
      if (offset === 0) value.today = found.length;
      if (offset === 1) value.tomorrow = found.length;
      if (!value.next && found[0]) value.next = { serviceId, startAt: found[0] };
      if (value.next && offset >= 1) break;
    }
  }
  openingsCache.set(serviceId, { at: now.getTime(), value });
  return value;
}

/**
 * 1.19: how the coming Saturday looks for one service (the busiest day in most salons), for the
 * home page's honest "Sábado: quedan N horarios" line. Not today, and not past the booking
 * horizon; `working: false` when nobody who does the service works that Saturday.
 */
export async function saturdayOpenings(serviceId: string, now = new Date()) {
  const settings = await getSalonSettings();
  const today = localToday(settings.timezone, now);
  const ahead = (6 - dayOfWeekForLocalDate(today) + 7) % 7 || 7;
  if (ahead > settings.bookingHorizonDays) return null;
  const date = addLocalDays(today, ahead);
  const service = await db.service.findFirst({ where: { id: serviceId, active: true }, include: serviceCategoryInclude });
  if (!service) return null;
  const planServices = [{ id: service.id, name: service.name, category: categoryLabel(service), priceCents: service.priceCents, durationMinutes: service.durationMinutes, depositCents: 0, ...planFields(service) }];
  const day = await plansForDate({ date, services: [{ serviceId }], planServices, settings, now, limit: 200 });
  return { date, working: day.working, free: new Set(day.plans.map((plan) => plan.startAt.toISOString())).size };
}

/** The next free start time for one service (see `openings`). */
export async function nextOpenTime(serviceId: string, now = new Date()) {
  return (await openings(serviceId, now)).next;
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

/**
 * NAIL-901: what each day looks like for the chosen services, for the dots under the days in
 * booking. duo: two specialists can work at the same time (or one joins part-way); sequential:
 * only one after the other; open: has times (one area only, nothing to do at once); full: people
 * work but nothing fits; closed: nobody who does these services works that day.
 */
export type DayKind = "duo" | "sequential" | "open" | "full" | "closed";
const DAY_KINDS_TTL_MS = 60_000;
const dayKindsCache = new Map<string, { at: number; value: { date: string; kind: DayKind; free: number }[] }>();

export async function availabilityByDay(input: { services: RequestedService[]; from: string; days: number; now?: Date }) {
  const now = input.now ?? new Date();
  const key = `${JSON.stringify(input.services)}|${input.from}|${input.days}`;
  const cached = dayKindsCache.get(key);
  if (cached && now.getTime() - cached.at < DAY_KINDS_TTL_MS) return { days: cached.value };
  const { settings, latest, planServices } = await prepareVisit(input.services, input.from, now);
  const groups = new Set(planServices.map((service) => service.groupKey)).size;
  const dates: string[] = [];
  for (let offset = 0; offset < Math.min(input.days, 31); offset += 1) {
    const date = addLocalDays(input.from, offset);
    if (compareLocalDates(date, latest) > 0) break;
    dates.push(date);
  }
  const common = { services: input.services, planServices, settings, now };
  const value: { date: string; kind: DayKind; free: number }[] = [];
  // A few days at a time: quick for the client, gentle on the database.
  for (let index = 0; index < dates.length; index += 7) {
    const batch = await Promise.all(dates.slice(index, index + 7).map(async (date) => {
      const day = await plansForDate({ ...common, date });
      const kind: DayKind = !day.working ? "closed" : !day.plans.length ? "full" : groups < 2 ? "open" : day.plans.some((plan) => plan.mode !== "sequential") ? "duo" : "sequential";
      // 1.19: how many start times are left, so a nearly full day can say "quedan 2".
      return { date, kind, free: new Set(day.plans.map((plan) => plan.startAt.toISOString())).size };
    }));
    value.push(...batch);
  }
  if (dayKindsCache.size > 200) dayKindsCache.clear();
  dayKindsCache.set(key, { at: now.getTime(), value });
  return { days: value };
}
