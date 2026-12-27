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
  category: { select: { id: true, name: true, sortOrder: true } },
  subcategory: { select: { id: true, name: true } },
} as const;

/** Services of different categories can be done at the same time, by different specialists. */
export function mainCategory(category: { id: string; sortOrder: number }) {
  return { groupKey: category.id, groupOrder: category.sortOrder };
}
