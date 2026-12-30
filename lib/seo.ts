import { displayPhone, validWhatsappDigits } from "./contact";
import { shortDescription } from "./description";
import type { SalonSettings } from "@prisma/client";
import { configuredAppUrl } from "./app-url";
import type { CatalogBundle, CatalogCategory, CatalogPhoto, CatalogService } from "./catalog-shape";
import { categoryServices } from "./catalog-shape";
import { db } from "./db";

/**
 * Search engines: one place for the public address, service page links and the
 * structured data Google reads (NailSalon, opening hours, services, breadcrumbs).
 * Everything comes from the salon's real settings, team hours and menu.
 */

/** The public address of the site, without a trailing slash, or null when not configured. */
export function siteUrl() {
  return configuredAppUrl();
}

/** "Manicura rusa en seco" → "manicura-rusa-en-seco". */
export function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "servicio";
}

/** A readable, stable link for every bookable service (a repeated name gets -2, -3…). */
export function serviceSlugs(categories: CatalogCategory[]) {
  const slugs = new Map<string, string>();
  const used = new Set<string>();
  for (const service of categories.flatMap(categoryServices)) {
    const base = slugify(service.name);
    let slug = base;
    for (let n = 2; used.has(slug); n += 1) slug = `${base}-${n}`;
    used.add(slug);
    slugs.set(service.id, slug);
  }
  return slugs;
}

