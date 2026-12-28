/**
 * Describes one visit by what the client chose: per position the service,
 * the specialist and the start time. Safe to import in the browser.
 */
type VisitItemRef = { position: number; serviceId: string; technicianId: string; startAt: string | Date; bundleId?: string | null; extraIds?: string[] | null };

/** 1.15: the extras of a service, order not counting. */
const extrasKey = (ids: string[] | null | undefined) => [...(ids ?? [])].sort().join(",");
export type VisitRef = { items: VisitItemRef[] };

function instant(value: string | Date) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** True when both describe the same visit, position by position. Missing or empty visits never match. */
export function sameVisit(a: VisitRef | null | undefined, b: VisitRef | null | undefined): boolean {
  if (!a || !b || !a.items.length || a.items.length !== b.items.length) return false;
  const left = [...a.items].sort((x, y) => x.position - y.position);
  const right = [...b.items].sort((x, y) => x.position - y.position);
  return left.every((item, index) => {
    const other = right[index];
    const at = instant(item.startAt);
    return item.position === other.position
      && item.serviceId === other.serviceId
      && item.technicianId === other.technicianId
      && (item.bundleId ?? null) === (other.bundleId ?? null)
      && extrasKey(item.extraIds) === extrasKey(other.extraIds)
      && Number.isFinite(at)
      && at === instant(other.startAt);
  });
}
