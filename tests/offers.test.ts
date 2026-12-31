import { describe, expect, it } from "vitest";
import { serviceLook, packageLook } from "../components/NailArt";
import { homeContent } from "../lib/home-content";
import { NO_OFFER_DISCOUNT, liveOffers, offerHref, offerNote, offerSchema, offerState, offerText, type Offer } from "../lib/offers";

const offer = (change: Partial<Offer> = {}): Offer => ({ id: "abc123def", kind: "christmas", active: true, value: { es: "15 %", en: "" }, title: { es: "Navidad", en: "Christmas" }, detail: { es: "En gelish", en: "" }, from: "2026-12-01", until: "2026-12-25", target: "booking", discount: NO_OFFER_DISCOUNT, ...change });
const at = (iso: string) => new Date(iso);
const ZONE = "America/Mexico_City";

describe("offers on the first screen", () => {
  it("shows nothing until the salon adds one", () => {
    expect(homeContent(null).offers).toEqual([]);
    expect(homeContent({ sections: { craft: true } }).offers).toEqual([]);
  });
  it("runs from its first day to its last day in the salon's time zone", () => {
    expect(offerState(offer(), "2026-11-30")).toBe("waiting");
    expect(offerState(offer(), "2026-12-01")).toBe("live");
    expect(offerState(offer(), "2026-12-25")).toBe("live");
    expect(offerState(offer(), "2026-12-26")).toBe("ended");
    // 11:30 p.m. on the 25th in Guadalajara is already the 26th in UTC.
    expect(liveOffers([offer()], ZONE, at("2026-12-26T05:30:00Z"))).toHaveLength(1);
    expect(liveOffers([offer()], ZONE, at("2026-12-26T06:30:00Z"))).toHaveLength(0);
  });
  it("hides an offer that is off or has no title, and keeps three at most", () => {
    const now = at("2026-12-10T18:00:00Z");
    expect(liveOffers([offer({ active: false }), offer({ title: { es: "", en: "" } })], ZONE, now)).toHaveLength(0);
    expect(liveOffers([1, 2, 3, 4].map((n) => offer({ id: `offer00${n}` })), ZONE, now).map((item) => item.id)).toEqual(["offer001", "offer002", "offer003"]);
  });
  it("falls back to Spanish, links to what it is for, and writes the team's note in Spanish", () => {
    expect(offerText(offer(), "en")).toMatchObject({ value: "15 %", title: "Christmas", detail: "En gelish" });
    expect(offerHref(offer(), "/booking")).toBe("/booking?oferta=abc123def");
    expect(offerHref(offer({ target: "bundle:xyz" }), "/en/booking")).toBe("/en/booking?paquete=xyz&oferta=abc123def");
    expect(offerNote(offer())).toBe("Oferta: 15 % Navidad (En gelish)");
  });
  it("writes the big words from the real discount, so the ticket can't promise something else", () => {
    const priced = offer({ value: { es: "50 %", en: "50%" }, discount: { ...NO_OFFER_DISCOUNT, mode: "PERCENT", percent: 15 } });
    expect(offerText(priced, "es").value).toBe("15 %");
    expect(offerText(offer({ discount: { ...NO_OFFER_DISCOUNT, mode: "FIXED", amountCents: 10000 } }), "en").value).toBe("$100");
    expect(offerSchema.safeParse(offer({ discount: { ...NO_OFFER_DISCOUNT, mode: "PERCENT", percent: 0 } })).success).toBe(false);
    expect(offerSchema.safeParse({ ...offer(), discount: undefined }).data?.discount.mode).toBe("NONE");
  });
  it("refuses links to anywhere else", () => {
    expect(offerSchema.safeParse(offer({ target: "https://example.com" })).success).toBe(false);
    expect(offerSchema.safeParse(offer({ target: "service:abc" })).success).toBe(true);
  });
});

describe("the picture of a service", () => {
  it("follows the service's name in both languages", () => {
    expect([serviceLook("Manicura rusa en seco"), serviceLook("Manicura rusa con gelish"), serviceLook("Gelish con diseño"), serviceLook("Pedicura con gelish"), serviceLook("Relleno de acrílico")]).toEqual(["wine", "noir", "design", "pedigel", "acrylic"]);
    expect([serviceLook("Russian dry manicure"), serviceLook("Spa pedicure"), serviceLook("Gel manicure")]).toEqual(["wine", "pedi", "gel"]);
    expect([packageLook("Novia"), packageLook("Spa manos y pies"), packageLook("Hands and feet gel")]).toEqual(["bridal", "spa", "gelish"]);
  });
});
