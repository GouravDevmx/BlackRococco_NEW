import type { VisitLayout } from "@prisma/client";
import { zonedDateTimeToUtc } from "../timezone";

export type RequestedService = {
  serviceId: string;
  technicianId?: string | null;
};

export type PlanService = {
  id: string;
  name: string;
  category: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
};

export type PlanSchedule = { dayOfWeek: number; startMinutes: number; endMinutes: number };
export type PlanTimeOff = { startAt: Date; endAt: Date };
export type PlanTechnician = {
  id: string;
  name: string;
  serviceIds: string[];
  schedules: PlanSchedule[];
  timeOff: PlanTimeOff[];
};
export type BusyInterval = { technicianId: string; startAt: Date; endAt: Date };

export type VisitPlanItem = {
  position: number;
  serviceId: string;
  serviceName: string;
  serviceCategory: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianId: string;
  technicianName: string;
  startAt: Date;
  endAt: Date;
};

export type VisitPlan = {
  layout: VisitLayout;
  startAt: Date;
  endAt: Date;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: VisitPlanItem[];
};

type BuildInput = {
  date: string;
  timezone: string;
  dayOfWeek: number;
  slotMinutes: number;
  minimumStart: Date;
  layout: VisitLayout;
  requests: RequestedService[];
  services: PlanService[];
  technicians: PlanTechnician[];
  busy: BusyInterval[];
  limit?: number;
};

function overlaps(leftStart: Date, leftEnd: Date, rightStart: Date, rightEnd: Date) {
  return leftStart < rightEnd && leftEnd > rightStart;
}

function fitsSchedule(
  technician: PlanTechnician,
  dayOfWeek: number,
  startMinute: number,
  durationMinutes: number,
) {
  return technician.schedules.some(
    (window) =>
      window.dayOfWeek === dayOfWeek &&
      window.startMinutes <= startMinute &&
      startMinute + durationMinutes <= window.endMinutes,
  );
}

function technicianAvailable(input: {
  technician: PlanTechnician;
  dayOfWeek: number;
  startMinute: number;
  durationMinutes: number;
  startAt: Date;
  endAt: Date;
  busy: BusyInterval[];
  assigned: VisitPlanItem[];
}) {
  if (!fitsSchedule(input.technician, input.dayOfWeek, input.startMinute, input.durationMinutes)) {
    return false;
  }
  if (
    input.technician.timeOff.some((item) =>
      overlaps(input.startAt, input.endAt, item.startAt, item.endAt),
    )
  ) {
    return false;
  }
  if (
    input.busy.some(
      (item) =>
        item.technicianId === input.technician.id &&
        overlaps(input.startAt, input.endAt, item.startAt, item.endAt),
    )
  ) {
    return false;
  }
  return !input.assigned.some(
    (item) =>
      item.technicianId === input.technician.id &&
      overlaps(input.startAt, input.endAt, item.startAt, item.endAt),
  );
}

function planKey(plan: VisitPlan) {
  return [
    plan.layout,
    plan.startAt.toISOString(),
    ...plan.items.map(
      (item) =>
        `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}`,
    ),
  ].join("|");
}

/**
 * Finds valid visit plans for a set of services. In SEQUENTIAL mode each
 * service begins when the previous one ends. In PARALLEL mode all services
 * begin together and overlapping work must use different technicians.
 */
