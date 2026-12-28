import { isRemovalService } from "../catalog";
import { zonedDateTimeToUtc } from "../timezone";

export type RequestedService = {
  serviceId: string;
  technicianId?: string | null;
  /** Set when the service is booked as part of a bundle. */
  bundleId?: string | null;
  /** 1.15: extras chosen with this service (they lengthen its block, same specialist). */
  extraIds?: string[];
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
  /** 1 first (removal), 2 the service, 3 at the end (art). Defaults from the name when missing. */
  stage?: number;
  /** Cleanup after the service: the specialist stays busy, the client never sees it. */
  bufferMinutes?: number;
  /** 1.15: minutes of the extras chosen with it, on top of whoever does it (priceCents already includes their price). */
  extraMinutes?: number;
  /** False for services that can't share the visit with another area at the same time (acrylics). */
  parallelOk?: boolean;
};

type PlanSchedule = { dayOfWeek: number; startMinutes: number; endMinutes: number };
type PlanTimeOff = { startAt: Date; endAt: Date };
type PlanTechnician = {
  id: string;
  name: string;
  serviceIds: string[];
  schedules: PlanSchedule[];
  timeOff: PlanTimeOff[];
  /** Minutes this specialist takes for a service, when they differ from the menu. */
  durations?: Record<string, number>;
};
/** Other visits and holds of a specialist; `endAt` already includes their cleanup. */
type BusyInterval = { technicianId: string; startAt: Date; endAt: Date };
type Interval = { startAt: Date; endAt: Date };

/** Pedicure chairs and manicure tables, when the salon set how many it has. */
export type StationLimits = {
  chairs: number | null;
  tables: number | null;
  /** When other visits and holds already use chairs / tables. */
  chairBusy: Interval[];
  tableBusy: Interval[];
};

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
  /** 1.15: extras chosen with this service (already counted in its minutes and price). */
  extraIds: string[];
  startAt: Date;
  endAt: Date;
  /** Cleanup after this service (0 when the same specialist goes straight on with this client). */
  bufferMinutes: number;
};

/** How the parts of a visit fit: all at once, one joining later, or one after the other. */
export type VisitMode = "together" | "staggered" | "sequential";

export type VisitPlan = {
  startAt: Date;
  endAt: Date;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  /** Minutes the other parts start after the visit begins (0 when everything starts together). */
  waitMinutes: number;
  mode: VisitMode;
  /** The visit done one service after another, for "Ahorras …". */
  sequentialMinutes: number;
  savedMinutes: number;
  /** How well the time fits the specialists' days: higher leaves fewer useless gaps. */
  score: number;
  /** True when it leaves a gap of 40 minutes or less in a specialist's day that nobody could book. */
  leavesGap: boolean;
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
  /** The cleanup after a specialist's last service must fit before her hours end (default true). */
  bufferBeforeClose?: boolean;
  stations?: StationLimits;
  /** The shortest service on the menu: a gap at least this long can still be booked. */
  minBookableMinutes?: number;
};

const MINUTE = 60_000;
/** Step for starting another part a little later inside the visit. */
const INNER_STEP_MINUTES = 15;
/** Search effort per start time, so an unusual request can never stall the page. */
const MAX_STEPS_PER_START = 6000;
/** Options kept per start time (different specialists or joins), best first. */
const SOLUTIONS_PER_START = 4;
/** A gap of 40 minutes or less between visits is too small to book, unless a menu service fits in it. */
const ORPHAN_GAP_MINUTES = 40;

function overlaps(leftStart: Date, leftEnd: Date, rightStart: Date, rightEnd: Date) {
  return leftStart < rightEnd && leftEnd > rightStart;
}

/** The order a service takes inside its area: removal first, the service, then art. */
export function serviceStage(service: { stage?: number | null; name?: string }) {
  if (service.stage === 1 || service.stage === 2 || service.stage === 3) return service.stage;
  return isRemovalService(service.name ?? "") ? 1 : 2;
}

type Selection = { request: RequestedService; service: PlanService; position: number };
type Group = { key: string; order: number; firstPosition: number; items: Selection[]; minutes: number };

/**
 * Services grouped by body area, in the order the visit is planned (longest part first).
 * Inside a part: removals first, then the services in the order she chose them, then art.
 */
