import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const fields = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(160).nullable().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("settings:write");
    const drinks = await db.drinkOption.findMany({
      orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { customers: true } } },
    });
    return jsonResponse({ drinks: drinks.map(({ _count, ...drink }) => ({ ...drink, customers: _count.customers })) });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("settings:write");
    const parsed = fields.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Escribe el nombre de la bebida.", 400, "INVALID_DRINK");
    const drink = await db.$transaction(async (tx) => {
      const created = await tx.drinkOption.create({ data: { ...parsed.data, description: parsed.data.description || null } });
      await writeAudit(tx, { staffUserId: user.id, action: "drink.create", entityType: "DrinkOption", entityId: created.id, details: { name: created.name } });
      return created;
    });
    return jsonResponse({ drink }, { status: 201 });
  });
}

const patchSchema = fields.partial().extend({ id: z.string().trim().min(1).max(100) });

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("settings:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos de bebida no válidos.", 400, "INVALID_DRINK");
    const { id, ...data } = parsed.data;
    const drink = await db.$transaction(async (tx) => {
      const updated = await tx.drinkOption.update({ where: { id }, data: { ...data, ...(data.description !== undefined ? { description: data.description || null } : {}) } });
      await writeAudit(tx, { staffUserId: user.id, action: "drink.update", entityType: "DrinkOption", entityId: id, details: { name: updated.name, active: updated.active } });
      return updated;
    });
    return jsonResponse({ drink });
  });
}
