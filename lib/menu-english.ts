import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n";
import type { BookingExtra, CatalogBundle, CatalogCategory, CatalogService } from "@/lib/catalog-shape";

/**
 * 1.20: English names and descriptions of the menu, kept in MenuTranslation (one row per item,
 * edited in Admin › Servicios › Menú en inglés). Items without a row keep their Spanish name.
 */
export type MenuEnglish = Map<string, { name: string; description: string | null }>;

export async function menuEnglish(): Promise<MenuEnglish> {
  try {
    const rows = await db.menuTranslation.findMany({ select: { entityId: true, name: true, description: true } });
    return new Map(rows.map((row) => [row.entityId, { name: row.name, description: row.description }]));
  } catch (error) {
    console.error("MENU_ENGLISH_FAILED", error instanceof Error ? error.message : error);
    return new Map();
  }
}

function swap<T extends { id: string; name: string; description?: string | null }>(item: T, english: MenuEnglish): T {
  const found = english.get(item.id);
  if (!found) return item;
  return { ...item, name: found.name, ...("description" in item ? { description: found.description?.trim() ? found.description : item.description } : {}) };
}

/** The public menu with English names on English pages; unchanged in Spanish. */
export function localizeCatalog<C extends { categories: CatalogCategory[]; bundles: CatalogBundle[] }>(catalog: C, lang: Lang, english: MenuEnglish): C {
  if (lang !== "en" || !english.size) return catalog;
  const service = (item: CatalogService) => swap(item, english);
  return {
    ...catalog,
    categories: catalog.categories.map((category) => ({
      ...swap(category, english),
      services: category.services.map(service),
      subcategories: category.subcategories.map((sub) => ({ ...swap(sub, english), services: sub.services.map(service) })),
    })),
    bundles: catalog.bundles.map((bundle) => swap(bundle, english)),
  };
}

export function localizeExtras(extras: BookingExtra[], lang: Lang, english: MenuEnglish): BookingExtra[] {
  return lang === "en" && english.size ? extras.map((extra) => swap(extra, english)) : extras;
}

/** One name in English (for messages and saved visits), or the Spanish one. */
export function englishName(english: MenuEnglish, id: string | null | undefined, spanish: string) {
  return (id && english.get(id)?.name) || spanish;
}

type VisitLike = {
  service: { name: string };
  items: { service: { id: string; name: string; bundleName: string | null; extras?: { id: string; name: string }[] } }[];
};

/** 1.20: a client's visit as shown on the English pages: service, package and extra names in English. */
export async function localizeVisit<T extends VisitLike>(visit: T, lang: Lang): Promise<T> {
  if (lang !== "en") return visit;
  const english = await menuEnglish();
  if (!english.size) return visit;
  const bundles = await db.serviceBundle.findMany({ select: { id: true, name: true } }).catch(() => []);
  const bundleByName = new Map(bundles.map((bundle) => [bundle.name, bundle.id]));
  const items = visit.items.map((item) => ({
    ...item,
    service: {
      ...item.service,
      name: englishName(english, item.service.id, item.service.name),
      bundleName: item.service.bundleName ? englishName(english, bundleByName.get(item.service.bundleName), item.service.bundleName) : null,
      ...(item.service.extras ? { extras: item.service.extras.map((extra) => ({ ...extra, name: englishName(english, extra.id, extra.name) })) } : {}),
    },
  }));
  const names = items.map((item) => item.service.name);
  return { ...visit, items, service: { ...visit.service, name: names.length ? [...new Set(names)].join(" + ") : visit.service.name } };
}

/** Spanish menu name → English name (services, packages, extras), for texts saved by name ("A + B"). */
export async function englishByName(english: MenuEnglish): Promise<Map<string, string>> {
  if (!english.size) return new Map();
  try {
    const [services, bundles, extras] = await Promise.all([
      db.service.findMany({ select: { id: true, name: true } }),
      db.serviceBundle.findMany({ select: { id: true, name: true } }),
      db.serviceExtra.findMany({ select: { id: true, name: true } }),
    ]);
    const map = new Map<string, string>();
    for (const item of [...services, ...bundles, ...extras]) {
      const found = english.get(item.id);
      if (found) map.set(item.name, found.name);
    }
    return map;
  } catch {
    return new Map();
  }
}

/** "Manicura rusa + Pedicura spa" → "Russian manicure + Spa pedicure" (parts without English stay). */
export function translateJoinedNames(text: string, byName: Map<string, string>) {
  if (!byName.size) return text;
  return text.split(" + ").map((part) => byName.get(part) ?? part).join(" + ");
}
