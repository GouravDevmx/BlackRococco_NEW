import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../errors";
import type { BookingExtra } from "../catalog-shape";

/**
 * 1.15 extras: add-ons chosen only on the booking page (Retiro de gel, Diseño, masaje de cabeza,
 * una bebida…). A chosen extra belongs to one service of the visit: it adds its minutes to that
 * service's block (same specialist, no hand-off) and its price to the visit. Extras "for the whole
 * visit" ride on the visit's first service.
 */
export type ExtraSnapshot = { id: string; name: string; priceCents: number; minutes: number; wholeVisit?: boolean };
export type ChosenExtras = { extras: ExtraSnapshot[]; minutes: number; priceCents: number };

type Db = PrismaClient | Prisma.TransactionClient;
type ItemWithExtras = { position: number; serviceId: string; extraIds?: string[] | null; extras?: ExtraSnapshot[] | null };

export const NO_EXTRAS: ChosenExtras = { extras: [], minutes: 0, priceCents: 0 };

function total(extras: ExtraSnapshot[]): ChosenExtras {
  return { extras, minutes: extras.reduce((sum, extra) => sum + extra.minutes, 0), priceCents: extras.reduce((sum, extra) => sum + extra.priceCents, 0) };
}

/** The extras saved on a booked service (JSON column), read safely. */
export function storedExtras(value: unknown): ExtraSnapshot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.name !== "string") return [];
    return [{ id: item.id, name: item.name, priceCents: Number(item.priceCents) || 0, minutes: Number(item.minutes) || 0, wholeVisit: item.wholeVisit === true }];
  });
}

/**
 * Checks and prices the extras of each service of a visit. New choices come as ids and are read
 * from the catalog (active, offered with that service or with the whole visit, each once); a
 * booked visit being moved passes its saved extras, which keep the price and minutes they were
 * sold with.
 */
export async function resolveExtras(db: Db, items: ItemWithExtras[]): Promise<Map<number, ChosenExtras>> {
  const result = new Map<number, ChosenExtras>();
  const wanted = [...new Set(items.flatMap((item) => (item.extras ? [] : item.extraIds ?? [])))];
  const catalog = wanted.length
    ? await db.serviceExtra.findMany({ where: { id: { in: wanted } }, include: { services: { select: { serviceId: true } } } })
    : [];
  const byId = new Map(catalog.map((extra) => [extra.id, extra]));
  const wholeVisitSeen = new Set<string>();
  for (const item of items) {
    if (item.extras) {
      result.set(item.position, total(item.extras));
      for (const extra of item.extras) if (extra.wholeVisit) wholeVisitSeen.add(extra.id);
      continue;
    }
    const ids = item.extraIds ?? [];
    if (new Set(ids).size !== ids.length) throw new AppError("Cada extra se elige una sola vez.", 400, "DUPLICATE_EXTRA");
    const chosen: ExtraSnapshot[] = [];
    for (const id of ids) {
      const extra = byId.get(id);
      if (!extra || !extra.active) throw new AppError("Uno de los extras ya no está disponible.", 400, "INVALID_EXTRA");
      if (extra.wholeVisit) {
        if (wholeVisitSeen.has(id)) throw new AppError("Ese extra es para toda la visita: se elige una vez.", 400, "DUPLICATE_EXTRA");
        wholeVisitSeen.add(id);
      } else if (!extra.services.some((link) => link.serviceId === item.serviceId)) {
        throw new AppError("Ese extra no se ofrece con el servicio elegido.", 400, "EXTRA_NOT_OFFERED");
      }
      chosen.push({ id: extra.id, name: extra.name, priceCents: extra.priceCents, minutes: extra.durationMinutes, ...(extra.wholeVisit ? { wholeVisit: true } : {}) });
    }
    result.set(item.position, chosen.length ? total(chosen) : NO_EXTRAS);
  }
  return result;
}

/** "Gelish liso con Retiro de gel y Diseño": a service and its extras, as clients read it. */
export function withExtras(serviceName: string, extras: { name: string }[]) {
  if (!extras.length) return serviceName;
  const names = extras.map((extra) => extra.name);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  return `${serviceName} con ${list}`;
}

/**
 * The extras a booked service keeps when staff move or change the visit: without a list, all it
 * had; with a list, the ones kept come as sold and any new one is read from the catalog (active,
 * offered with that service or with the whole visit).
 */
export async function mergeExtras(db: Db, current: ExtraSnapshot[], requestedIds: string[] | null | undefined, serviceId: string): Promise<ExtraSnapshot[]> {
  if (!requestedIds) return current;
  if (new Set(requestedIds).size !== requestedIds.length) throw new AppError("Cada extra se elige una sola vez.", 400, "DUPLICATE_EXTRA");
  const fresh = requestedIds.filter((id) => !current.some((extra) => extra.id === id));
  const catalog = fresh.length ? await db.serviceExtra.findMany({ where: { id: { in: fresh } }, include: { services: { select: { serviceId: true } } } }) : [];
  return requestedIds.map((id) => {
    const kept = current.find((extra) => extra.id === id);
    if (kept) return kept;
    const extra = catalog.find((entry) => entry.id === id);
    if (!extra || !extra.active) throw new AppError("Uno de los extras ya no está disponible.", 400, "INVALID_EXTRA");
    if (!extra.wholeVisit && !extra.services.some((link) => link.serviceId === serviceId)) {
      throw new AppError("Ese extra no se ofrece con el servicio elegido.", 400, "EXTRA_NOT_OFFERED");
    }
    return { id: extra.id, name: extra.name, priceCents: extra.priceCents, minutes: extra.durationMinutes, ...(extra.wholeVisit ? { wholeVisit: true } : {}) };
  });
}

/** "se quitó Diseño; se agregó Francés" for the visit's history (empty when nothing changed). */
export function extrasChange(before: ExtraSnapshot[], after: ExtraSnapshot[]) {
  const removed = before.filter((extra) => !after.some((other) => other.id === extra.id)).map((extra) => extra.name);
  const added = after.filter((extra) => !before.some((other) => other.id === extra.id)).map((extra) => extra.name);
  return [removed.length ? `se quitó ${removed.join(", ")}` : "", added.length ? `se agregó ${added.join(", ")}` : ""].filter(Boolean).join("; ");
}

/** The extras shown on the booking page: visible ones, each with the bookable services it goes with. */
export async function bookingExtras(db: Db): Promise<BookingExtra[]> {
  const extras = await db.serviceExtra.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { services: { where: { service: { active: true, archivedAt: null } }, select: { serviceId: true } } },
  });
  return extras
    .map((extra) => ({
      id: extra.id,
      name: extra.name,
      description: extra.description,
      priceCents: extra.priceCents,
      durationMinutes: extra.durationMinutes,
      wholeVisit: extra.wholeVisit,
      serviceIds: extra.wholeVisit ? [] : extra.services.map((link) => link.serviceId),
    }))
    .filter((extra) => extra.wholeVisit || extra.serviceIds.length);
}
