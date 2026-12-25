import type { Prisma } from "@prisma/client";

export async function writeAudit(
  tx: Prisma.TransactionClient,
  input: {
    staffUserId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Prisma.InputJsonValue;
  },
) {
  return tx.auditLog.create({
    data: {
      staffUserId: input.staffUserId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      details: input.details,
    },
  });
}
