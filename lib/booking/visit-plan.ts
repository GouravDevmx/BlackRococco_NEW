import { isRemovalService } from "../catalog";
import { zonedDateTimeToUtc } from "../timezone";

export type RequestedService = {
  serviceId: string;
  technicianId?: string | null;
  /** Set when the service is booked as part of a bundle. */
  bundleId?: string | null;
};

export type PlanService = {
  id: string;
  name: string;
  category: string;
  /** Price and deposit share for this visit (a bundle shares its price among its services). */
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  /** Body area part (see visitGroupKey): different parts, such as Manos and Pies, are done at the same time. */
  groupKey: string;
  groupOrder: number;
};

type PlanSchedule = { dayOfWeek: number; startMinutes: number; endMinutes: number };
type PlanTimeOff = { startAt: Date; endAt: Date };
type PlanTechnician = {
  id: string;
  name: string;
  serviceIds: string[];
  schedules: PlanSchedule[];
  timeOff: PlanTimeOff[];
};
type BusyInterval = { technicianId: string; startAt: Date; endAt: Date };

type VisitPlanItem = {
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
  startAt: Date;
  endAt: Date;
};

export type VisitPlan = {
  startAt: Date;
  endAt: Date;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  /** Minutes the shorter parts start after the visit begins (0 when everything starts together). */
  waitMinutes: number;
  items: VisitPlanItem[];
};

type BuildInput = {
  date: string;
  timezone: string;
  dayOfWeek: number;
  slotMinutes: number;
  minimumStart: Date;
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
    plan.startAt.toISOString(),
    ...plan.items.map(
      (item) =>
        `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}`,
    ),
  ].join("|");
}

/** Step for starting a shorter part a little later inside the visit. */
const INNER_STEP_MINUTES = 15;
/** Search effort per start time, so an unusual request can never stall the page. */
const MAX_STEPS_PER_START = 4000;

type Selection = { request: RequestedService; service: PlanService; position: number };
type Group = { key: string; order: number; firstPosition: number; items: Selection[]; minutes: number };

/**
 * Services grouped by body area, in the order the visit is planned (longest part first).
 * Inside a part, a removal (retiro) goes first, then the services in the order she chose them.
 */
export function visitGroups<T extends { service: { groupKey: string; groupOrder: number; durationMinutes: number; name?: string }; position: number }>(selections: T[]) {
  const groups = new Map<string, { key: string; order: number; firstPosition: number; items: T[]; minutes: number }>();
  for (const selection of [...selections].sort((left, right) => left.position - right.position)) {
    const key = selection.service.groupKey;
    const group = groups.get(key) ?? { key, order: selection.service.groupOrder, firstPosition: selection.position, items: [], minutes: 0 };
    group.items.push(selection);
    group.minutes += selection.service.durationMinutes;
    groups.set(key, group);
  }
  const removalFirst = (item: T) => (isRemovalService(item.service.name ?? "") ? 0 : 1);
  for (const group of groups.values()) group.items.sort((left, right) => removalFirst(left) - removalFirst(right) || left.position - right.position);
  return [...groups.values()].sort((left, right) => right.minutes - left.minutes || left.order - right.order || left.firstPosition - right.firstPosition);
}

/**
 * Finds valid visit plans. Services of the same body area follow one another
 * (same hands, removal first); different areas, such as Manos and Pies, are done at
 * the same time by different specialists. The visit lasts as long as its longest part:
 * a shorter part may start a little later (when its specialist is finishing another
 * client) as long as it ends by then.
 */
