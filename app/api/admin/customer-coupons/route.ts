import { randomUUID } from "node:crypto";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { issueCoupon, notifyCouponIssued, walletForCustomer } from "@/lib/coupons/service";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("customers:read");
    const customerId = new URL(request.url).searchParams.get("customerId") || "";
    if (!customerId) throw new AppError("Falta la clienta.", 400, "CUSTOMER_REQUIRED");
    return jsonResponse({ coupons: await walletForCustomer(customerId) });
  });
}

const assignSchema = z.object({
  customerId: z.string().trim().min(1).max(100),
  couponId: z.string().trim().min(1).max(100),
  notify: z.boolean().optional(),
  // Sent by the admin screen once per gift, so a double click or a retry gives one coupon.
  requestKey: z.string().uuid().optional(),
});

/** Gives a coupon to one client and lets her know by WhatsApp. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = assignSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Elige la clienta y el cupón.", 400, "INVALID_ASSIGNMENT");
    const [customer, coupon] = await Promise.all([
      db.customer.findUnique({ where: { id: parsed.data.customerId }, select: { id: true } }),
      db.coupon.findUnique({ where: { id: parsed.data.couponId } }),
    ]);
    if (!customer) throw new AppError("La clienta no existe.", 404, "CUSTOMER_NOT_FOUND");
    if (!coupon || !coupon.active) throw new AppError("El cupón no está activo.", 409, "COUPON_INACTIVE");
    const { customerCoupon, created } = await db.$transaction(async (tx) => {
      const result = await issueCoupon(tx, { customerId: customer.id, coupon, source: "STAFF", issueKey: `staff:${parsed.data.requestKey ?? randomUUID()}`, staffId: user.id });
      if (!result.created) return result;
      await writeAudit(tx, { staffUserId: user.id, action: "coupon.assign", entityType: "Customer", entityId: customer.id, details: { couponId: coupon.id, customerCouponId: result.customerCoupon.id } });
      return result;
    });
    if (created && parsed.data.notify !== false) await notifyCouponIssued(customerCoupon.id).catch(() => undefined);
    return jsonResponse({ ok: true, customerCouponId: customerCoupon.id, duplicate: !created }, { status: created ? 201 : 200 });
  });
}

const revokeSchema = z.object({ id: z.string().trim().min(1).max(100) });

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("offers:write");
    const parsed = revokeSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Cupón no válido.", 400, "INVALID_CUSTOMER_COUPON");
    const result = await db.customerCoupon.updateMany({ where: { id: parsed.data.id, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw new AppError("Ese cupón ya se usó o fue retirado.", 409, "CUSTOMER_COUPON_LOCKED");
    await db.$transaction((tx) => writeAudit(tx, { staffUserId: user.id, action: "coupon.revoke", entityType: "CustomerCoupon", entityId: parsed.data.id, details: {} }));
    return jsonResponse({ ok: true });
  });
}
