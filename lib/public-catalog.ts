import { visitMinutes } from "./booking/pricing";
import { visitGroupKey } from "./catalog";
import { categoryServices, type CatalogBundle, type CatalogCategory, type CatalogPhoto, type CatalogService, type CatalogTechnician } from "./catalog-shape";
import { db } from "./db";
import { photoUrl } from "./photo-storage";

export { categoryServices };
export type { CatalogBundle, CatalogCategory, CatalogPhoto, CatalogTechnician };

/** The studio's work for the public "Galería", in the order chosen in the admin. */
export async function publicGallery(): Promise<CatalogPhoto[]> {
  const photos = await db.galleryPhoto.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  return photos.map((photo) => ({ url: photoUrl(photo.path), width: photo.width, height: photo.height }));
}

/**
 * What clients can book: active categories, subcategories and services that at
 * least one active specialist with working hours offers, and bundles made only of
 * such services. Empty branches are left out, so a client never picks something that has no times.
 * Inside each category, services are grouped by their subcategory (in the subcategories' order);
 * services with no subcategory come first. A hidden subcategory hides its services.
 */
export async function publicCatalog(): Promise<{ categories: CatalogCategory[]; technicians: CatalogTechnician[]; bundles: CatalogBundle[] }> {
  const [categories, subcategories, services, technicians, bundles] = await Promise.all([
    db.serviceCategory.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.serviceSubcategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.service.findMany({
      where: { active: true, archivedAt: null },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { photos: { orderBy: { sortOrder: "asc" } } },
    }),
    db.technician.findMany({
      where: { active: true, schedules: { some: {} } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, services: { select: { serviceId: true } } },
    }),
    db.serviceBundle.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { items: { orderBy: { position: "asc" }, select: { serviceId: true } } },
    }),
  ]);
  const bookableBy = new Map<string, string[]>();
  for (const technician of technicians) {
    for (const { serviceId } of technician.services) bookableBy.set(serviceId, [...(bookableBy.get(serviceId) ?? []), technician.id]);
  }
  const activeCategory = new Map(categories.map((category) => [category.id, category]));
  const subcategoryById = new Map(subcategories.map((sub) => [sub.id, sub]));
  // Services by category, then by subcategory ("" = none).
  const byCategory = new Map<string, Map<string, CatalogService[]>>();
  for (const service of services) {
    const technicianIds = bookableBy.get(service.id);
    const category = activeCategory.get(service.categoryId);
    if (!technicianIds?.length || !category) continue;
    const sub = service.subcategoryId ? subcategoryById.get(service.subcategoryId) : undefined;
    if (sub && !sub.active) continue;
    const groups = byCategory.get(category.id) ?? new Map<string, CatalogService[]>();
    const key = sub?.id ?? "";
    groups.set(key, [
      ...(groups.get(key) ?? []),
      {
        id: service.id,
        name: service.name,
        description: service.description,
        priceCents: service.priceCents,
        durationMinutes: service.durationMinutes,
        photos: service.photos.map((photo) => ({ url: photoUrl(photo.path), width: photo.width, height: photo.height })),
        technicianIds,
        groupKey: visitGroupKey(category),
      },
    ]);
    byCategory.set(category.id, groups);
  }
  const tree = categories
    .map((category) => {
      const groups = byCategory.get(category.id);
      return {
        id: category.id,
        name: category.name,
        services: groups?.get("") ?? [],
        subcategories: subcategories
          .filter((sub) => groups?.get(sub.id)?.length)
          .map((sub) => ({ id: sub.id, name: sub.name, services: groups!.get(sub.id)! })),
      };
    })
    .filter((category) => category.services.length || category.subcategories.length);
  const offered = new Map(tree.flatMap((category) => categoryServices(category).map((service) => [service.id, service] as const)));
  const bookableBundles = bundles
    .filter((bundle) => bundle.items.length && bundle.items.every((item) => offered.has(item.serviceId)))
    .map((bundle) => {
      const parts = bundle.items.map((item) => offered.get(item.serviceId)!);
      return {
        id: bundle.id,
        name: bundle.name,
        description: bundle.description,
        priceCents: bundle.priceCents,
        regularPriceCents: parts.reduce((total, part) => total + part.priceCents, 0),
        durationMinutes: visitMinutes(parts),
        serviceIds: parts.map((part) => part.id),
        photos: parts.flatMap((part) => part.photos.slice(0, 1)),
      };
    });
  return {
    categories: tree,
    bundles: bookableBundles,
    technicians: technicians.map((technician) => ({
      id: technician.id,
      name: technician.name,
      serviceIds: technician.services.map((item) => item.serviceId).filter((id) => offered.has(id)),
    })),
  };
}

/** The drawing that goes with a category: a hand, a foot, or a sparkle for any other area. */
export function areaIcon(category: CatalogCategory): "hand" | "foot" | "sparkle" {
  const area = categoryServices(category)[0]?.groupKey;
  return area === "area:HANDS" ? "hand" : area === "area:FEET" ? "foot" : "sparkle";
}
