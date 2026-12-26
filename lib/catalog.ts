/** Category names as clients and staff read them: "Manos · Gelish". */
export function categoryLabel(category: { name: string; parent?: { name: string } | null }) {
  return category.parent ? `${category.parent.name} · ${category.name}` : category.name;
}

/** Prisma include that loads a service's subcategory with its parent, for categoryLabel. */
export const categoryWithParent = { select: { name: true, parent: { select: { name: true } } } } as const;
