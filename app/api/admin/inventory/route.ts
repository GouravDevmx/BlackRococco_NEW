import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";

const base = z.object({
  name: z.string().trim().min(2).max(120),
  sku: z.union([z.string().trim().max(80), z.literal(""), z.null()]).optional(),
  unit: z.string().trim().min(1).max(30),
  quantityMilliunits: z.number().int().min(-2_000_000_000).max(2_000_000_000),
  reorderLevelMilliunits: z.number().int().min(0).max(2_000_000_000),
  costCents: z.number().int().min(0).max(100_000_000),
  active: z.boolean(),
});
const patch = base.extend({ id: z.string().trim().min(1).max(100) });
const remove = z.object({ id: z.string().trim().min(1).max(100) });

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("inventory:write");
    const items = await db.inventoryItem.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      include: {
        serviceUsages: { include: { service: { select: { id: true, name: true } } } },
        movements: { orderBy: { createdAt: "desc" }, take: 20, include: { staffUser: { select: { name: true } } } },
      },
    });
    return jsonResponse({ items });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("inventory:write");
    const parsed = base.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del insumo.", 400, "INVALID_INVENTORY_ITEM", { fields: parsed.error.flatten().fieldErrors });
    const item = await withSerializableRetry(async (tx) => {
      const created = await tx.inventoryItem.create({ data: { ...parsed.data, sku: parsed.data.sku || null } });
      if (created.quantityMilliunits !== 0) {
        await tx.inventoryMovement.create({ data: { inventoryItemId: created.id, staffUserId: user.id, type: "ADJUSTMENT", quantityDeltaMilliunits: created.quantityMilliunits, balanceAfterMilliunits: created.quantityMilliunits, reason: "Saldo inicial." } });
      }
      await writeAudit(tx, { staffUserId: user.id, action: "inventory.create", entityType: "InventoryItem", entityId: created.id, details: { name: created.name, openingBalance: created.quantityMilliunits } });
      return created;
    });
    return jsonResponse({ item }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("inventory:write");
    const parsed = patch.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del insumo.", 400, "INVALID_INVENTORY_ITEM", { fields: parsed.error.flatten().fieldErrors });
    const { id, quantityMilliunits, ...data } = parsed.data;
    const item = await withSerializableRetry(async (tx) => {
      const current = await tx.inventoryItem.findUnique({ where: { id } });
      if (!current) throw new AppError("Insumo no encontrado.", 404, "INVENTORY_ITEM_NOT_FOUND");
      const updated = await tx.inventoryItem.update({ where: { id }, data: { ...data, sku: data.sku || null, quantityMilliunits } });
      const delta = quantityMilliunits - current.quantityMilliunits;
      if (delta !== 0) await tx.inventoryMovement.create({ data: { inventoryItemId: id, staffUserId: user.id, type: "ADJUSTMENT", quantityDeltaMilliunits: delta, balanceAfterMilliunits: quantityMilliunits, reason: "Ajuste desde ficha de inventario." } });
      await writeAudit(tx, { staffUserId: user.id, action: "inventory.update", entityType: "InventoryItem", entityId: id, details: { quantityDeltaMilliunits: delta, active: updated.active } });
      return updated;
    });
    return jsonResponse({ item });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("inventory:write");
    const parsed = remove.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Insumo inválido.", 400, "INVALID_INVENTORY_ID");
    const item = await withSerializableRetry(async (tx) => {
      const updated = await tx.inventoryItem.update({ where: { id: parsed.data.id }, data: { active: false } });
      await writeAudit(tx, { staffUserId: user.id, action: "inventory.archive", entityType: "InventoryItem", entityId: updated.id, details: { name: updated.name } });
      return updated;
    });
    return jsonResponse({ item });
  });
}
