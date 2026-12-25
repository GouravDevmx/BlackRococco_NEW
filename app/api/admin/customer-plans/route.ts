import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";

const createSchema = z.object({
  customerId: z.string().trim().min(1).max(100),
  offerPlanId: z.string().trim().min(1).max(100),
  startsAt: z.string().datetime().optional(),
  autoRenew: z.boolean().default(false),
});
const patchSchema = z.object({
  id: z.string().trim().min(1).max(100),
  status: z.enum(["ACTIVE", "PAUSED", "EXPIRED", "CANCELLED"]),
  autoRenew: z.boolean().optional(),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("offers:write");
    const customerId = new URL(request.url).searchParams.get("customerId") || undefined;
    const plans = await db.customerPlan.findMany({ where: customerId ? { customerId } : {}, orderBy: { createdAt: "desc" }, take: 200, include: { customer: true, offerPlan: true, credits: { include: { service: true } } } });
    return jsonResponse({ plans });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa la asignación del plan.", 400, "INVALID_CUSTOMER_PLAN_INPUT");
    const startsAt = parsed.data.startsAt ? new Date(parsed.data.startsAt) : new Date();
    const customerPlan = await withSerializableRetry(async (tx) => {
      const [customer, offer] = await Promise.all([
        tx.customer.findUnique({ where: { id: parsed.data.customerId } }),
        tx.offerPlan.findUnique({ where: { id: parsed.data.offerPlanId }, include: { services: true } }),
      ]);
      if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
      if (!offer?.active) throw new AppError("Plan no encontrado o inactivo.", 404, "OFFER_NOT_FOUND");
      const expiresAt = new Date(startsAt.getTime() + offer.validDays * 86_400_000);
      const created = await tx.customerPlan.create({
        data: {
          customerId: customer.id,
          offerPlanId: offer.id,
          startsAt,
          expiresAt,
          autoRenew: parsed.data.autoRenew,
          credits: {
            create: offer.services.filter((item) => item.quantity > 0).map((item) => ({ serviceId: item.serviceId, totalUses: item.quantity, remainingUses: item.quantity })),
          },
        },
        include: { customer: true, offerPlan: true, credits: { include: { service: true } } },
      });
      if (offer.loyaltyBonusPoints > 0) {
        const account = await tx.loyaltyAccount.upsert({ where: { customerId: customer.id }, create: { customerId: customer.id }, update: {} });
        const balanceAfter = account.points + offer.loyaltyBonusPoints;
        await tx.loyaltyAccount.update({ where: { customerId: customer.id }, data: { points: balanceAfter, lifetimeEarned: { increment: offer.loyaltyBonusPoints } } });
        await tx.loyaltyTransaction.create({ data: { customerId: customer.id, type: "ADJUST", points: offer.loyaltyBonusPoints, balanceAfter, dedupeKey: `customer-plan-bonus:${created.id}`, note: `Bono por ${offer.name}.` } });
      }
      await writeAudit(tx, { staffUserId: user.id, action: "customer_plan.assign", entityType: "CustomerPlan", entityId: created.id, details: { customerId: customer.id, offerPlanId: offer.id, priceCents: offer.priceCents } });
      return created;
    });
    return jsonResponse({ customerPlan }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Estado del plan inválido.", 400, "INVALID_CUSTOMER_PLAN_STATUS");
    const customerPlan = await withSerializableRetry(async (tx) => {
      const current = await tx.customerPlan.findUnique({ where: { id: parsed.data.id } });
      if (!current) throw new AppError("Plan asignado no encontrado.", 404, "CUSTOMER_PLAN_NOT_FOUND");
      if (["EXPIRED", "CANCELLED"].includes(current.status) && parsed.data.status !== current.status) {
        throw new AppError(
          "Los planes vencidos o cancelados no se pueden reactivar; asigna uno nuevo.",
          409,
          "CUSTOMER_PLAN_TERMINAL",
        );
      }
      if (
        parsed.data.status === "ACTIVE" &&
        current.expiresAt &&
        current.expiresAt <= new Date()
      ) {
        throw new AppError("El plan ya venció y no se puede reactivar.", 409, "CUSTOMER_PLAN_EXPIRED");
      }
      const terminal = ["EXPIRED", "CANCELLED"].includes(parsed.data.status);
      const updated = await tx.customerPlan.update({
        where: { id: parsed.data.id },
        data: {
          status: parsed.data.status,
          ...(terminal
            ? { autoRenew: false }
            : parsed.data.autoRenew == null
              ? {}
              : { autoRenew: parsed.data.autoRenew }),
        },
      });
      await writeAudit(tx, { staffUserId: user.id, action: "customer_plan.update", entityType: "CustomerPlan", entityId: updated.id, details: { status: updated.status, autoRenew: updated.autoRenew } });
      return updated;
    });
    return jsonResponse({ customerPlan });
  });
}
