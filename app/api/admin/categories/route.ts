import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const name = z.string().trim().min(2).max(60);
const createSchema = z.object({ name, parentId: z.string().min(1).max(100).nullable().default(null) });
const updateSchema = z.object({
  id: z.string().min(1).max(100),
  name: name.optional(),
  sortOrder: z.number().int().min(-10_000).max(10_000).optional(),
  active: z.boolean().optional(),
});
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

/** A subcategory's parent must be a top-level category: the tree has exactly two levels. */
async function assertTopLevel(parentId: string) {
  const parent = await db.serviceCategory.findUnique({ where: { id: parentId }, select: { parentId: true } });
  if (!parent || parent.parentId) {
    throw new AppError("Las subcategorías van dentro de una categoría principal.", 400, "INVALID_PARENT_CATEGORY");
  }
}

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
    if (parsed.data.parentId) await assertTopLevel(parsed.data.parentId);
    const last = await db.serviceCategory.aggregate({ where: { parentId: parsed.data.parentId }, _max: { sortOrder: true } });
    const category = await db.serviceCategory.create({
      data: { name: parsed.data.name, parentId: parsed.data.parentId, sortOrder: (last._max.sortOrder ?? 0) + 10 },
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
    const { id, ...data } = parsed.data;
    if (!(await db.serviceCategory.findUnique({ where: { id }, select: { id: true } }))) {
      throw new AppError("Categoría no encontrada.", 404, "CATEGORY_NOT_FOUND");
    }
    const category = await db.serviceCategory.update({ where: { id }, data });
    return jsonResponse({ category });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Categoría inválida.", 400, "INVALID_CATEGORY_INPUT");
    const category = await db.serviceCategory.findUnique({
      where: { id: parsed.data.id },
      select: { _count: { select: { children: true, services: true } } },
    });
    if (!category) throw new AppError("Categoría no encontrada.", 404, "CATEGORY_NOT_FOUND");
    if (category._count.children || category._count.services) {
      throw new AppError("Primero mueve o borra lo que hay dentro de esta categoría.", 409, "CATEGORY_NOT_EMPTY");
    }
    await db.serviceCategory.delete({ where: { id: parsed.data.id } });
    return jsonResponse({ ok: true });
  });
}
