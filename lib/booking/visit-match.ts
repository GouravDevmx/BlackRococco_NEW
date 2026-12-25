/**
 * Describes one visit by what the client chose: layout, and per position the
 * service, the specialist and the start time. Safe to import in the browser.
 */
export type VisitItemRef = { position: number; serviceId: string; technicianId: string; startAt: string | Date };
export type VisitRef = { layout: "SEQUENTIAL" | "PARALLEL"; items: VisitItemRef[] };

function instant(value: string | Date) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** True when both describe the same visit, position by position. Missing or empty visits never match. */
export function sameVisit(a: VisitRef | null | undefined, b: VisitRef | null | undefined): boolean {
  if (!a || !b || !a.items.length || a.items.length !== b.items.length) return false;
  if (a.items.length > 1 && a.layout !== b.layout) return false;
  const left = [...a.items].sort((x, y) => x.position - y.position);
  const right = [...b.items].sort((x, y) => x.position - y.position);
  return left.every((item, index) => {
    const other = right[index];
    const at = instant(item.startAt);
    return item.position === other.position
      && item.serviceId === other.serviceId
      && item.technicianId === other.technicianId
      && Number.isFinite(at)
      && at === instant(other.startAt);
  });
}
