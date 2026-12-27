import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { guessBodyArea } from "@/lib/catalog";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

/**
 * Main categories (Manos, Pies). Subcategories are their own list (/api/admin/subcategories);
 * a service picks one of each. Each category says its body area (HANDS, FEET, OTHER), which
 * decides what a visit can do at the same time; a new one guesses it from its name.
 */
const name = z.string().trim().min(2).max(60);
const id = z.string().min(1).max(100);
/** Where on the body: Manos and Pies run at the same time; the same area goes one after another. */
const area = z.enum(["HANDS", "FEET", "OTHER"]);
const createSchema = z.object({ name, area: area.optional() });
const updateSchema = z.object({
  id,
  name: name.optional(),
  sortOrder: z.number().int().min(-10_000).max(10_000).optional(),
  active: z.boolean().optional(),
  area: area.optional(),
});
/** `moveTo`: the category that receives this one's services before it is deleted. */
const deleteSchema = z.object({ id, moveTo: id.nullable().optional() });

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const categories = await db.serviceCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    return jsonResponse({ categories });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Escribe un nombre de 2 a 60 letras.", 400, "INVALID_CATEGORY_INPUT");
    const last = await db.serviceCategory.aggregate({ _max: { sortOrder: true } });
    const category = await db.serviceCategory.create({
      data: { name: parsed.data.name, area: parsed.data.area ?? guessBodyArea(parsed.data.name), sortOrder: (last._max.sortOrder ?? 0) + 10 },
    });
    return jsonResponse({ category }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos de categoría inválidos.", 400, "INVALID_CATEGORY_INPUT");
    const { id: categoryId, ...data } = parsed.data;
    if (!(await db.serviceCategory.findUnique({ where: { id: categoryId }, select: { id: true } }))) {
      throw new AppError("Categoría no encontrada.", 404, "CATEGORY_NOT_FOUND");
    }
    const category = await db.serviceCategory.update({ where: { id: categoryId }, data });
    return jsonResponse({ category });
  });
}

/**
 * Deletes a category. If it still has services, they move to `moveTo` first (in the same step);
 * without `moveTo` the answer says how many there are. Deleted services kept for history
 * (archived) move along without being counted.
 */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Categoría inválida.", 400, "INVALID_CATEGORY_INPUT");
    const { id: categoryId, moveTo } = parsed.data;
    await db.$transaction(async (tx) => {
      const category = await tx.serviceCategory.findUnique({ where: { id: categoryId }, select: { id: true } });
      if (!category) throw new AppError("Categoría no encontrada.", 404, "CATEGORY_NOT_FOUND");
      const live = await tx.service.count({ where: { categoryId, archivedAt: null } });
      const archived = await tx.service.count({ where: { categoryId, archivedAt: { not: null } } });
      let target = moveTo ?? null;
      if (target === categoryId) throw new AppError("Elige otra categoría para sus servicios.", 400, "INVALID_CATEGORY_INPUT");
      if (live && !target) {
        throw new AppError(live === 1 ? "Esta categoría tiene 1 servicio: elige a qué categoría moverlo." : `Esta categoría tiene ${live} servicios: elige a qué categoría moverlos.`, 409, "CATEGORY_NOT_EMPTY");
      }
      if (archived && !target) {
        // Only history is left: it goes to any other category, invisible either way.
        target = (await tx.serviceCategory.findFirst({ where: { id: { not: categoryId } }, orderBy: { sortOrder: "asc" }, select: { id: true } }))?.id ?? null;
        if (!target) throw new AppError("Crea otra categoría antes de borrar la última.", 409, "CATEGORY_NOT_EMPTY");
      }
      if (target) {
        if (!(await tx.serviceCategory.findUnique({ where: { id: target }, select: { id: true } }))) {
          throw new AppError("La categoría de destino ya no existe.", 400, "INVALID_CATEGORY_INPUT");
        }
        await tx.service.updateMany({ where: { categoryId }, data: { categoryId: target } });
      }
      await tx.serviceCategory.delete({ where: { id: categoryId } });
    });
    return jsonResponse({ ok: true });
  });
}
