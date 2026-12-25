import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";

const serviceSchema = z.object({ serviceId: z.string().trim().min(1).max(100), quantity: z.number().int().min(0).max(1000) });
const baseObject = z.object({
  type: z.enum(["PACKAGE", "MEMBERSHIP"]),
  name: z.string().trim().min(2).max(120),
  description: z.union([z.string().trim().max(1000), z.literal(""), z.null()]).optional(),
  priceCents: z.number().int().min(0).max(100_000_000),
  validDays: z.number().int().min(1).max(3650),
  billingIntervalMonths: z.number().int().min(1).max(36).optional().nullable(),
  discountPercent: z.number().int().min(0).max(100),
  loyaltyBonusPoints: z.number().int().min(0).max(1_000_000),
  active: z.boolean(),
  services: z.array(serviceSchema).max(100),
});
function validateOffer(value: z.infer<typeof baseObject>, context: z.RefinementCtx) {
  if (value.type === "PACKAGE" && !value.services.some((item) => item.quantity > 0)) {
    context.addIssue({
      code: "custom",
      path: ["services"],
      message: "Un paquete debe incluir al menos un crédito de servicio.",
    });
  }
  if (value.type === "MEMBERSHIP" && value.discountPercent <= 0) {
    context.addIssue({
      code: "custom",
      path: ["discountPercent"],
      message: "Una membresía debe aplicar un descuento mayor que cero.",
    });
  }
}
const base = baseObject.superRefine(validateOffer);
const patch = baseObject
  .extend({ id: z.string().trim().min(1).max(100) })
  .superRefine(validateOffer);
const remove = z.object({ id: z.string().trim().min(1).max(100) });

async function validateServices(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new AppError("No repitas servicios en el plan.", 400, "DUPLICATE_PLAN_SERVICE");
  if (!ids.length) return;
  const count = await db.service.count({ where: { id: { in: ids } } });
  if (count !== ids.length) throw new AppError("Uno de los servicios no existe.", 400, "INVALID_SERVICE");
}

function normalizedMaterialShape(input: {
  type: "PACKAGE" | "MEMBERSHIP";
  priceCents: number;
  validDays: number;
  billingIntervalMonths: number | null | undefined;
  discountPercent: number;
  loyaltyBonusPoints: number;
  services: { serviceId: string; quantity: number }[];
}) {
  return JSON.stringify({
    type: input.type,
    priceCents: input.priceCents,
    validDays: input.validDays,
    billingIntervalMonths: input.type === "MEMBERSHIP" ? input.billingIntervalMonths || 1 : null,
    discountPercent: input.type === "MEMBERSHIP" ? input.discountPercent : 0,
    loyaltyBonusPoints: input.loyaltyBonusPoints,
    services: input.services
      .filter((item) => input.type === "MEMBERSHIP" || item.quantity > 0)
      .map((item) => ({
        serviceId: item.serviceId,
        quantity: input.type === "MEMBERSHIP" ? 0 : item.quantity,
      }))
      .sort((left, right) => left.serviceId.localeCompare(right.serviceId)),
  });
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("offers:write");
    const offers = await db.offerPlan.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }], include: { services: { include: { service: true } }, _count: { select: { customerPlans: true } } } });
    return jsonResponse({ offers });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = base.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del plan.", 400, "INVALID_OFFER_INPUT", { fields: parsed.error.flatten().fieldErrors });
    await validateServices(parsed.data.services.map((item) => item.serviceId));
    const { services, ...data } = parsed.data;
    const offer = await withSerializableRetry(async (tx) => {
      const created = await tx.offerPlan.create({ data: { ...data, description: data.description || null, discountPercent: data.type === "MEMBERSHIP" ? data.discountPercent : 0, billingIntervalMonths: data.type === "MEMBERSHIP" ? data.billingIntervalMonths || 1 : null, services: { create: services.filter((item) => item.quantity > 0 || data.type === "MEMBERSHIP").map((item) => ({ serviceId: item.serviceId, quantity: data.type === "MEMBERSHIP" ? 0 : item.quantity })) } }, include: { services: { include: { service: true } } } });
      await writeAudit(tx, { staffUserId: user.id, action: "offer.create", entityType: "OfferPlan", entityId: created.id, details: { type: created.type, name: created.name, priceCents: created.priceCents } });
      return created;
    });
    return jsonResponse({ offer }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = patch.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del plan.", 400, "INVALID_OFFER_INPUT", { fields: parsed.error.flatten().fieldErrors });
    await validateServices(parsed.data.services.map((item) => item.serviceId));
    const { id, services, ...data } = parsed.data;
    const offer = await withSerializableRetry(async (tx) => {
      const current = await tx.offerPlan.findUnique({
        where: { id },
        include: { services: true, _count: { select: { customerPlans: true } } },
      });
      if (!current) throw new AppError("Plan no encontrado.", 404, "OFFER_NOT_FOUND");
      if (
        current._count.customerPlans > 0 &&
        normalizedMaterialShape({
          type: current.type,
          priceCents: current.priceCents,
          validDays: current.validDays,
          billingIntervalMonths: current.billingIntervalMonths,
          discountPercent: current.discountPercent,
          loyaltyBonusPoints: current.loyaltyBonusPoints,
          services: current.services,
        }) !== normalizedMaterialShape({
          ...data,
          billingIntervalMonths: data.billingIntervalMonths,
          services,
        })
      ) {
        throw new AppError(
          "Este plan ya fue asignado. Archívalo y crea una nueva versión para cambiar sus beneficios.",
          409,
          "OFFER_IN_USE",
        );
      }
      await tx.offerPlanService.deleteMany({ where: { offerPlanId: id } });
      const updated = await tx.offerPlan.update({ where: { id }, data: { ...data, description: data.description || null, discountPercent: data.type === "MEMBERSHIP" ? data.discountPercent : 0, billingIntervalMonths: data.type === "MEMBERSHIP" ? data.billingIntervalMonths || 1 : null, services: { create: services.filter((item) => item.quantity > 0 || data.type === "MEMBERSHIP").map((item) => ({ serviceId: item.serviceId, quantity: data.type === "MEMBERSHIP" ? 0 : item.quantity })) } }, include: { services: { include: { service: true } } } });
      await writeAudit(tx, { staffUserId: user.id, action: "offer.update", entityType: "OfferPlan", entityId: id, details: { name: updated.name, active: updated.active } });
      return updated;
    });
    return jsonResponse({ offer });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = remove.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Plan inválido.", 400, "INVALID_OFFER_ID");
    const offer = await withSerializableRetry(async (tx) => {
      const usage = await tx.customerPlan.count({ where: { offerPlanId: parsed.data.id } });
      const updated = usage
        ? await tx.offerPlan.update({ where: { id: parsed.data.id }, data: { active: false } })
        : await tx.offerPlan.delete({ where: { id: parsed.data.id } });
      await writeAudit(tx, { staffUserId: user.id, action: usage ? "offer.archive" : "offer.delete", entityType: "OfferPlan", entityId: parsed.data.id, details: { customerPlanCount: usage } });
      return updated;
    });
    return jsonResponse({ offer });
  });
}