export function findServiceBySlug(categories: CatalogCategory[], slug: string) {
  const slugs = serviceSlugs(categories);
  for (const category of categories) {
    for (const service of categoryServices(category)) {
      if (slugs.get(service.id) === slug) {
        const sub = category.subcategories.find((item) => item.services.some((entry) => entry.id === service.id));
        return { service, category, subcategory: sub ?? null, slugs };
      }
    }
  }
  return null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * When the studio is open: on each day, the time when at least one active
 * specialist works (her hours joined together), as schema.org opening hours.
 */
export async function openingHours() {
  const schedules = await db.workSchedule.findMany({
    where: { technician: { active: true } },
    select: { dayOfWeek: true, startMinutes: true, endMinutes: true },
    orderBy: [{ dayOfWeek: "asc" }, { startMinutes: "asc" }],
  });
  const result: { dayOfWeek: string; opens: string; closes: string }[] = [];
  for (let day = 0; day < 7; day += 1) {
    const windows = schedules.filter((item) => item.dayOfWeek === day);
    let current: { start: number; end: number } | null = null;
    for (const window of windows) {
      if (current && window.startMinutes <= current.end) current.end = Math.max(current.end, window.endMinutes);
      else {
        if (current) result.push({ dayOfWeek: DAYS[day], opens: hhmm(current.start), closes: hhmm(current.end) });
        current = { start: window.startMinutes, end: window.endMinutes };
      }
    }
    if (current) result.push({ dayOfWeek: DAYS[day], opens: hhmm(current.start), closes: hhmm(current.end) });
  }
  return result;
}

/** The street address when it is a real one (not the setup placeholder). */
export function realAddress(settings: Pick<SalonSettings, "address"> | null | undefined) {
  const address = settings?.address?.trim();
  return address && !/pendiente/i.test(address) ? address : null;
}

/** A Google Maps link to the studio: directions to its Google place when known, else a search by address. */
/** The map shown on the home page (Google's own embed; no key needed). */
export function mapEmbedUrl(address: string, name: string, lang: "es" | "en" = "es") {
  // "260-A," reads as "260 a …" ("to" in Spanish) and Google draws a route: the letter is left out here.
  const place = address.replace(/(\d)\s*-?\s*[A-Za-z](?=\s*(,|$))/g, "$1");
  return `https://www.google.com/maps?q=${encodeURIComponent(`${name}, ${place}`)}&z=16&hl=${lang}&output=embed`;
}

export function mapsUrl(address: string, name: string, placeId?: string | null) {
  const where = /guadalajara|zapopan|jal\b|jalisco/i.test(address) ? address : `${address}, Guadalajara, Jalisco`;
  if (placeId) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${name}, ${where}`)}&destination_place_id=${encodeURIComponent(placeId)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${where}`)}`;
}

const money = (cents: number) => (cents / 100).toFixed(2);

/** schema.org NailSalon for the studio, from its real settings, hours, photos and menu. */
/** The Google place id inside a Maps or reviews link, if any. */
function placeIdIn(url: string) {
  const match = /place_?id[:=]([A-Za-z0-9_-]{10,})/i.exec(decodeURIComponent(url || ""));
  return match ? match[1] : null;
}

/**
 * 1.19: the address as search engines want it: street, colonia and city from the typed address
 * ("Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal."), with the postal code split out.
 * The city is Zapopan or Tlaquepaque or Tonalá when the address says so, else Guadalajara.
 */
export function postalAddress(address: string) {
  const postalCode = /\b(\d{5})\b/.exec(address)?.[1];
  const city = ["Zapopan", "Tlaquepaque", "Tonalá", "Tlajomulco"].find((name) => new RegExp(name, "i").test(address)) ?? "Guadalajara";
  const street = address
    .replace(/,?\s*\d{5}\s*/, ", ")
    .replace(new RegExp(`,?\\s*${city}\\b.*$`, "i"), "")
    .replace(/,?\s*(Jal\.?|Jalisco)\s*$/i, "")
    .replace(/[,\s]+$/, "")
    .trim();
  return {
    "@type": "PostalAddress",
    streetAddress: street || address,
    addressLocality: city,
    addressRegion: "Jalisco",
    ...(postalCode ? { postalCode } : {}),
    addressCountry: "MX",
  };
}

export function salonJsonLd(input: {
  settings: SalonSettings | null;
  description: string;
  services: CatalogService[];
  bundles?: CatalogBundle[];
  photos: CatalogPhoto[];
  hours: { dayOfWeek: string; opens: string; closes: string }[];
  serviceUrl?: (service: CatalogService) => string | null;
}) {
  const base = siteUrl();
  const name = input.settings?.name || "Black Rococó";
  const address = realAddress(input.settings);
  const currency = input.settings?.currency || "MXN";
  const whatsappDigits = validWhatsappDigits(input.settings?.whatsapp);
  // International form ("+52 33 2655 3522"), so it dials from anywhere and matches Google.
  const phoneDigits = (input.settings?.phone || "").replace(/\D/g, "");
  const telephone = phoneDigits.length === 10 ? `+52 ${displayPhone(phoneDigits)}` : input.settings?.phone || (whatsappDigits ? `+${whatsappDigits}` : null);
  const googleUrl = input.settings?.googleReviewsUrl?.trim() || process.env.SALON_GOOGLE_REVIEWS_URL?.trim() || "";
  const sameAs = [
    ...(input.settings?.instagram ? [`https://instagram.com/${input.settings.instagram}`] : []),
    ...(/^https:\/\//.test(googleUrl) ? [googleUrl] : []),
  ];
  const prices = [...input.services.map((service) => service.priceCents), ...(input.bundles ?? []).map((bundle) => bundle.priceCents)].filter((value) => value > 0);
  return {
    "@context": "https://schema.org",
    "@type": "NailSalon",
    ...(base ? { "@id": `${base}/#salon`, url: base } : {}),
    name,
    description: input.description,
    ...(input.photos.length ? { image: input.photos.slice(0, 3).map((photo) => photo.url) } : base ? { image: `${base}/opengraph-image` } : {}),
    // The number clients reach the salon on: the phone, or the WhatsApp number when there is no phone.
    ...(telephone ? { telephone } : {}),
    ...(address ? { address: postalAddress(address), hasMap: mapsUrl(address, name, placeIdIn(googleUrl)) } : {}),
    areaServed: [{ "@type": "City", name: "Guadalajara" }, { "@type": "City", name: "Zapopan" }],
    // 1.19: the salon's other official pages (Instagram and its Google profile), so search
    // engines tie them to this site.
    ...(sameAs.length ? { sameAs } : {}),
    ...(prices.length ? { priceRange: `$${Math.round(Math.min(...prices) / 100)}–$${Math.round(Math.max(...prices) / 100)} ${currency}` } : {}),
    ...(input.hours.length ? { openingHoursSpecification: input.hours.map((hour) => ({ "@type": "OpeningHoursSpecification", ...hour })) } : {}),
    currenciesAccepted: currency,
    ...(input.services.length
      ? {
          hasOfferCatalog: {
            "@type": "OfferCatalog",
            name: "Servicios",
            itemListElement: [
              ...input.services.map((service) => {
                const url = input.serviceUrl?.(service);
                return {
                  "@type": "Offer",
                  price: money(service.priceCents),
                  priceCurrency: currency,
                  itemOffered: { "@type": "Service", name: service.name, ...(shortDescription(service.description) ? { description: shortDescription(service.description) } : {}), ...(url ? { url } : {}) },
                };
              }),
              ...(input.bundles ?? []).map((bundle) => ({
                "@type": "Offer",
                price: money(bundle.priceCents),
                priceCurrency: currency,
                itemOffered: { "@type": "Service", name: bundle.name, ...(shortDescription(bundle.description) ? { description: shortDescription(bundle.description) } : {}) },
              })),
            ],
          },
        }
      : {}),
  };
}

