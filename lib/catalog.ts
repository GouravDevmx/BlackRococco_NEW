/**
 * Since 1.8 a service has a category (Manos, Pies) and, optionally, a subcategory
 * (Gelish, Manicura rusa…). The two lists are separate: any subcategory can be used in any category.
 */

/** Category names as clients and staff read them: "Manos · Gelish". */
export function categoryLabel(service: { category: { name: string }; subcategory?: { name: string } | null }) {
  return service.subcategory ? `${service.category.name} · ${service.subcategory.name}` : service.category.name;
}

/** Prisma include that loads what categoryLabel and mainCategory need. */
export const serviceCategoryInclude = {
  category: { select: { id: true, name: true, sortOrder: true, area: true } },
  subcategory: { select: { id: true, name: true } },
} as const;

export type BodyAreaValue = "HANDS" | "FEET" | "OTHER";

/** The part of a visit a category's services belong to: one part per body area. */
export function visitGroupKey(category: { id: string; area?: BodyAreaValue | null }) {
  const area = category.area ?? "HANDS";
  // "Otra zona" categories (cabello, pestañas…) are each their own part; Manos and Pies are one part each,
  // however many categories the salon splits them into ("Manos", "Extras", "Uñas esculturales"…).
  return area === "OTHER" ? `other:${category.id}` : `area:${area}`;
}

/**
 * Services of different body areas (Manos and Pies) are done at the same time by different
 * specialists; services of the same area follow one another, even across categories.
 */
export function mainCategory(category: { id: string; sortOrder: number; area?: BodyAreaValue | null }) {
  return { groupKey: visitGroupKey(category), groupOrder: category.sortOrder };
}

/** A removal (retiro de gel, de acrílico…) goes first in its part: it has to happen before the new color. */
export function isRemovalService(name: string) {
  return /\b(retiro|retirar|remoci[oó]n|remover|quitar)\b/i.test(name);
}

export const BODY_AREA_LABELS: Record<BodyAreaValue, string> = { HANDS: "Manos", FEET: "Pies", OTHER: "Otra zona" };

/** The area a new category most likely means, from its name (the same rule as the 1.11 migration). */
export function guessBodyArea(name: string): BodyAreaValue {
  const text = name.toLowerCase();
  if (/(pie|pedi|feet|foot)/.test(text)) return "FEET";
  if (/(cabell|pelo|hair|pestañ|pestan|ceja|facial|maquill|depila|corte|barba)/.test(text)) return "OTHER";
  return "HANDS";
}