export function buildVisitPlans(input: BuildInput): VisitPlan[] {
  if (!Number.isInteger(input.slotMinutes) || input.slotMinutes < 5) return [];
  if (!input.requests.length || input.requests.length > 8) return [];

  const serviceById = new Map(input.services.map((service) => [service.id, service]));
  const selections: Selection[] = [];
  for (const [position, request] of input.requests.entries()) {
    const service = serviceById.get(request.serviceId);
    if (!service) return [];
    selections.push({ request, service, position });
  }
  const groups: Group[] = visitGroups(selections);
  const visitDurationMinutes = Math.max(...groups.map((group) => group.minutes));
  const totalPriceCents = selections.reduce((total, item) => total + item.service.priceCents, 0);
  const totalDepositCents = selections.reduce((total, item) => total + item.service.depositCents, 0);
  const innerStep = Math.min(INNER_STEP_MINUTES, input.slotMinutes);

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
  const techniciansFor = (selection: Selection, previous: string | undefined) =>
    input.technicians
      .filter(
        (technician) =>
          technician.serviceIds.includes(selection.service.id) &&
          (!selection.request.technicianId || technician.id === selection.request.technicianId),
      )
      // Within one part, the same specialist goes on with the next service when she can.
      .sort((left, right) => Number(right.id === previous) - Number(left.id === previous) || left.name.localeCompare(right.name, "es-MX"));

  for (const commonStartMinute of sortedStarts) {
    let commonStartAt: Date;
    try {
      commonStartAt = zonedDateTimeToUtc(input.date, commonStartMinute, input.timezone);
    } catch {
      continue;
    }
    if (commonStartAt < input.minimumStart) continue;

    const assigned: VisitPlanItem[] = [];
    const solutions: { items: VisitPlanItem[]; wait: number }[] = [];
    let steps = 0;
    let wait = 0;

    const placeItem = (groupIndex: number, itemIndex: number, offset: number) => {
      if (solutions.length >= 4 || steps++ > MAX_STEPS_PER_START) return;
      const group = groups[groupIndex];
      if (itemIndex >= group.items.length) {
        placeGroup(groupIndex + 1);
        return;
      }
      const selection = group.items[itemIndex];
      const startMinute = commonStartMinute + offset;
      let startAt: Date;
      try {
        startAt = zonedDateTimeToUtc(input.date, startMinute, input.timezone);
      } catch {
        return;
      }
      const endAt = new Date(startAt.getTime() + selection.service.durationMinutes * 60_000);
      const previous = itemIndex ? assigned[assigned.length - 1]?.technicianId : undefined;
      for (const technician of techniciansFor(selection, previous)) {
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
          bundleId: selection.request.bundleId ?? null,
          startAt,
          endAt,
        });
        placeItem(groupIndex, itemIndex + 1, offset + selection.service.durationMinutes);
        assigned.pop();
        if (solutions.length >= 4) return;
      }
    };
    const placeGroup = (groupIndex: number) => {
      if (groupIndex >= groups.length) {
        solutions.push({ items: [...assigned], wait });
        return;
      }
      const slack = visitDurationMinutes - groups[groupIndex].minutes;
      for (let offset = 0; offset <= slack; offset += innerStep) {
        wait += offset;
        placeItem(groupIndex, 0, offset);
        wait -= offset;
        if (solutions.length >= 4 || steps > MAX_STEPS_PER_START) return;
      }
    };
    placeGroup(0);

    for (const solution of solutions) {
      const startAt = new Date(Math.min(...solution.items.map((item) => item.startAt.getTime())));
      const endAt = new Date(Math.max(...solution.items.map((item) => item.endAt.getTime())));
      const plan: VisitPlan = {
        startAt,
        endAt,
        visitDurationMinutes,
        totalPriceCents,
        totalDepositCents,
        waitMinutes: solution.wait,
        items: [...solution.items].sort((left, right) => left.position - right.position),
      };
      const key = planKey(plan);
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push(plan);
      if (plans.length >= maxPlans) return sortPlans(plans);
    }
  }

  return sortPlans(plans);
}

/** Earliest first; at the same time, everything starting together first, then by specialist names. */
function sortPlans(plans: VisitPlan[]) {
  return plans.sort((left, right) => {
    const time = left.startAt.getTime() - right.startAt.getTime();
    if (time) return time;
    if (left.waitMinutes !== right.waitMinutes) return left.waitMinutes - right.waitMinutes;
    return left.items
      .map((item) => item.technicianName)
      .join("|")
      .localeCompare(right.items.map((item) => item.technicianName).join("|"), "es-MX");
  });
}
