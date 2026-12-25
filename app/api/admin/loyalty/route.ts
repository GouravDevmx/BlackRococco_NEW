import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";

const schema = z.object({ customerId: z.string().trim().min(1).max(100), points: z.number().int().min(-1_000_000).max(1_000_000).refine((value) => value !== 0), note: z.string().trim().min(3).max(300) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("loyalty:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa el ajuste de puntos.", 400, "INVALID_LOYALTY_ADJUSTMENT");
    const result = await withSerializableRetry(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: parsed.data.customerId } });
      if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
      const account = await tx.loyaltyAccount.upsert({ where: { customerId: customer.id }, create: { customerId: customer.id }, update: {} });
      if (account.points + parsed.data.points < 0) throw new AppError("El ajuste dejaría un saldo negativo.", 409, "NEGATIVE_LOYALTY_BALANCE");
      const balanceAfter = account.points + parsed.data.points;
      await tx.loyaltyAccount.update({ where: { customerId: customer.id }, data: { points: balanceAfter, ...(parsed.data.points > 0 ? { lifetimeEarned: { increment: parsed.data.points } } : { lifetimeRedeemed: { increment: Math.abs(parsed.data.points) } }) } });
      const transaction = await tx.loyaltyTransaction.create({ data: { customerId: customer.id, type: "ADJUST", points: parsed.data.points, balanceAfter, note: parsed.data.note } });
      await writeAudit(tx, { staffUserId: user.id, action: "loyalty.adjust", entityType: "Customer", entityId: customer.id, details: { points: parsed.data.points, balanceAfter, note: parsed.data.note } });
      return { transaction, balanceAfter };
    });
    return jsonResponse(result, { status: 201 });
  });
}
