import { describe, expect, it } from "vitest";
import type { CatalogCategory } from "../lib/catalog-shape";
import { depositLine } from "../lib/deposit-copy";
import { findServiceBySlug, mapsUrl, realAddress, serviceSlugs, slugify } from "../lib/seo";

const service = (id: string, name: string) => ({ id, name, description: null, priceCents: 1000, durationMinutes: 30, photos: [], technicianIds: ["t"], groupKey: "manos" });
const categories: CatalogCategory[] = [
  { id: "manos", name: "Manos", services: [service("a", "Manicura rusa en seco")], subcategories: [{ id: "gel", name: "Gelish", services: [service("b", "Gelish con diseño"), service("c", "Gelish con Diseño")] }] },
];

describe("search engine helpers", () => {
  it("makes readable links without accents or symbols", () => {
    expect(slugify("Manicura rusa en seco")).toBe("manicura-rusa-en-seco");
    expect(slugify("Uñas acrílicas · Relleno!")).toBe("unas-acrilicas-relleno");
    expect(slugify("¡¡!!")).toBe("servicio");
  });

  it("gives every service its own link, even with repeated names, and finds it back", () => {
    const slugs = serviceSlugs(categories);
    expect([...slugs.values()]).toEqual(["manicura-rusa-en-seco", "gelish-con-diseno", "gelish-con-diseno-2"]);
    const found = findServiceBySlug(categories, "gelish-con-diseno-2");
    expect(found?.service.id).toBe("c");
    expect(found?.subcategory?.name).toBe("Gelish");
    expect(findServiceBySlug(categories, "no-existe")).toBeNull();
  });

  it("uses the address only when it is real, with a maps link for Guadalajara", () => {
    expect(realAddress({ address: "Dirección pendiente de configurar" })).toBeNull();
    expect(realAddress({ address: " Calle Millet 35 " })).toBe("Calle Millet 35");
    expect(mapsUrl("Calle Millet 35", "Black Rococó")).toContain(encodeURIComponent("Black Rococó, Calle Millet 35, Guadalajara, Jalisco"));
  });

  it("explains the deposit rule in one line, or says nothing without one", () => {
    expect(depositLine({ depositMode: "PERCENT", depositPercent: 30, depositFixedCents: 0 })).toContain("30% del total");
    expect(depositLine({ depositMode: "FIXED", depositPercent: 0, depositFixedCents: 15000 })).toContain("$150");
    expect(depositLine({ depositMode: "NONE", depositPercent: 0, depositFixedCents: 0 })).toBeNull();
  });
});