export function visitGroups<T extends { service: { groupKey: string; groupOrder: number; durationMinutes: number; name?: string; stage?: number | null; extraMinutes?: number }; position: number }>(selections: T[]) {
  const groups = new Map<string, { key: string; order: number; firstPosition: number; items: T[]; minutes: number }>();
  for (const selection of [...selections].sort((left, right) => left.position - right.position)) {
    const key = selection.service.groupKey;
    const group = groups.get(key) ?? { key, order: selection.service.groupOrder, firstPosition: selection.position, items: [], minutes: 0 };
    group.items.push(selection);
    group.minutes += selection.service.durationMinutes + (selection.service.extraMinutes ?? 0);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.items.sort((left, right) => serviceStage(left.service) - serviceStage(right.service) || left.position - right.position);
  }
  return [...groups.values()].sort((left, right) => right.minutes - left.minutes || left.order - right.order || left.firstPosition - right.firstPosition);
}

/** Cleanup for each item: none when the same specialist goes straight on with this client. */
export function cleanupMinutes<T extends { technicianId: string; startAt: Date; endAt: Date }>(items: T[], bufferOf: (item: T, index: number) => number) {
  return items.map((item, index) => {
    const continues = items.some((other) => other !== item && other.technicianId === item.technicianId && other.startAt.getTime() === item.endAt.getTime());
    return continues ? 0 : bufferOf(item, index);
  });
}

/** The body area of a visit part, from its group key. */
export function areaOfGroup(groupKey: string): "HANDS" | "FEET" | "OTHER" {
  return groupKey === "area:FEET" ? "FEET" : groupKey === "area:HANDS" ? "HANDS" : "OTHER";
}

/**
 * The client is never left waiting: the parts of a visit, together, cover one unbroken stretch
 * of time (they overlap or follow one another).
 */
export function partsAreContinuous(parts: Interval[]) {
  const sorted = [...parts].sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
  let reach = sorted[0]?.endAt.getTime() ?? 0;
  for (const part of sorted.slice(1)) {
    if (part.startAt.getTime() > reach) return false;
    reach = Math.max(reach, part.endAt.getTime());
  }
  return true;
}

/**
 * Where the client sits: pies on a pedicure chair; manos at a manicure table, except while her
 * pies are being done (then manos is done right there, at the chair, with a portable kit).
 */
export function stationUse(items: { startAt: Date; endAt: Date; blockedUntil: Date; area: "HANDS" | "FEET" | "OTHER" }[]) {
  const chairs = items.filter((item) => item.area === "FEET").map((item) => ({ startAt: item.startAt, endAt: item.blockedUntil }));
  const feet = items.filter((item) => item.area === "FEET");
  const tables: Interval[] = [];
  for (const hand of items.filter((item) => item.area === "HANDS")) {
    let pieces: Interval[] = [{ startAt: hand.startAt, endAt: hand.blockedUntil }];
    for (const foot of feet) {
      pieces = pieces.flatMap((piece) => {
        if (!overlaps(piece.startAt, piece.endAt, foot.startAt, foot.endAt)) return [piece];
        const rest: Interval[] = [];
        if (piece.startAt < foot.startAt) rest.push({ startAt: piece.startAt, endAt: foot.startAt });
        if (piece.endAt > foot.endAt) rest.push({ startAt: foot.endAt, endAt: piece.endAt });
        return rest;
      });
    }
    tables.push(...pieces);
  }
  return { chairs, tables };
}

/** True when `wanted` never needs more than `capacity` stations at once, counting `busy`. */
export function fitsCapacity(wanted: Interval[], busy: Interval[], capacity: number | null) {
  if (capacity == null) return true;
  for (const interval of wanted) {
    // The most stations in use at once inside this interval, checked at every start inside it.
    const moments = [interval.startAt, ...[...busy, ...wanted].map((item) => item.startAt).filter((at) => at > interval.startAt && at < interval.endAt)];
    for (const moment of moments) {
      const inUse = [...busy, ...wanted].filter((item) => item.startAt <= moment && item.endAt > moment).length;
      if (inUse > capacity) return false;
    }
  }
  return true;
}

