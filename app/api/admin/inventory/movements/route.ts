import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";
import { withSerializableRetry } from "@/lib/transaction";

const schema = z.object({
  inventoryItemId: z.string().trim().min(1).max(100),
  type: z.enum(["PURCHASE", "ADJUSTMENT", "WASTE", "RETURN"]),
  quantityMilliunits: z.number().int().min(1).max(2_000_000_000),
  direction: z.enum(["IN", "OUT"]),
  reason: z.string().trim().min(3).max(300),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("inventory:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa el movimiento de inventario.", 400, "INVALID_INVENTORY_MOVEMENT");
    const settings = await getSalonSettings();
    const movement = await withSerializableRetry(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "InventoryItem" WHERE "id" = ${parsed.data.inventoryItemId} FOR UPDATE`;
      const item = await tx.inventoryItem.findUnique({ where: { id: parsed.data.inventoryItemId } });
      if (!item) throw new AppError("Insumo no encontrado.", 404, "INVENTORY_ITEM_NOT_FOUND");
      const delta = parsed.data.direction === "IN" ? parsed.data.quantityMilliunits : -parsed.data.quantityMilliunits;
      const balance = item.quantityMilliunits + delta;
      if (!settings.allowNegativeInventory && balance < 0) throw new AppError("El movimiento dejaría un saldo negativo.", 409, "NEGATIVE_INVENTORY_NOT_ALLOWED");
      await tx.inventoryItem.update({ where: { id: item.id }, data: { quantityMilliunits: balance } });
      const created = await tx.inventoryMovement.create({ data: { inventoryItemId: item.id, staffUserId: user.id, type: parsed.data.type, quantityDeltaMilliunits: delta, balanceAfterMilliunits: balance, reason: parsed.data.reason } });
      await writeAudit(tx, { staffUserId: user.id, action: "inventory.movement", entityType: "InventoryItem", entityId: item.id, details: { type: created.type, delta, balance, reason: created.reason } });
      return created;
    });
    return jsonResponse({ movement }, { status: 201 });
  });
}
