/** Category names as clients and staff read them: "Manos · Gelish". */
export function categoryLabel(category: { name: string; parent?: { name: string } | null }) {
  return category.parent ? `${category.parent.name} · ${category.name}` : category.name;
}

/** Prisma include that loads a service's category with its parent, for categoryLabel and mainCategory. */
export const categoryWithParent = {
  select: { id: true, name: true, sortOrder: true, parent: { select: { id: true, name: true, sortOrder: true } } },
} as const;

/**
 * The main category a service belongs to (its category, or that category's parent).
 * Services of different main categories can be done at the same time.
 */
export function mainCategory(category: { id: string; sortOrder: number; parent?: { id: string; sortOrder: number } | null }) {
  const root = category.parent ?? category;
  return { groupKey: root.id, groupOrder: root.sortOrder };
}
