import type { Prisma, SalonSettings } from "@prisma/client";
import { AppError } from "../errors";

export async function consumeInventoryForAppointment(
  tx: Prisma.TransactionClient,
  appointmentId: string,
  staffUserId: string,
  settings: SalonSettings,
) {
  const items = await tx.appointmentItem.findMany({
    where: { appointmentId, inventoryConsumedAt: null },
    include: {
      service: {
        include: {
          inventoryUsages: { include: { inventoryItem: true } },
        },
      },
    },
    orderBy: { position: "asc" },
  });
  const inventoryIds = [...new Set(
    items.flatMap((item) => item.service.inventoryUsages.map((usage) => usage.inventoryItemId)),
  )].sort();
  for (const inventoryId of inventoryIds) {
    await tx.$queryRaw`SELECT "id" FROM "InventoryItem" WHERE "id" = ${inventoryId} FOR UPDATE`;
  }
  const consumedAt = new Date();
  let movementCount = 0;
  for (const item of items) {
    for (const usage of item.service.inventoryUsages) {
      const current = await tx.inventoryItem.findUnique({
        where: { id: usage.inventoryItemId },
      });
      if (!current || !current.active) continue;
      const nextBalance = current.quantityMilliunits - usage.quantityMilliunits;
      if (!settings.allowNegativeInventory && nextBalance < 0) {
        throw new AppError(
          `Inventario insuficiente de ${current.name}. Registra una entrada o ajusta el consumo del servicio.`,
          409,
          "INSUFFICIENT_INVENTORY",
          { inventoryItemId: current.id, requiredMilliunits: usage.quantityMilliunits },
        );
      }
      const dedupeKey = `appointment-consumption:${item.id}:${current.id}`;
      const exists = await tx.inventoryMovement.findUnique({ where: { dedupeKey } });
      if (exists) continue;
      await tx.inventoryItem.update({
        where: { id: current.id },
        data: { quantityMilliunits: nextBalance },
      });
      await tx.inventoryMovement.create({
        data: {
          inventoryItemId: current.id,
          appointmentId,
          appointmentItemId: item.id,
          staffUserId,
          type: "CONSUMPTION",
          quantityDeltaMilliunits: -usage.quantityMilliunits,
          balanceAfterMilliunits: nextBalance,
          dedupeKey,
          reason: `Consumo automático por ${item.bookedServiceName}.`,
        },
      });
      movementCount += 1;
    }
    await tx.appointmentItem.update({
      where: { id: item.id },
      data: { inventoryConsumedAt: consumedAt },
    });
  }
  return movementCount;
}
