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

/** A Google Maps link that searches the studio's address in Guadalajara. */
export function mapsUrl(address: string, name: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}, Guadalajara, Jalisco`)}`;
}

const money = (cents: number) => (cents / 100).toFixed(2);

/** schema.org NailSalon for the studio, from its real settings, hours, photos and menu. */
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
  const prices = [...input.services.map((service) => service.priceCents), ...(input.bundles ?? []).map((bundle) => bundle.priceCents)].filter((value) => value > 0);
  return {
    "@context": "https://schema.org",
    "@type": "NailSalon",
    ...(base ? { "@id": `${base}/#salon`, url: base } : {}),
    name,
    description: input.description,
    ...(input.photos.length ? { image: input.photos.slice(0, 3).map((photo) => photo.url) } : base ? { image: `${base}/opengraph-image` } : {}),
    ...(input.settings?.phone ? { telephone: input.settings.phone } : {}),
    ...(address
      ? {
          address: { "@type": "PostalAddress", streetAddress: address, addressLocality: "Guadalajara", addressRegion: "Jalisco", addressCountry: "MX" },
          hasMap: mapsUrl(address, name),
        }
      : {}),
    areaServed: [{ "@type": "City", name: "Guadalajara" }, { "@type": "City", name: "Zapopan" }],
    ...(input.settings?.instagram ? { sameAs: [`https://instagram.com/${input.settings.instagram}`] } : {}),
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
                  itemOffered: { "@type": "Service", name: service.name, ...(service.description ? { description: service.description } : {}), ...(url ? { url } : {}) },
                };
              }),
              ...(input.bundles ?? []).map((bundle) => ({
                "@type": "Offer",
                price: money(bundle.priceCents),
                priceCurrency: currency,
                itemOffered: { "@type": "Service", name: bundle.name, ...(bundle.description ? { description: bundle.description } : {}) },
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
const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Lun–Vie 10:00–19:00 · Sáb 10:00–15:00": consecutive days with the same hours share a line. */
/** "19:00" → "7 p.m.", "10:30" → "10:30 a.m.": how hours are written in Guadalajara. */
export function friendlyClock(value: string) {
  const [h, m] = value.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "a.m." : "p.m."}`;
}

export function hoursSummary(hours: { dayOfWeek: string; opens: string; closes: string }[]) {
  const byDay = new Map<string, string>();
  for (const day of WEEK) {
    const windows = hours.filter((hour) => hour.dayOfWeek === day).map((hour) => `${friendlyClock(hour.opens)}–${friendlyClock(hour.closes)}`);
    if (windows.length) byDay.set(day, windows.join(" y "));
  }
  const lines: string[] = [];
  let start = -1;
  for (let index = 0; index <= WEEK.length; index += 1) {
    const value = byDay.get(WEEK[index]);
    const previous = start >= 0 ? byDay.get(WEEK[start]) : undefined;
    if (start >= 0 && value !== previous) {
      const end = index - 1;
      const days = end === start ? SHORT_DAYS[WEEK[start]] : `${SHORT_DAYS[WEEK[start]]}–${SHORT_DAYS[WEEK[end]]}`;
      lines.push(`${days} ${previous}`);
      start = -1;
    }
    if (start < 0 && value) start = index;
  }
  return lines;
}
