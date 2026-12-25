import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { db } from "../db";

export type PlanPricedItem = {
  position: number;
  serviceId: string;
  priceCents: number;
};

export type AppliedPlan = {
  customerPlanId: string | null;
  totalDiscountCents: number;
  itemApplications: Map<number, { creditUsed: boolean; discountCents: number }>;
};

export async function applyCustomerPlan(
  tx: Prisma.TransactionClient,
  input: {
    customerPlanId?: string | null;
    /** Null only for a price preview of someone who is not a client yet. */
    customerId: string | null;
    authenticatedCustomerId?: string | null;
    items: PlanPricedItem[];
    now?: Date;
    /** False for a price preview: same checks and math, no locks, nothing consumed. */
    commit?: boolean;
  },
): Promise<AppliedPlan> {
  const commit = input.commit ?? true;
  if (!input.customerPlanId) {
    return { customerPlanId: null, totalDiscountCents: 0, itemApplications: new Map() };
  }
  if (!input.authenticatedCustomerId || !input.customerId || input.authenticatedCustomerId !== input.customerId) {
    throw new AppError("Inicia sesión en tu cuenta para usar un paquete o membresía.", 401, "CUSTOMER_SESSION_REQUIRED");
  }
  const now = input.now ?? new Date();
  const plan = await tx.customerPlan.findUnique({
    where: { id: input.customerPlanId },
    include: {
      offerPlan: { include: { services: true } },
      credits: true,
    },
  });
  if (!plan || plan.customerId !== input.customerId) {
    throw new AppError("El plan seleccionado no pertenece a tu cuenta.", 403, "CUSTOMER_PLAN_FORBIDDEN");
  }
  if (plan.status !== "ACTIVE" || plan.startsAt > now || (plan.expiresAt && plan.expiresAt <= now)) {
    throw new AppError("El paquete o membresía ya no está activo.", 409, "CUSTOMER_PLAN_INACTIVE");
  }
  // Lock each credit row so two concurrent bookings cannot consume the same use.
  if (commit) {
    await tx.$queryRaw`
      SELECT "serviceId" FROM "CustomerPlanCredit"
      WHERE "customerPlanId" = ${plan.id}
      ORDER BY "serviceId" FOR UPDATE
    `;
  }
  const freshCredits = await tx.customerPlanCredit.findMany({ where: { customerPlanId: plan.id } });
  const includedServices = new Set(plan.offerPlan.services.map((item) => item.serviceId));
  const remainingByService = new Map<string, number>(
    freshCredits.map((credit) => [credit.serviceId, credit.remainingUses] as const),
  );
  const applications = new Map<number, { creditUsed: boolean; discountCents: number }>();
  const consumed = new Map<string, number>();
  let totalDiscountCents = 0;

  for (const item of [...input.items].sort((left, right) => left.position - right.position)) {
    const remaining = remainingByService.get(item.serviceId) ?? 0;
    if (remaining > 0) {
      remainingByService.set(item.serviceId, remaining - 1);
      consumed.set(item.serviceId, (consumed.get(item.serviceId) ?? 0) + 1);
      applications.set(item.position, { creditUsed: true, discountCents: item.priceCents });
      totalDiscountCents += item.priceCents;
      continue;
    }
    const membershipEligible =
      plan.offerPlan.type === "MEMBERSHIP" &&
      plan.offerPlan.discountPercent > 0 &&
      (includedServices.size === 0 || includedServices.has(item.serviceId));
    const discountCents = membershipEligible
      ? Math.min(item.priceCents, Math.round(item.priceCents * plan.offerPlan.discountPercent / 100))
      : 0;
    applications.set(item.position, { creditUsed: false, discountCents });
    totalDiscountCents += discountCents;
  }

  if (totalDiscountCents <= 0) {
    throw new AppError("El plan seleccionado no tiene beneficios aplicables a estos servicios.", 409, "CUSTOMER_PLAN_NOT_APPLICABLE");
  }
  for (const [serviceId, quantity] of commit ? consumed : new Map<string, number>()) {
    const updated = await tx.customerPlanCredit.updateMany({
      where: { customerPlanId: plan.id, serviceId, remainingUses: { gte: quantity } },
      data: { remainingUses: { decrement: quantity } },
    });
    if (!updated.count) {
      throw new AppError("Uno de los créditos del paquete acaba de utilizarse.", 409, "CUSTOMER_PLAN_CREDIT_CONFLICT");
    }
  }
  return { customerPlanId: plan.id, totalDiscountCents, itemApplications: applications };
}

export async function restoreCustomerPlanCredits(
  tx: Prisma.TransactionClient,
  appointmentId: string,
) {
  const appointment = await tx.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      customerPlanId: true,
      items: { where: { planCreditUsed: true }, select: { id: true, serviceId: true } },
    },
  });
  if (!appointment?.customerPlanId || !appointment.items.length) return { restored: 0 };
  const counts = new Map<string, number>();
  for (const item of appointment.items) counts.set(item.serviceId, (counts.get(item.serviceId) ?? 0) + 1);
  for (const [serviceId, quantity] of counts) {
    await tx.customerPlanCredit.update({
      where: { customerPlanId_serviceId: { customerPlanId: appointment.customerPlanId, serviceId } },
      data: { remainingUses: { increment: quantity } },
    });
  }
  await tx.appointmentItem.updateMany({
    where: { appointmentId, planCreditUsed: true },
    data: { planCreditUsed: false },
  });
  return { restored: appointment.items.length };
}


export async function expireCustomerPlans(now = new Date()) {
  const result = await db.customerPlan.updateMany({
    where: { status: "ACTIVE", expiresAt: { lte: now } },
    data: { status: "EXPIRED", autoRenew: false },
  });
  return { expired: result.count };
}
