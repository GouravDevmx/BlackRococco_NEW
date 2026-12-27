/**
 * Bundles in a visit's service list: each bundled service says "En el paquete Novia" instead of
 * a share of the price ($721.15 + $528.85 for a $1,250 bundle read as a mistake), and the
 * bundle's price shows once.
 */
export function bundleTotals(items: { service: { priceCents: number; bundleName?: string | null } }[]) {
  const totals = new Map<string, number>();
  for (const item of items) {
    const name = item.service.bundleName;
    if (name) totals.set(name, (totals.get(name) ?? 0) + item.service.priceCents);
  }
  return [...totals.entries()].map(([name, priceCents]) => ({ name, priceCents }));
}
