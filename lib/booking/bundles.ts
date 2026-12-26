import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../errors";

type BundleDb = Pick<PrismaClient | Prisma.TransactionClient, "serviceBundle">;
export type VisitBundle = { id: string; name: string; priceCents: number };

/**
 * The bundles named in a visit, checked against what is on the menu now: each
 * bundle must be offered and the visit must hold exactly its services, once each.
 */
export async function loadVisitBundles(client: BundleDb, lines: { serviceId: string; bundleId?: string | null }[]): Promise<VisitBundle[]> {
  const ids = [...new Set(lines.map((line) => line.bundleId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return [];
  const bundles = await client.serviceBundle.findMany({
    where: { id: { in: ids } },
    include: { items: { select: { serviceId: true } } },
  });
  for (const id of ids) {
    const bundle = bundles.find((item) => item.id === id);
    const booked = lines.filter((line) => line.bundleId === id).map((line) => line.serviceId).sort();
    const offered = (bundle?.items ?? []).map((item) => item.serviceId).sort();
    if (!bundle || !bundle.active || !offered.length || booked.join("|") !== offered.join("|")) {
      throw new AppError("Ese paquete cambió. Vuelve a elegirlo en el menú.", 409, "BUNDLE_CHANGED");
    }
  }
  return bundles.map(({ id, name, priceCents }) => ({ id, name, priceCents }));
}
