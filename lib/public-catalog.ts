import { db } from "./db";
import { photoUrl } from "./photo-storage";

export type CatalogPhoto = { url: string; width: number; height: number };
export type CatalogService = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  photos: CatalogPhoto[];
  technicianIds: string[];
};
type CatalogSubcategory = { id: string; name: string; services: CatalogService[] };
export type CatalogCategory = { id: string; name: string; subcategories: CatalogSubcategory[] };
export type CatalogTechnician = { id: string; name: string; serviceIds: string[] };

/** The studio's work for the public "Galería", in the order chosen in the admin. */
export async function publicGallery(): Promise<CatalogPhoto[]> {
  const photos = await db.galleryPhoto.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  return photos.map((photo) => ({ url: photoUrl(photo.path), width: photo.width, height: photo.height }));
}

/**
 * What clients can book: active categories, subcategories and services that at
 * least one active specialist with working hours offers. Empty branches are left out,
 * so a client never picks a service that has no times.
 */
export async function publicCatalog(): Promise<{ categories: CatalogCategory[]; technicians: CatalogTechnician[] }> {
  const [categories, services, technicians] = await Promise.all([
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
  ]);
  const bookableBy = new Map<string, string[]>();
  for (const technician of technicians) {
    for (const { serviceId } of technician.services) bookableBy.set(serviceId, [...(bookableBy.get(serviceId) ?? []), technician.id]);
  }
  const byCategory = new Map<string, CatalogService[]>();
  for (const service of services) {
    const technicianIds = bookableBy.get(service.id);
    if (!technicianIds?.length) continue;
    byCategory.set(service.categoryId, [
      ...(byCategory.get(service.categoryId) ?? []),
      {
        id: service.id,
        name: service.name,
        description: service.description,
        priceCents: service.priceCents,
        durationMinutes: service.durationMinutes,
        depositCents: service.depositCents,
        photos: service.photos.map((photo) => ({ url: photoUrl(photo.path), width: photo.width, height: photo.height })),
        technicianIds,
      },
    ]);
  }
  const tree = categories
    .filter((category) => !category.parentId)
    .map((category) => ({
      id: category.id,
      name: category.name,
      subcategories: categories
        .filter((sub) => sub.parentId === category.id)
        .map((sub) => ({ id: sub.id, name: sub.name, services: byCategory.get(sub.id) ?? [] }))
        .filter((sub) => sub.services.length),
    }))
    .filter((category) => category.subcategories.length);
  const offered = new Set(tree.flatMap((category) => category.subcategories.flatMap((sub) => sub.services.map((service) => service.id))));
  return {
    categories: tree,
    technicians: technicians.map((technician) => ({
      id: technician.id,
      name: technician.name,
      serviceIds: technician.services.map((item) => item.serviceId).filter((id) => offered.has(id)),
    })),
  };
}
