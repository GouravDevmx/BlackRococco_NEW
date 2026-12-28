import { describe, expect, it } from "vitest";
import { extrasChange, storedExtras, withExtras } from "../lib/booking/extras";
import { depositFor, priceVisit, visitMinutes } from "../lib/booking/pricing";

/** 1.15 extras: how they read, how they price, and how they show what changed. */
describe("extras", () => {
  it("reads as part of the service: 'Gelish liso con Retiro de gel y Diseño'", () => {
    expect(withExtras("Gelish liso", [])).toBe("Gelish liso");
    expect(withExtras("Gelish liso", [{ name: "Retiro de gel" }])).toBe("Gelish liso con Retiro de gel");
    expect(withExtras("Gelish liso", [{ name: "Retiro de gel" }, { name: "Francés" }, { name: "Cristales" }])).toBe("Gelish liso con Retiro de gel, Francés y Cristales");
  });

  it("adds the extras to the total and to the deposit, keeping the service's own price apart", () => {
    const rule = { depositMode: "PERCENT" as const, depositPercent: 30, depositFixedCents: 0 };
    const priced = priceVisit([
      { serviceId: "gel", priceCents: 35000, bundleId: null, extraCents: 15000 },
      { serviceId: "pedi", priceCents: 55000, bundleId: null },
    ], [], rule);
    expect(priced.prices).toEqual([35000, 55000]);
    expect(priced.totalPriceCents).toBe(105000);
    // The deposit is worked out on the total with the extra (30% of $1,050, rounded up: $320).
    expect(priced.totalDepositCents).toBe(depositFor(105000, rule));
    expect(priced.totalDepositCents).toBe(32000);
  });

  it("an extra inside a bundle comes on top of the bundle price", () => {
    const rule = { depositMode: "NONE" as const, depositPercent: 0, depositFixedCents: 0 };
    const priced = priceVisit([
      { serviceId: "mani", priceCents: 38000, bundleId: "spa", extraCents: 5000 },
      { serviceId: "pedi", priceCents: 55000, bundleId: "spa" },
    ], [{ id: "spa", priceCents: 85000 }], rule);
    expect(priced.prices.reduce((sum, price) => sum + price, 0)).toBe(85000);
    expect(priced.totalPriceCents).toBe(90000);
  });

  it("lengthens only the part it goes with: hands with an extra next to feet at the same time", () => {
    expect(visitMinutes([{ durationMinutes: 60 + 30, groupKey: "area:HANDS" }, { durationMinutes: 75, groupKey: "area:FEET" }])).toBe(90);
  });

  it("reads stored extras safely and says what changed", () => {
    expect(storedExtras(null)).toEqual([]);
    expect(storedExtras("nonsense")).toEqual([]);
    const before = storedExtras([{ id: "a", name: "Diseño", priceCents: 10000, minutes: 15 }, { id: "b", name: "Cristales", priceCents: 5000, minutes: 10 }]);
    expect(before).toHaveLength(2);
    expect(extrasChange(before, before.slice(1))).toBe("se quitó Diseño");
    expect(extrasChange(before.slice(1), before)).toBe("se agregó Diseño");
    expect(extrasChange(before, before)).toBe("");
  });
});
