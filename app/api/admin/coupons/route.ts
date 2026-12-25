import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { isValidCouponCode, normalizeCouponCode } from "@/lib/coupons/math";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const optionalDate = z.union([z.string().datetime({ offset: true }), z.literal(""), z.null()]).optional();

const fields = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(200).nullable().optional(),
  code: z.union([z.string().trim().max(32), z.literal(""), z.null()]).optional(),
  kind: z.enum(["PERCENT", "FIXED"]),
  value: z.number().int().min(1).max(10_000_000),
  minSubtotalCents: z.number().int().min(0).max(10_000_000).optional(),
  maxDiscountCents: z.number().int().min(1).max(10_000_000).nullable().optional(),
  validDays: z.number().int().min(1).max(730).nullable().optional(),
  startsAt: optionalDate,
  endsAt: optionalDate,
  maxRedemptions: z.number().int().min(1).max(100_000).nullable().optional(),
  trigger: z.enum(["WELCOME", "BIRTHDAY"]).nullable().optional(),
  active: z.boolean().optional(),
});

type Input = z.infer<typeof fields>;

function toData(input: Partial<Input>) {
  const code = input.code ? normalizeCouponCode(input.code) : input.code === undefined ? undefined : null;
  if (code && !isValidCouponCode(code)) {
    throw new AppError("El código usa de 3 a 32 letras, números, guion o guion bajo.", 400, "INVALID_COUPON_CODE");
  }
  if (input.kind === "PERCENT" && input.value !== undefined && input.value > 100) {
    throw new AppError("Un porcentaje no puede superar 100%.", 400, "INVALID_COUPON_VALUE");
  }
  const startsAt = input.startsAt === undefined ? undefined : input.startsAt ? new Date(input.startsAt) : null;
  const endsAt = input.endsAt === undefined ? undefined : input.endsAt ? new Date(input.endsAt) : null;
  if (startsAt && endsAt && startsAt >= endsAt) throw new AppError("La fecha final debe ser posterior al inicio.", 400, "INVALID_COUPON_WINDOW");
  return {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description || null } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.value !== undefined ? { value: input.value } : {}),
    ...(input.minSubtotalCents !== undefined ? { minSubtotalCents: input.minSubtotalCents } : {}),
    ...(input.maxDiscountCents !== undefined ? { maxDiscountCents: input.maxDiscountCents } : {}),
    ...(input.validDays !== undefined ? { validDays: input.validDays } : {}),
    ...(startsAt !== undefined ? { startsAt } : {}),
    ...(endsAt !== undefined ? { endsAt } : {}),
    ...(input.maxRedemptions !== undefined ? { maxRedemptions: input.maxRedemptions } : {}),
    ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
  };
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("offers:write");
    const [coupons, used, issued] = await Promise.all([
      db.coupon.findMany({ orderBy: [{ active: "desc" }, { createdAt: "desc" }] }),
      db.customerCoupon.groupBy({ by: ["couponId"], where: { usedAt: { not: null } }, _count: { _all: true } }),
      db.customerCoupon.groupBy({ by: ["couponId"], _count: { _all: true } }),
    ]);
    const usedBy = new Map(used.map((row) => [row.couponId, row._count._all]));
    const issuedBy = new Map(issued.map((row) => [row.couponId, row._count._all]));
    return jsonResponse({
      coupons: coupons.map((coupon) => ({
        ...coupon,
        startsAt: coupon.startsAt?.toISOString() ?? null,
        endsAt: coupon.endsAt?.toISOString() ?? null,
        createdAt: coupon.createdAt.toISOString(),
        updatedAt: coupon.updatedAt.toISOString(),
        issued: issuedBy.get(coupon.id) ?? 0,
        used: usedBy.get(coupon.id) ?? 0,
      })),
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = fields.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del cupón.", 400, "INVALID_COUPON", { fields: parsed.error.flatten().fieldErrors });
    const data = toData(parsed.data);
    const coupon = await db.$transaction(async (tx) => {
      const created = await tx.coupon.create({ data: { ...data, name: parsed.data.name, kind: parsed.data.kind, value: parsed.data.value } });
      await writeAudit(tx, { staffUserId: user.id, action: "coupon.create", entityType: "Coupon", entityId: created.id, details: { name: created.name, code: created.code, trigger: created.trigger } });
      return created;
    });
    return jsonResponse({ coupon }, { status: 201 });
  });
}

const patchSchema = fields.partial().extend({ id: z.string().trim().min(1).max(100) });

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos del cupón.", 400, "INVALID_COUPON");
    const { id, ...input } = parsed.data;
    const current = await db.coupon.findUnique({ where: { id } });
    if (!current) throw new AppError("El cupón no existe.", 404, "COUPON_NOT_FOUND");
    // Terms of a coupon already in clients' hands stay fixed; only name, dates, limits and status change.
    const issued = await db.customerCoupon.count({ where: { couponId: id } });
    if (issued > 0 && (input.kind !== undefined && input.kind !== current.kind || input.value !== undefined && input.value !== current.value)) {
      throw new AppError("Este cupón ya se entregó a clientas. Crea uno nuevo para cambiar el descuento.", 409, "COUPON_IN_USE");
    }
    const data = toData({ ...input, kind: input.kind ?? current.kind, value: input.value ?? current.value });
    const coupon = await db.$transaction(async (tx) => {
      const updated = await tx.coupon.update({ where: { id }, data });
      await writeAudit(tx, { staffUserId: user.id, action: "coupon.update", entityType: "Coupon", entityId: id, details: { active: updated.active } });
      return updated;
    });
    return jsonResponse({ coupon });
  });
}