/** schema.org BreadcrumbList from [name, path] pairs. */
export function breadcrumbJsonLd(items: [string, string][]) {
  const base = siteUrl() ?? "";
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: `${base}${path}` })),
  };
}

const SHORT_DAYS: Record<string, string> = { Monday: "Lun", Tuesday: "Mar", Wednesday: "Mié", Thursday: "Jue", Friday: "Vie", Saturday: "Sáb", Sunday: "Dom" };
const SHORT_DAYS_EN: Record<string, string> = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };
const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Lun–Vie 10:00–19:00 · Sáb 10:00–15:00": consecutive days with the same hours share a line. */
/** "19:00" → "7 p.m.", "10:30" → "10:30 a.m.": how hours are written in Guadalajara. */
export function friendlyClock(value: string, lang: "es" | "en" = "es") {
  const [h, m] = value.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  const suffix = lang === "en" ? (h < 12 ? "am" : "pm") : h < 12 ? "a.m." : "p.m.";
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${suffix}`;
}

export function hoursSummary(hours: { dayOfWeek: string; opens: string; closes: string }[], lang: "es" | "en" = "es") {
  const byDay = new Map<string, string>();
  const names = lang === "en" ? SHORT_DAYS_EN : SHORT_DAYS;
  for (const day of WEEK) {
    const windows = hours.filter((hour) => hour.dayOfWeek === day).map((hour) => `${friendlyClock(hour.opens, lang)}–${friendlyClock(hour.closes, lang)}`);
    if (windows.length) byDay.set(day, windows.join(lang === "en" ? " and " : " y "));
  }
  const lines: string[] = [];
  let start = -1;
  for (let index = 0; index <= WEEK.length; index += 1) {
    const value = byDay.get(WEEK[index]);
    const previous = start >= 0 ? byDay.get(WEEK[start]) : undefined;
    if (start >= 0 && value !== previous) {
      const end = index - 1;
      const days = end === start ? names[WEEK[start]] : `${names[WEEK[start]]}–${names[WEEK[end]]}`;
      lines.push(`${days} ${previous}`);
      start = -1;
    }
    if (start < 0 && value) start = index;
  }
  return lines;
}

/** "manicura rusa, gelish, uñas acrílicas y pedicura spa": what the menu really has, named the way people search. */
export function menuHighlights(services: { name: string }[], extra?: string) {
  const names = services.map((service) => service.name);
  const has = (pattern: RegExp) => names.some((name) => pattern.test(name));
  const found: string[] = [];
  if (has(/manicura rusa/i)) found.push("manicura rusa");
  if (has(/gelish|gel\b/i)) found.push("gelish");
  if (has(/acr[ií]lic/i)) found.push("uñas acrílicas");
  if (has(/pedicura spa/i)) found.push("pedicura spa");
  else if (has(/pedicur/i)) found.push("pedicura");
  if (has(/manicura spa|parafina/i)) found.push("manicura spa");
  if (!found.length) found.push("manicura y pedicura");
  if (extra) found.push(extra);
  if (found.length > 1) return `${found.slice(0, -1).join(", ")} y ${found[found.length - 1]}`;
  return found[0];
}

/**
 * The page title of a service: its name with a capital, and "para pies" when a pies service's
 * name doesn't say so ("gelish" in Pies → "Gelish para pies"), so the result says what it is.
 */
export function serviceTitle(name: string, groupKey: string) {
  const title = name.charAt(0).toLocaleUpperCase("es-MX") + name.slice(1);
  if (groupKey === "area:FEET" && !/pie|pedi/i.test(name)) return `${title} para pies`;
  return title;
}

/** First letter in capitals, and a final period: a staff-written description read as a sentence. */
export function asSentence(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const sentence = trimmed.charAt(0).toLocaleUpperCase("es-MX") + trimmed.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}
