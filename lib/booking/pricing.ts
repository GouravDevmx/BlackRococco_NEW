/**
 * Visit prices. A service on its own costs its menu price; services booked as a
 * bundle share the bundle price. The deposit is one salon-wide rule applied to
 * the visit total. Safe to import in the browser (no database access).
 */

export type DepositRule = {
  depositMode: string;
  depositPercent: number;
  depositFixedCents: number;
};

export type PricedLine = { serviceId: string; priceCents: number; bundleId?: string | null };
export type BundlePrice = { id: string; priceCents: number };

/** Deposit for a visit total: a share rounded up to whole tens of pesos, or a fixed amount; never above the total. */
export function depositFor(totalCents: number, rule: DepositRule) {
  if (totalCents <= 0) return 0;
  if (rule.depositMode === "PERCENT" && rule.depositPercent > 0) {
    const raw = (totalCents * Math.min(rule.depositPercent, 100)) / 100;
    return Math.min(totalCents, Math.ceil(raw / 1000) * 1000);
  }
  if (rule.depositMode === "FIXED" && rule.depositFixedCents > 0) return Math.min(totalCents, rule.depositFixedCents);
  return 0;
}

/** Splits an amount in proportion to the weights, in whole cents, so the parts add up exactly. */
export function splitCents(total: number, weights: number[]) {
  if (!weights.length) return [];
  const sum = weights.reduce((acc, weight) => acc + Math.max(0, weight), 0);
  const shares = sum > 0 ? weights.map((weight) => (total * Math.max(0, weight)) / sum) : weights.map(() => total / weights.length);
  const parts = shares.map(Math.floor);
  let left = total - parts.reduce((acc, part) => acc + part, 0);
  const order = shares.map((share, index) => ({ index, rest: share - Math.floor(share) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    parts[index] += 1;
    left -= 1;
  }
  return parts;
}

/**
 * Prices each line of a visit (same order as given) and the deposit of the whole visit,
 * shared out across the lines. Lines that name a bundle share that bundle's price.
 */
export function priceVisit(lines: PricedLine[], bundles: BundlePrice[], rule: DepositRule) {
  const prices = lines.map((line) => line.priceCents);
  const bundleById = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  const bundleIds = [...new Set(lines.map((line) => line.bundleId).filter((id): id is string => Boolean(id)))];
  for (const bundleId of bundleIds) {
    const bundle = bundleById.get(bundleId);
    if (!bundle) continue;
    const indexes = lines.map((line, index) => (line.bundleId === bundleId ? index : -1)).filter((index) => index >= 0);
    const parts = splitCents(bundle.priceCents, indexes.map((index) => lines[index].priceCents));
    indexes.forEach((index, part) => { prices[index] = parts[part]; });
  }
  const totalPriceCents = prices.reduce((acc, price) => acc + price, 0);
  const totalDepositCents = depositFor(totalPriceCents, rule);
  const deposits = splitCents(totalDepositCents, prices);
  return { prices, deposits, totalPriceCents, totalDepositCents };
}

export type TimedService = { durationMinutes: number; groupKey: string };

/**
 * How long a visit takes: services of the same main category (for example two
 * Manos services) follow one another; different main categories (Manos and Pies)
 * are done at the same time by two specialists. The visit lasts as long as its longest part.
 */
export function visitMinutes(services: TimedService[]) {
  const byGroup = new Map<string, number>();
  for (const service of services) byGroup.set(service.groupKey, (byGroup.get(service.groupKey) ?? 0) + service.durationMinutes);
  return Math.max(0, ...byGroup.values());
}
