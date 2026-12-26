/** What the public menu looks like. Safe to import in the browser. */

export type CatalogPhoto = { url: string; width: number; height: number };
export type CatalogService = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  durationMinutes: number;
  photos: CatalogPhoto[];
  technicianIds: string[];
  /** Main category: services of different main categories are done at the same time. */
  groupKey: string;
};
type CatalogSubcategory = { id: string; name: string; services: CatalogService[] };
/** A main category: services placed directly in it, then its subcategories. */
export type CatalogCategory = { id: string; name: string; services: CatalogService[]; subcategories: CatalogSubcategory[] };
export type CatalogTechnician = { id: string; name: string; serviceIds: string[] };
export type CatalogBundle = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  /** What the services cost one by one. */
  regularPriceCents: number;
  durationMinutes: number;
  serviceIds: string[];
  photos: CatalogPhoto[];
};

/** Every bookable service of a category, direct ones first. */
export function categoryServices(category: CatalogCategory) {
  return [...category.services, ...category.subcategories.flatMap((sub) => sub.services)];
}
