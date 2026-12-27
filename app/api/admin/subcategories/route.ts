import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

/**
 * Subcategories (Gelish, Manicura rusa…): one list, not tied to any category.
 * A service picks a category and, if wanted, one subcategory.
 */
const name = z.string().trim().min(2).max(60);
const id = z.string().min(1).max(100);
const createSchema = z.object({ name });
const updateSchema = z.object({
  id,
  name: name.optional(),
  sortOrder: z.number().int().min(-10_000).max(10_000).optional(),
  active: z.boolean().optional(),
});
const deleteSchema = z.object({ id });

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const subcategories = await db.serviceSubcategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    return jsonResponse({ subcategories });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Escribe un nombre de 2 a 60 letras.", 400, "INVALID_SUBCATEGORY_INPUT");
    const last = await db.serviceSubcategory.aggregate({ _max: { sortOrder: true } });
    const subcategory = await db.serviceSubcategory.create({ data: { name: parsed.data.name, sortOrder: (last._max.sortOrder ?? 0) + 10 } });
    return jsonResponse({ subcategory }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos de subcategoría inválidos.", 400, "INVALID_SUBCATEGORY_INPUT");
    const { id: subcategoryId, ...data } = parsed.data;
    if (!(await db.serviceSubcategory.findUnique({ where: { id: subcategoryId }, select: { id: true } }))) {
      throw new AppError("Subcategoría no encontrada.", 404, "SUBCATEGORY_NOT_FOUND");
    }
    const subcategory = await db.serviceSubcategory.update({ where: { id: subcategoryId }, data });
    return jsonResponse({ subcategory });
  });
}

/** Deleting a subcategory keeps its services: they stay in their category, without subcategory. */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Subcategoría inválida.", 400, "INVALID_SUBCATEGORY_INPUT");
    const deleted = await db.serviceSubcategory.deleteMany({ where: { id: parsed.data.id } });
    if (!deleted.count) throw new AppError("Subcategoría no encontrada.", 404, "SUBCATEGORY_NOT_FOUND");
    return jsonResponse({ ok: true });
  });
}