export function buildVisitPlans(input: BuildInput): VisitPlan[] {
  if (!Number.isInteger(input.slotMinutes) || input.slotMinutes < 5) return [];
  if (!input.requests.length || input.requests.length > 8) return [];

  const serviceById = new Map(input.services.map((service) => [service.id, service]));
  const requested = input.requests.map((request, position) => {
    const service = serviceById.get(request.serviceId);
    if (!service) return null;
    return { request, service, position };
  });
  if (requested.some((item) => !item)) return [];
  const selections = requested.filter((item): item is NonNullable<typeof item> => Boolean(item));

  const visitDurationMinutes =
    input.layout === "PARALLEL"
      ? Math.max(...selections.map((item) => item.service.durationMinutes))
      : selections.reduce((total, item) => total + item.service.durationMinutes, 0);
  const totalPriceCents = selections.reduce((total, item) => total + item.service.priceCents, 0);
  const totalDepositCents = selections.reduce((total, item) => total + item.service.depositCents, 0);
  const candidateStarts = new Set<number>();
  for (const technician of input.technicians) {
    for (const window of technician.schedules) {
      if (window.dayOfWeek !== input.dayOfWeek) continue;
      const first = Math.ceil(window.startMinutes / input.slotMinutes) * input.slotMinutes;
      for (let minute = first; minute + visitDurationMinutes <= 1440; minute += input.slotMinutes) {
        candidateStarts.add(minute);
        if (minute >= window.endMinutes) break;
      }
    }
  }

  const plans: VisitPlan[] = [];
  const seen = new Set<string>();
  const maxPlans = Math.max(1, Math.min(input.limit ?? 120, 500));
  const sortedStarts = [...candidateStarts].sort((left, right) => left - right);

  for (const commonStartMinute of sortedStarts) {
    let commonStartAt: Date;
    try {
      commonStartAt = zonedDateTimeToUtc(input.date, commonStartMinute, input.timezone);
    } catch {
      continue;
    }
    if (commonStartAt < input.minimumStart) continue;

    const assigned: VisitPlanItem[] = [];
    const solutions: VisitPlanItem[][] = [];
    const search = (index: number, sequentialOffset: number) => {
      if (solutions.length >= 4) return;
      if (index >= selections.length) {
        solutions.push([...assigned]);
        return;
      }
      const selection = selections[index];
      const startMinute =
        input.layout === "PARALLEL" ? commonStartMinute : commonStartMinute + sequentialOffset;
      let startAt: Date;
      try {
        startAt = zonedDateTimeToUtc(input.date, startMinute, input.timezone);
      } catch {
        return;
      }
      const endAt = new Date(startAt.getTime() + selection.service.durationMinutes * 60_000);
      const technicians = input.technicians
        .filter(
          (technician) =>
            technician.serviceIds.includes(selection.service.id) &&
            (!selection.request.technicianId || technician.id === selection.request.technicianId),
        )
        .sort((left, right) => left.name.localeCompare(right.name, "es-MX"));

      for (const technician of technicians) {
        if (
          !technicianAvailable({
            technician,
            dayOfWeek: input.dayOfWeek,
            startMinute,
            durationMinutes: selection.service.durationMinutes,
            startAt,
            endAt,
            busy: input.busy,
            assigned,
          })
        ) {
          continue;
        }
        assigned.push({
          position: selection.position,
          serviceId: selection.service.id,
          serviceName: selection.service.name,
          serviceCategory: selection.service.category,
          priceCents: selection.service.priceCents,
          durationMinutes: selection.service.durationMinutes,
          depositCents: selection.service.depositCents,
          technicianId: technician.id,
          technicianName: technician.name,
          startAt,
          endAt,
        });
        search(
          index + 1,
          input.layout === "PARALLEL"
            ? sequentialOffset
            : sequentialOffset + selection.service.durationMinutes,
        );
        assigned.pop();
      }
    };
    search(0, 0);

    for (const items of solutions) {
      const startAt = new Date(Math.min(...items.map((item) => item.startAt.getTime())));
      const endAt = new Date(Math.max(...items.map((item) => item.endAt.getTime())));
      const plan: VisitPlan = {
        layout: input.layout,
        startAt,
        endAt,
        visitDurationMinutes,
        totalPriceCents,
        totalDepositCents,
        items: [...items].sort((left, right) => left.position - right.position),
      };
      const key = planKey(plan);
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push(plan);
      if (plans.length >= maxPlans) return plans;
    }
  }

  return plans.sort((left, right) => {
    const time = left.startAt.getTime() - right.startAt.getTime();
    if (time) return time;
    return left.items
      .map((item) => item.technicianName)
      .join("|")
      .localeCompare(right.items.map((item) => item.technicianName).join("|"), "es-MX");
  });
}
