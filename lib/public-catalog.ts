import { visitMinutes } from "./booking/pricing";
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
 */
export async function publicCatalog(): Promise<{ categories: CatalogCategory[]; technicians: CatalogTechnician[]; bundles: CatalogBundle[] }> {
  const [categories, services, technicians, bundles] = await Promise.all([
    db.serviceCategory.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.service.findMany({
      where: { active: true },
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
  const byCategory = new Map<string, CatalogService[]>();
  for (const service of services) {
    const technicianIds = bookableBy.get(service.id);
    const category = activeCategory.get(service.categoryId);
    if (!technicianIds?.length || !category) continue;
    const root = category.parentId ? activeCategory.get(category.parentId) : category;
    if (!root) continue;
    byCategory.set(service.categoryId, [
      ...(byCategory.get(service.categoryId) ?? []),
      {
        id: service.id,
        name: service.name,
        description: service.description,
        priceCents: service.priceCents,
        durationMinutes: service.durationMinutes,
        photos: service.photos.map((photo) => ({ url: photoUrl(photo.path), width: photo.width, height: photo.height })),
        technicianIds,
        groupKey: root.id,
      },
    ]);
  }
  const tree = categories
    .filter((category) => !category.parentId)
    .map((category) => ({
      id: category.id,
      name: category.name,
      services: byCategory.get(category.id) ?? [],
      subcategories: categories
        .filter((sub) => sub.parentId === category.id)
        .map((sub) => ({ id: sub.id, name: sub.name, services: byCategory.get(sub.id) ?? [] }))
        .filter((sub) => sub.services.length),
    }))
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