function planKey(plan: VisitPlan) {
  return [
    plan.startAt.toISOString(),
    ...plan.items.map((item) => `${item.position}:${item.serviceId}:${item.technicianId}:${item.startAt.toISOString()}`),
  ].join("|");
}

/**
 * Finds visit plans, as the salon's spec asks:
 * - services of the same body area follow one another, removal first and with the same specialist;
 * - different areas (Manos and Pies) are done at the same time by two specialists; one may join
 *   later, while the first part is under way, as long as the visit is still shorter than one
 *   service after the other;
 * - when that isn't possible at a time, the parts follow one another with no wait in between;
 * - each specialist's cleanup keeps her busy after her last service (hidden from the client);
 * - pedicure chairs and manicure tables are never over-booked, when the salon set how many it has.
 * Among options at the same start, the shortest visit comes first, then the one that leaves no
 * useless gap in the specialists' days.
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
  const totalPriceCents = selections.reduce((total, item) => total + item.service.priceCents, 0);
  const totalDepositCents = selections.reduce((total, item) => total + item.service.depositCents, 0);
  const innerStep = Math.min(INNER_STEP_MINUTES, input.slotMinutes);
  const bufferBeforeClose = input.bufferBeforeClose ?? true;
  const canRunTogether = groups.length > 1 && selections.every((item) => item.service.parallelOk !== false);
  const technicianById = new Map(input.technicians.map((technician) => [technician.id, technician]));
  const durationFor = (technician: PlanTechnician, service: PlanService) => (technician.durations?.[service.id] ?? service.durationMinutes) + (service.extraMinutes ?? 0);
  const orphan = (gap: number) => gap > 0 && gap <= ORPHAN_GAP_MINUTES && gap < (input.minBookableMinutes ?? ORPHAN_GAP_MINUTES + 1);

  const candidateStarts = new Set<number>();
  for (const technician of input.technicians) {
    for (const window of technician.schedules) {
      if (window.dayOfWeek !== input.dayOfWeek) continue;
      const first = Math.ceil(window.startMinutes / input.slotMinutes) * input.slotMinutes;
      for (let minute = first; minute < window.endMinutes && minute + 5 <= 1440; minute += input.slotMinutes) {
        candidateStarts.add(minute);
      }
    }
  }

  const windowAt = (technician: PlanTechnician, startMinute: number, endMinute: number) =>
    technician.schedules.find((window) => window.dayOfWeek === input.dayOfWeek && window.startMinutes <= startMinute && endMinute <= window.endMinutes);
  const localMinute = (at: Date, base: Date, baseMinute: number) => baseMinute + Math.round((at.getTime() - base.getTime()) / MINUTE);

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
    const at = (minute: number) => new Date(commonStartAt.getTime() + (minute - commonStartMinute) * MINUTE);

    const assigned: VisitPlanItem[] = [];
    const found: VisitPlan[] = [];
    let steps = 0;

    /** Specialists who can do this service now, the one already with this client first. */
    const candidatesFor = (selection: Selection, previous: VisitPlanItem | undefined) => {
      // A removal and the service after it are one job for the same hands: same specialist.
      if (previous && serviceStage(serviceById.get(previous.serviceId)!) === 1) {
        const same = technicianById.get(previous.technicianId);
        return same && same.serviceIds.includes(selection.service.id) && (!selection.request.technicianId || selection.request.technicianId === same.id) ? [same] : [];
      }
      return input.technicians
        .filter((technician) => technician.serviceIds.includes(selection.service.id) && (!selection.request.technicianId || technician.id === selection.request.technicianId))
        .sort((left, right) => Number(right.id === previous?.technicianId) - Number(left.id === previous?.technicianId) || left.name.localeCompare(right.name, "es-MX"));
    };

    const freeFor = (technician: PlanTechnician, startMinute: number, durationMinutes: number) => {
      const startAt = at(startMinute);
      const endAt = at(startMinute + durationMinutes);
      if (!windowAt(technician, startMinute, startMinute + durationMinutes)) return false;
      if (technician.timeOff.some((item) => overlaps(startAt, endAt, item.startAt, item.endAt))) return false;
      if (input.busy.some((item) => item.technicianId === technician.id && overlaps(startAt, endAt, item.startAt, item.endAt))) return false;
      return !assigned.some((item) => item.technicianId === technician.id && overlaps(startAt, endAt, item.startAt, item.endAt));
    };

    /** Checks the finished plan (cleanup, stations), scores it, and keeps it. */
    const finish = (mode: VisitMode, waitMinutes: number) => {
      const items = assigned.map((item) => ({ ...item }));
      const buffers = cleanupMinutes(items, (item) => serviceById.get(item.serviceId)?.bufferMinutes ?? 0);
      let score = 0;
      let leavesGap = false;
      for (const [index, item] of items.entries()) {
        item.bufferMinutes = buffers[index];
        const technician = technicianById.get(item.technicianId)!;
        const blockedUntil = new Date(item.endAt.getTime() + item.bufferMinutes * MINUTE);
        const startMinute = localMinute(item.startAt, commonStartAt, commonStartMinute);
        const endMinute = localMinute(item.endAt, commonStartAt, commonStartMinute);
        const blockedMinute = endMinute + item.bufferMinutes;
        const window = windowAt(technician, startMinute, bufferBeforeClose ? blockedMinute : endMinute);
        if (!window) return;
        if (item.bufferMinutes) {
          if (technician.timeOff.some((off) => overlaps(item.endAt, blockedUntil, off.startAt, off.endAt))) return;
          if (input.busy.some((busy) => busy.technicianId === technician.id && overlaps(item.endAt, blockedUntil, busy.startAt, busy.endAt))) return;
          if (items.some((other) => other !== item && other.technicianId === technician.id && overlaps(item.endAt, blockedUntil, other.startAt, other.endAt))) return;
        }
        // Gap scoring ("Tetris"): flush against the day's edges or other visits is good;
        // a leftover gap nobody could book is not. A specialist's own back-to-back services
        // for this client count as one block.
        const ownBefore = items.some((other) => other.technicianId === technician.id && other.endAt.getTime() === item.startAt.getTime());
        const ownAfter = items.some((other) => other.technicianId === technician.id && other.startAt.getTime() === item.endAt.getTime());
        const blocks = [
          ...input.busy.filter((busy) => busy.technicianId === technician.id),
          ...technician.timeOff,
        ];
        if (!ownBefore) {
          const before = Math.max(window.startMinutes, ...blocks.filter((block) => block.endAt <= item.startAt).map((block) => localMinute(block.endAt, commonStartAt, commonStartMinute)));
          const gap = startMinute - before;
          if (gap === 0) score += 10;
          else if (orphan(gap)) { score -= 15; leavesGap = true; }
        }
        if (!ownAfter) {
          const after = Math.min(window.endMinutes, ...blocks.filter((block) => block.startAt >= blockedUntil).map((block) => localMinute(block.startAt, commonStartAt, commonStartMinute)));
          const gap = after - blockedMinute;
          if (gap === 0) score += 10;
          else if (orphan(gap)) { score -= 15; leavesGap = true; }
        }
      }
      if (input.stations && (input.stations.chairs != null || input.stations.tables != null)) {
        const use = stationUse(items.map((item) => ({
          startAt: item.startAt,
          endAt: item.endAt,
          blockedUntil: new Date(item.endAt.getTime() + item.bufferMinutes * MINUTE),
          area: areaOfGroup(serviceById.get(item.serviceId)!.groupKey),
        })));
        if (!fitsCapacity(use.chairs, input.stations.chairBusy, input.stations.chairs)) return;
        if (!fitsCapacity(use.tables, input.stations.tableBusy, input.stations.tables)) return;
      }
      const startAt = new Date(Math.min(...items.map((item) => item.startAt.getTime())));
      const endAt = new Date(Math.max(...items.map((item) => item.endAt.getTime())));
      const visitDurationMinutes = Math.round((endAt.getTime() - startAt.getTime()) / MINUTE);
      found.push({
        startAt,
        endAt,
        visitDurationMinutes,
        totalPriceCents,
        totalDepositCents,
        waitMinutes,
        mode,
        sequentialMinutes: items.reduce((total, item) => total + item.durationMinutes, 0),
        savedMinutes: Math.max(0, items.reduce((total, item) => total + item.durationMinutes, 0) - visitDurationMinutes),
        score,
        leavesGap,
        items: items.sort((left, right) => left.position - right.position),
      });
    };

    /** Places one area's services one after another from `startMinute`; then `next(endMinute)`. */
    const placeChain = (group: Group, index: number, startMinute: number, next: (endMinute: number) => void) => {
      if (found.length >= SOLUTIONS_PER_START * 3 || steps++ > MAX_STEPS_PER_START) return;
      if (index >= group.items.length) {
        next(startMinute);
        return;
      }
      const selection = group.items[index];
      const previous = index ? assigned[assigned.length - 1] : undefined;
      for (const technician of candidatesFor(selection, previous)) {
        const minutes = durationFor(technician, selection.service);
        if (!freeFor(technician, startMinute, minutes)) continue;
        assigned.push({
          position: selection.position,
          serviceId: selection.service.id,
          serviceName: selection.service.name,
          serviceCategory: selection.service.category,
          priceCents: selection.service.priceCents,
          durationMinutes: minutes,
          depositCents: selection.service.depositCents,
          technicianId: technician.id,
          technicianName: technician.name,
          bundleId: selection.request.bundleId ?? null,
          extraIds: selection.request.extraIds ?? [],
          startAt: at(startMinute),
          endAt: at(startMinute + minutes),
          bufferMinutes: 0,
        });
        placeChain(group, index + 1, startMinute + minutes, next);
        assigned.pop();
      }
    };

    if (groups.length === 1) {
      placeChain(groups[0], 0, commonStartMinute, () => finish("together", 0));
    } else {
      // 1. Together or joining later: one part (the anchor) starts now; each other part starts
      //    while the anchor is still under way, so the client never waits and saves time.
      if (canRunTogether) {
        for (const anchor of groups) {
          const others = groups.filter((group) => group !== anchor);
          placeChain(anchor, 0, commonStartMinute, (anchorEnd) => {
            const placeOthers = (index: number, wait: number) => {
              if (index >= others.length) {
                finish(wait ? "staggered" : "together", wait);
                return;
              }
              for (let offset = 0; commonStartMinute + offset < anchorEnd; offset += innerStep) {
                placeChain(others[index], 0, commonStartMinute + offset, () => placeOthers(index + 1, wait + offset));
                if (steps > MAX_STEPS_PER_START) return;
              }
            };
            placeOthers(0, 0);
          });
        }
      }
      // 2. Otherwise, one part after another, with no wait in between.
      if (!found.length) {
        const orders = groups.length === 2 ? [groups, [groups[1], groups[0]]] : [groups];
        for (const order of orders) {
          const chainAll = (index: number, startMinute: number) => {
            if (index >= order.length) {
              finish("sequential", 0);
              return;
            }
            placeChain(order[index], 0, startMinute, (end) => chainAll(index + 1, end));
          };
          chainAll(0, commonStartMinute);
        }
      }
    }

    // Shortest visit first; at the same length, the one that fits the day best; then the least waiting.
    found.sort((left, right) => left.visitDurationMinutes - right.visitDurationMinutes || right.score - left.score || left.waitMinutes - right.waitMinutes);
    let kept = 0;
    for (const plan of found) {
      const key = planKey(plan);
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push(plan);
      kept += 1;
      if (plans.length >= maxPlans) return sortPlans(plans);
      if (kept >= SOLUTIONS_PER_START) break;
    }
  }
  return sortPlans(plans);
}

/** Earliest first; at the same time, the shortest visit, then the best fit, then by specialist names. */
function sortPlans(plans: VisitPlan[]) {
  return plans.sort((left, right) => {
    const time = left.startAt.getTime() - right.startAt.getTime();
    if (time) return time;
    if (left.visitDurationMinutes !== right.visitDurationMinutes) return left.visitDurationMinutes - right.visitDurationMinutes;
    if (left.score !== right.score) return right.score - left.score;
    if (left.waitMinutes !== right.waitMinutes) return left.waitMinutes - right.waitMinutes;
    return left.items
      .map((item) => item.technicianName)
      .join("|")
      .localeCompare(right.items.map((item) => item.technicianName).join("|"), "es-MX");
  });
}
