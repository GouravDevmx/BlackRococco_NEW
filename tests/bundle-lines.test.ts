import { describe, expect, it } from "vitest";
import { bundleTotals } from "../lib/bundle-lines";

describe("bundle lines (1.14.1)", () => {
  it("shows a bundle's price once instead of its services' odd shares", () => {
    const items = [
      { service: { priceCents: 72115, bundleName: "Novia" } },
      { service: { priceCents: 52885, bundleName: "Novia" } },
      { service: { priceCents: 15000, bundleName: null } },
    ];
    expect(bundleTotals(items)).toEqual([{ name: "Novia", priceCents: 125000 }]);
    expect(bundleTotals([{ service: { priceCents: 15000 } }])).toEqual([]);
  });
});
