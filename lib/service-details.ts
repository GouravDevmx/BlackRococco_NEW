import { categoryServices, type BookingExtra, type CatalogBundle, type CatalogCategory, type CatalogPhoto } from "./catalog-shape";
import { splitDescription } from "./description";
import { depositLine } from "./deposit-copy";
import type { DepositRule } from "./booking/pricing";
import { tr, type Lang } from "./i18n";
import { cancellationPolicyText } from "./policy-copy";

/** Everything the details window shows about one service or package (see ServiceDialog). */
export type ServiceDetail = {
  id: string;
  name: string;
  category: string;
  summary: string;
  includes: string[];
  notes: string[];
  /** Packages: each service inside, with what it includes. */
  parts: { name: string; includes: string[] }[];
  priceCents: number;
  regularCents: number | null;
  minutes: number;
  photos: CatalogPhoto[];
  /** The start of its booking link: "service=…" or "paquete=…". */
  booking: string;
  /** What to ask the server for its free times. */
  lines: { serviceId: string; bundleId: string | null }[];
  extras: { id: string; name: string; description: string | null; priceCents: number; minutes: number }[];
  /** The package that adds the most value to this service. */
  offer: { id: string; add: string; addCents: number; savingCents: number } | null;
  swatch: number;
};

export type DetailRules = { locale: string; currency: string; timezone: string; bookingPath: string; rules: string[] };

export function detailRules(settings: DepositRule & { locale: string; currency: string; timezone: string; cancellationCutoffHours: number | null }, lang: Lang, bookingPath: string): DetailRules {
  const deposit = depositLine(settings, settings.locale, settings.currency, lang);
  return {
    locale: settings.locale, currency: settings.currency, timezone: settings.timezone, bookingPath,
    rules: [deposit, settings.cancellationCutoffHours != null ? cancellationPolicyText(settings.cancellationCutoffHours, lang) : null].filter((rule): rule is string => Boolean(rule)),
  };
}

export function serviceDetails(catalog: { categories: CatalogCategory[]; bundles: CatalogBundle[] }, extras: BookingExtra[], lang: Lang): ServiceDetail[] {
  const services = catalog.categories.flatMap(categoryServices);
  const byId = new Map(services.map((service) => [service.id, service]));
  const visitExtras = extras.filter((extra) => extra.wholeVisit);
  const shape = (extra: BookingExtra) => ({
    id: extra.id, name: extra.name, priceCents: extra.priceCents, minutes: extra.durationMinutes,
    description: extra.description && extra.description.trim().toLowerCase() !== extra.name.trim().toLowerCase() ? extra.description : null,
  });
  const single: ServiceDetail[] = catalog.categories.flatMap((category, order) => categoryServices(category).map((service, index) => {
    const text = splitDescription(service.description);
    const best = catalog.bundles
      .filter((bundle) => bundle.serviceIds.includes(service.id) && bundle.serviceIds.length > 1 && bundle.regularPriceCents > bundle.priceCents)
      .sort((a, b) => (b.regularPriceCents - b.priceCents) - (a.regularPriceCents - a.priceCents))[0];
    return {
      id: service.id, name: service.name, category: category.name, ...text, parts: [],
      priceCents: service.priceCents, regularCents: null, minutes: service.durationMinutes, photos: service.photos,
      booking: `service=${encodeURIComponent(service.id)}`,
      lines: [{ serviceId: service.id, bundleId: null }],
      extras: [...extras.filter((extra) => !extra.wholeVisit && extra.serviceIds.includes(service.id)), ...visitExtras].map(shape),
      offer: best ? {
        id: best.id,
        add: best.serviceIds.filter((id) => id !== service.id).map((id) => byId.get(id)?.name).filter(Boolean).join(" + "),
        addCents: best.priceCents - service.priceCents,
        savingCents: best.regularPriceCents - best.priceCents,
      } : null,
      swatch: index + order * 2,
    };
  }));
  const packages: ServiceDetail[] = catalog.bundles.map((bundle, index) => ({
    id: bundle.id, name: bundle.name, category: tr(lang, "Paquetes"), ...splitDescription(bundle.description),
    parts: bundle.serviceIds.map((id) => byId.get(id)).filter((service) => service !== undefined).map((service) => ({ name: service.name, includes: splitDescription(service.description).includes })),
    priceCents: bundle.priceCents, regularCents: bundle.regularPriceCents > bundle.priceCents ? bundle.regularPriceCents : null,
    minutes: bundle.durationMinutes, photos: bundle.photos,
    booking: `paquete=${encodeURIComponent(bundle.id)}`,
    lines: bundle.serviceIds.map((serviceId) => ({ serviceId, bundleId: bundle.id })),
    extras: visitExtras.map(shape), offer: null, swatch: index + 1,
  }));
  return [...single, ...packages];
}
