import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";

const schema = z.object({
  serviceId: z.string().trim().min(1).max(100),
  usages: z.array(z.object({ inventoryItemId: z.string().trim().min(1).max(100), quantityMilliunits: z.number().int().min(1).max(2_000_000_000) })).max(200),
});

export async function PUT(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("inventory:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa la receta de consumo.", 400, "INVALID_SERVICE_INVENTORY_USAGE");
    if (new Set(parsed.data.usages.map((item) => item.inventoryItemId)).size !== parsed.data.usages.length) throw new AppError("No repitas insumos en una receta.", 400, "DUPLICATE_INVENTORY_USAGE");
    await withSerializableRetry(async (tx) => {
      const [service, itemCount] = await Promise.all([
        tx.service.findUnique({ where: { id: parsed.data.serviceId } }),
        tx.inventoryItem.count({ where: { id: { in: parsed.data.usages.map((item) => item.inventoryItemId) } } }),
      ]);
      if (!service) throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
      if (itemCount !== parsed.data.usages.length) throw new AppError("Uno de los insumos no existe.", 400, "INVENTORY_ITEM_NOT_FOUND");
      await tx.serviceInventoryUsage.deleteMany({ where: { serviceId: service.id } });
      if (parsed.data.usages.length) await tx.serviceInventoryUsage.createMany({ data: parsed.data.usages.map((item) => ({ serviceId: service.id, ...item })) });
      await writeAudit(tx, { staffUserId: user.id, action: "inventory.recipe", entityType: "Service", entityId: service.id, details: { usages: parsed.data.usages } });
    });
    return jsonResponse({ ok: true });
  });
}
