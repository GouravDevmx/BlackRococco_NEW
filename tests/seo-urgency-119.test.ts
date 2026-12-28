import { describe, expect, it } from "vitest";
import { activeAnnouncement, shortCount } from "../lib/announcement";
import { guideBySlug, guides, guidesForService, servicesForGuide } from "../lib/guides";
import { postalAddress, salonJsonLd } from "../lib/seo";

/** 1.19 (GS, 28 Dec 17:25): SEO in code, honest urgency, clearer pages. */
describe("1.19: announcement, social proof, Google data and guides", () => {
  it("the announcement shows until its end date in the salon's time zone, then hides by itself", () => {
    const settings = { announcementText: "  Agenda de enero abierta ", announcementLink: "/booking", announcementUntil: "2027-01-31", timezone: "America/Mexico_City" };
    // 31 Jan, 11 p.m. in Guadalajara is already 1 Feb in UTC: still shown.
    expect(activeAnnouncement(settings, new Date("2027-02-01T05:00:00Z"))).toEqual({ text: "Agenda de enero abierta", link: "/booking" });
    expect(activeAnnouncement(settings, new Date("2027-02-01T07:00:00Z"))).toBeNull();
    expect(activeAnnouncement({ ...settings, announcementUntil: null }, new Date("2030-01-01T00:00:00Z"))?.text).toBe("Agenda de enero abierta");
    expect(activeAnnouncement({ ...settings, announcementText: "   " })).toBeNull();
    expect(activeAnnouncement(null)).toBeNull();
  });

  it("follower counts read the way people say them", () => {
    expect(shortCount(950)).toBe("950");
    expect(shortCount(4200)).toBe("4.2 mil");
    expect(shortCount(4290)).toBe("4.2 mil");
    expect(shortCount(12000)).toBe("12 mil");
  });

  it("Google gets the city, postal code, international phone, map of the place and the other official pages", () => {
    expect(postalAddress("Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal.")).toEqual({
      "@type": "PostalAddress", streetAddress: "Calz. de las Palmas 260-A, Granja", addressLocality: "Zapopan", addressRegion: "Jalisco", postalCode: "45010", addressCountry: "MX",
    });
    expect(postalAddress("Av. Chapultepec 120")).toMatchObject({ streetAddress: "Av. Chapultepec 120", addressLocality: "Guadalajara" });
    const data = salonJsonLd({
      settings: { name: "Black Rococó", phone: "3326553522", whatsapp: null, address: "Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal.", currency: "MXN", instagram: "black.rococo", googleReviewsUrl: "https://www.google.com/maps/place/?q=place_id:ChIJSY11cUCvKIQRM3uzYs56hI0" } as never,
      description: "x", services: [], photos: [], hours: [],
    }) as Record<string, unknown>;
    expect(data.telephone).toBe("+52 33 2655 3522");
    expect(data.sameAs).toEqual(["https://instagram.com/black.rococo", "https://www.google.com/maps/place/?q=place_id:ChIJSY11cUCvKIQRM3uzYs56hI0"]);
    expect(String(data.hasMap)).toContain("destination_place_id=ChIJSY11cUCvKIQRM3uzYs56hI0");
    expect(data.address).toMatchObject({ addressLocality: "Zapopan", postalCode: "45010" });
  });

  it("every guide is complete, short enough for search results, and links to matching services only", () => {
    expect(new Set(guides.map((guide) => guide.slug)).size).toBe(guides.length);
    for (const guide of guides) {
      expect(guide.slug).toMatch(/^[a-z0-9-]+$/);
      expect(guide.description.length).toBeLessThanOrEqual(160);
      expect(guide.title.length).toBeLessThanOrEqual(60);
      expect(guide.sections.length).toBeGreaterThanOrEqual(3);
      expect(guide.faq.length).toBeGreaterThanOrEqual(3);
      expect(guide.updated >= guide.published).toBe(true);
    }
    const menu = [{ name: "Manicura rusa en seco" }, { name: "Uñas acrílicas" }, { name: "Pedicura spa" }, { name: "Gelish liso" }];
    expect(servicesForGuide(guideBySlug("que-es-la-manicura-rusa")!, menu).map((service) => service.name)).toEqual(["Manicura rusa en seco"]);
    expect(servicesForGuide(guideBySlug("gelish-acrilico-o-rubber")!, menu).map((service) => service.name)).toEqual(["Uñas acrílicas", "Gelish liso"]);
    expect(guidesForService("Pedicura spa")).toEqual([]);
    expect(guidesForService("Manicura rusa con gelish").map((guide) => guide.slug)).toContain("que-es-la-manicura-rusa");
  });
});
