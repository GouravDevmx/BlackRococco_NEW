import { describe, expect, it } from "vitest";
import { shortDescription, splitDescription } from "@/lib/description";
import { mapEmbedUrl } from "@/lib/seo";
import { serviceDetails } from "@/lib/service-details";

describe("service descriptions (1.22)", () => {
  it("keeps a one-line description as it was", () => {
    expect(splitDescription("Gelish en un tono.")).toEqual({ summary: "Gelish en un tono.", includes: [], notes: [] });
    expect(shortDescription(null)).toBeNull();
  });
  it("separates the summary, what is included and the notes", () => {
    expect(splitDescription("Corto.\r\n\r\n- Limado\r\n• Color\r\n\r\nDura semanas.")).toEqual({ summary: "Corto.", includes: ["Limado", "Color"], notes: ["Dura semanas."] });
    expect(shortDescription("- Limado")).toBeNull();
  });
});

describe("details window (1.22)", () => {
  const service = (id: string, priceCents: number) => ({ id, name: id, description: "x\n- y", priceCents, durationMinutes: 60, photos: [], technicianIds: [], groupKey: id });
  const catalog = {
    categories: [{ id: "c", name: "Manos", services: [service("a", 300), service("b", 400)], subcategories: [] }],
    bundles: [{ id: "p", name: "Pack", description: null, priceCents: 600, regularPriceCents: 700, durationMinutes: 60, serviceIds: ["a", "b"], photos: [] }],
  };
  const extras = [
    { id: "e1", name: "Retiro", description: "retiro", priceCents: 10, durationMinutes: 5, wholeVisit: false, serviceIds: ["a"] },
    { id: "e2", name: "Bebida", description: null, priceCents: 0, durationMinutes: 0, wholeVisit: true, serviceIds: [] },
  ];
  it("offers the package at its real added price and only the extras that fit", () => {
    const [a, b, pack] = serviceDetails(catalog, extras, "es");
    expect(a.offer).toEqual({ id: "p", add: "b", addCents: 300, savingCents: 100 });
    expect(a.extras.map((extra) => extra.id)).toEqual(["e1", "e2"]);
    expect(a.extras[0].description).toBeNull();
    expect(b.extras.map((extra) => extra.id)).toEqual(["e2"]);
    expect(pack.parts).toEqual([{ name: "a", includes: ["y"] }, { name: "b", includes: ["y"] }]);
    expect(pack.lines).toEqual([{ serviceId: "a", bundleId: "p" }, { serviceId: "b", bundleId: "p" }]);
  });
});

describe("home page map (1.22)", () => {
  it("leaves out the letter after the street number, which Google reads as a route", () => {
    const query = new URL(mapEmbedUrl("Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal.", "Black Rococó")).searchParams.get("q");
    expect(query).toBe("Black Rococó, Calz. de las Palmas 260, Granja, 45010 Zapopan, Jal.");
  });
});
