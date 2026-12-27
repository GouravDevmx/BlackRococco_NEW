import { visitMinutes } from "./pricing";

/**
 * Suggestions that help a client book more in one visit, from real menu data only.
 * Browser-safe: used by the booking form.
 */
type Service = { id: string; priceCents: number; durationMinutes: number; groupKey: string };
type Bundle = { id: string; name: string; priceCents: number; serviceIds: string[] };

/** Minutes a service adds to the visit: 0 when another specialist does it while the longest part runs. */
export function extraMinutes(visit: Service[], service: Service) {
  if (!visit.length) return service.durationMinutes;
  return visitMinutes([...visit, service]) - visitMinutes(visit);
}

export type BundleOffer =
  /** Everything in the bundle is already chosen one by one: the bundle costs less. */
  | { kind: "switch"; bundle: Bundle; savingCents: number }
  /** Part of the bundle is chosen: the rest costs less inside the bundle than on its own. */
  | { kind: "complete"; bundle: Bundle; missingIds: string[]; extraCents: number; savingCents: number };

/**
 * The bundle that saves the client the most, given the services she chose one by one.
 * Bundles already chosen, or sharing a service with one, are left out. A bundle is only offered
 * to be completed with services of categories she has nothing in yet (no second manicure).
 */
export function bestBundleOffer(chosenIds: string[], chosenBundleIds: string[], bundles: Bundle[], services: Map<string, Service>): BundleOffer | null {
  const chosen = new Set(chosenIds);
  const taken = new Set(bundles.filter((bundle) => chosenBundleIds.includes(bundle.id)).flatMap((bundle) => bundle.serviceIds));
  const price = (ids: string[]) => ids.reduce((total, id) => total + (services.get(id)?.priceCents ?? 0), 0);
  let best: BundleOffer | null = null;
  for (const bundle of bundles) {
    if (chosenBundleIds.includes(bundle.id) || bundle.serviceIds.some((id) => taken.has(id) || !services.has(id))) continue;
    const have = bundle.serviceIds.filter((id) => chosen.has(id));
    if (!have.length) continue;
    const missingIds = bundle.serviceIds.filter((id) => !chosen.has(id));
    const busy = new Set([...chosenIds.filter((id) => !bundle.serviceIds.includes(id)), ...taken].map((id) => services.get(id)?.groupKey));
    if (missingIds.some((id) => busy.has(services.get(id)!.groupKey))) continue;
    let offer: BundleOffer | null = null;
    if (!missingIds.length) {
      const savingCents = price(have) - bundle.priceCents;
      if (savingCents > 0) offer = { kind: "switch", bundle, savingCents };
    } else {
      const extraCents = bundle.priceCents - price(have);
      const savingCents = price(missingIds) - extraCents;
      if (extraCents > 0 && savingCents > 0) offer = { kind: "complete", bundle, missingIds, extraCents, savingCents };
    }
    if (offer && (!best || offer.savingCents > best.savingCents || (offer.savingCents === best.savingCents && offer.kind === "switch" && best.kind !== "switch"))) best = offer;
  }
  return best;
}
