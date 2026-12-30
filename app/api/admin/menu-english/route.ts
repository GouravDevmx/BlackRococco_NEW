import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

/**
 * 1.20 (GS, 28 Dec 18:21): the menu in English. Every category, subcategory, service, package
 * and extra with its Spanish name and description next to the English ones. Saving an empty
 * English name removes it (the English pages then show the Spanish name).
 */
type Kind = "category" | "subcategory" | "service" | "bundle" | "extra";
type Row = { entityId: string; kind: Kind; group: string; spanishName: string; spanishDescription: string | null; name: string; description: string };

async function rows(): Promise<Row[]> {
  const [categories, subcategories, services, bundles, extras, translations] = await Promise.all([
    db.serviceCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    db.serviceSubcategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    db.service.findMany({ where: { archivedAt: null }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, description: true, categoryId: true } }),
    db.serviceBundle.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, description: true } }),
    db.serviceExtra.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, description: true } }),
    db.menuTranslation.findMany(),
  ]);
  const english = new Map(translations.map((row) => [row.entityId, row]));
  const row = (kind: Kind, group: string, item: { id: string; name: string; description?: string | null }): Row => ({
    entityId: item.id,
    kind,
    group,
    spanishName: item.name,
    spanishDescription: item.description ?? null,
    name: english.get(item.id)?.name ?? "",
    description: english.get(item.id)?.description ?? "",
  });
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));
  return [
    ...categories.map((item) => row("category", "Categorías", item)),
    ...subcategories.map((item) => row("subcategory", "Subcategorías", item)),
    ...services.map((item) => row("service", categoryName.get(item.categoryId) ?? "Servicios", item)),
    ...bundles.map((item) => row("bundle", "Paquetes", item)),
    ...extras.map((item) => row("extra", "Extras", item)),
  ];
}

const schema = z.object({
  items: z.array(z.object({
    entityId: z.string().min(1).max(100),
    kind: z.enum(["category", "subcategory", "service", "bundle", "extra"]),
    name: z.string().trim().max(120),
    description: z.string().trim().max(1200).nullable().optional(),
  })).max(500),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("catalog:write");
    return jsonResponse({ items: await rows() });
  });
}

export async function PUT(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los textos en inglés.", 400, "INVALID_MENU_ENGLISH");
    // Only items that exist on the menu, with their real kind.
    const known = new Map((await rows()).map((row) => [row.entityId, row.kind]));
    const items = parsed.data.items.filter((item) => known.get(item.entityId) === item.kind);
    await db.$transaction(async (tx) => {
      for (const item of items) {
        if (!item.name) {
          await tx.menuTranslation.deleteMany({ where: { entityId: item.entityId } });
          continue;
        }
        const data = { kind: item.kind, name: item.name, description: item.description?.trim() || null };
        await tx.menuTranslation.upsert({ where: { entityId: item.entityId }, create: { entityId: item.entityId, ...data }, update: data });
      }
    });
    return jsonResponse({ items: await rows(), saved: items.length });
  });
}
