import { describe, expect, it } from "vitest";
import type { CatalogCategory } from "../lib/catalog-shape";
import { depositLine } from "../lib/deposit-copy";
import { asSentence, findServiceBySlug, friendlyClock, hoursSummary, menuHighlights, salonJsonLd, serviceTitle, mapsUrl, realAddress, serviceSlugs, slugify } from "../lib/seo";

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

  it("summarises opening hours in Spanish, joining days with the same hours", () => {
    const day = (dayOfWeek: string, opens = "10:00", closes = "19:00") => ({ dayOfWeek, opens, closes });
    expect(hoursSummary([day("Monday"), day("Tuesday"), day("Wednesday"), day("Thursday"), day("Friday"), day("Saturday", "10:00", "15:00")])).toEqual(["Lun–Vie 10 a.m.–7 p.m.", "Sáb 10 a.m.–3 p.m."]);
    expect(hoursSummary([day("Monday", "08:00", "12:00"), day("Monday", "13:00", "18:00"), day("Wednesday")])).toEqual(["Lun 8 a.m.–12 p.m. y 1 p.m.–6 p.m.", "Mié 10 a.m.–7 p.m."]);
    expect(hoursSummary([])).toEqual([]);
    expect(["00:00", "09:30", "12:00", "12:30", "23:15"].map((value) => friendlyClock(value))).toEqual(["12 a.m.", "9:30 a.m.", "12 p.m.", "12:30 p.m.", "11:15 p.m."]);
  });
});

describe("local search content from real data (1.11.1)", () => {
  it("names the menu the way people search, only with services it really has", () => {
    const live = ["Manicura rusa con gelish", "Manicura rusa en seco", "gelish", "Gelish con diseño", "Retiro de gel", "Uñas acrílicas", "Pedicura spa", "Pedicura con gelish"].map((name) => ({ name }));
    expect(menuHighlights(live)).toBe("manicura rusa, gelish, uñas acrílicas y pedicura spa");
    expect(menuHighlights([{ name: "Pedicura clásica" }, { name: "Manicura spa con parafina" }])).toBe("pedicura y manicura spa");
    expect(menuHighlights([{ name: "Corte" }])).toBe("manicura y pedicura");
    expect(menuHighlights(live, "paquetes de manos y pies")).toBe("manicura rusa, gelish, uñas acrílicas, pedicura spa y paquetes de manos y pies");
  });

  it("titles a pies service whose name doesn't say so, and capitalizes staff names", () => {
    expect(serviceTitle("gelish", "area:FEET")).toBe("Gelish para pies");
    expect(serviceTitle("Pedicura spa", "area:FEET")).toBe("Pedicura spa");
    expect(serviceTitle("gelish", "area:HANDS")).toBe("Gelish");
    expect(asSentence("aplicacion de color")).toBe("Aplicacion de color.");
    expect(asSentence("Listo.")).toBe("Listo.");
  });

  it("gives the salon a phone: the phone, or the WhatsApp number when there is no phone", () => {
    const base = { settings: null, description: "x", services: [], photos: [], hours: [] };
    const withWhatsapp = salonJsonLd({ ...base, settings: { name: "Black Rococó", phone: null, whatsapp: "+523312345678", address: "", currency: "MXN", instagram: null } as never });
    expect(withWhatsapp).toMatchObject({ telephone: "+523312345678" });
    const withPhone = salonJsonLd({ ...base, settings: { name: "Black Rococó", phone: "+523300000000", whatsapp: "+523312345678", address: "", currency: "MXN", instagram: null } as never });
    expect(withPhone).toMatchObject({ telephone: "+523300000000" });
    expect(salonJsonLd(base)).not.toHaveProperty("telephone");
  });
});

