import { describe, expect, it } from "vitest";
import { bestBundleOffer, extraMinutes } from "../lib/booking/upsell";

const svc = (id: string, priceCents: number, durationMinutes: number, groupKey: string) => ({ id, priceCents, durationMinutes, groupKey });
const gelish = svc("gelish", 35000, 60, "manos");
const rusa = svc("rusa", 45000, 75, "manos");
const pedicura = svc("pedicura", 48000, 60, "pies");
const spa = svc("spa", 55000, 75, "pies");
const services = new Map([gelish, rusa, pedicura, spa].map((service) => [service.id, service]));
const bundles = [
  { id: "b-gelish", name: "Gelish manos y pies", priceCents: 75000, serviceIds: ["gelish", "pedicura"] },
  { id: "b-spa", name: "Spa manos y pies", priceCents: 85000, serviceIds: ["rusa", "spa"] },
];

describe("minutes a service adds to the visit", () => {
  it("is 0 when another specialist does it within the longest part, and adds up in the same category", () => {
    expect(extraMinutes([rusa], pedicura)).toBe(0); // 60 min of pies while 75 min of manos
    expect(extraMinutes([gelish], spa)).toBe(15); // pies 75 > manos 60
    expect(extraMinutes([gelish], rusa)).toBe(75); // same category: one after the other
    expect(extraMinutes([], gelish)).toBe(60);
  });
});

describe("the bundle offer that saves the most", () => {
  it("offers to switch when every service of a bundle is chosen one by one", () => {
    expect(bestBundleOffer(["gelish", "pedicura"], [], bundles, services)).toMatchObject({ kind: "switch", bundle: { id: "b-gelish" }, savingCents: 8000 });
  });
  it("offers to complete a bundle when the missing part costs less inside it", () => {
    // Gelish $350 chosen: the bundle adds Pedicura con gelish for $400 instead of $480.
    expect(bestBundleOffer(["gelish"], [], bundles, services)).toEqual({ kind: "complete", bundle: bundles[0], missingIds: ["pedicura"], extraCents: 40000, savingCents: 8000 });
  });
  it("offers nothing without a saving, for bundles already chosen, or with nothing in common", () => {
    expect(bestBundleOffer([], [], bundles, services)).toBeNull();
    expect(bestBundleOffer(["gelish"], ["b-gelish"], bundles, services)).toBeNull();
    expect(bestBundleOffer(["gelish"], [], [{ ...bundles[0], priceCents: 90000 }], services)).toBeNull();
  });
  it("does not offer a second service of a category already in the visit", () => {
    // Russian manicure + Pedicura con gelish: completing the gelish bundle would add a second manicure.
    expect(bestBundleOffer(["rusa", "pedicura"], [], bundles, services)).toBeNull();
  });
  it("prefers the larger saving", () => {
    expect(bestBundleOffer(["gelish", "rusa", "spa"], [], bundles, services)).toMatchObject({ kind: "switch", bundle: { id: "b-spa" }, savingCents: 15000 });
  });
});
