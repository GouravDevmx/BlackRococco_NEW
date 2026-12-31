import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { addClientDiscount, clientDiscounts, removeClientDiscount } from "@/lib/booking/client-discounts";
import { discountedPlan, findDiscount, planLines } from "@/lib/booking/discounts";
import { assertBookableVisitPlan } from "@/lib/booking/slot-policy";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { db } from "@/lib/db";
import { DISCOUNT_LIMITS } from "@/lib/discount-rules";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { normalizePhone } from "@/lib/phone";
import { getSalonSettings } from "@/lib/settings";
import { isValidLocalDate } from "@/lib/timezone";

const id = z.string().trim().min(1).max(100);
const day = z.string().refine(isValidLocalDate).nullable().default(null);
const discountValue = {
  mode: z.enum(["PERCENT", "FIXED"]),
  percent: z.number().int().min(0).max(100).default(0),
  amountCents: z.number().int().min(0).max(DISCOUNT_LIMITS.maxAmountCents).default(0),
};
const hasValue = (value: { mode: string; percent: number; amountCents: number }) => (value.mode === "PERCENT" ? value.percent >= 1 : value.amountCents >= 100);

const createSchema = z.object({
  customerId: id,
  kind: z.enum(["NEXT_VISIT", "BIRTHDAY", "ANNIVERSARY"]),
  ...discountValue,
  month: z.number().int().min(1).max(12).nullable().default(null),
  day: z.number().int().min(1).max(31).nullable().default(null),
  dateWindow: z.enum(["DAY", "WEEK", "MONTH"]).default("DAY"),
  serviceIds: z.array(id).max(60).default([]),
  bundles: z.boolean().default(true),
  validFrom: day,
  validUntil: day,
  note: z.string().trim().max(DISCOUNT_LIMITS.note).nullable().default(null).transform((value) => value || null),
}).refine(hasValue, { message: "value" });

const previewSchema = z.object({
  phone: z.string().trim().min(7).max(30),
  items: z.array(z.object({ position: z.number().int().min(0).max(5), serviceId: id, technicianId: id, startAt: z.string().datetime({ offset: true }), extraIds: extraIdsSchema })).min(1).max(6),
});

const actorOf = (user: { id: string; name?: string | null }) => ({ id: user.id, name: user.name?.trim() || "Personal del salón" });

/** 1.26: the discounts of one client. */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("customers:read");
    const customerId = id.safeParse(new URL(request.url).searchParams.get("customerId"));
    if (!customerId.success) throw new AppError("Falta la clienta.", 400, "INVALID_INPUT");
    const settings = await getSalonSettings();
    return jsonResponse(await clientDiscounts(db, customerId.data, settings.timezone));
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("payments:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa el descuento: de 1 a 100 %, o una cantidad desde $1.", 400, "INVALID_DISCOUNT", { fields: parsed.error.flatten().fieldErrors });
    const settings = await getSalonSettings();
    await addClientDiscount(parsed.data, actorOf(user), settings.timezone);
    return jsonResponse(await clientDiscounts(db, parsed.data.customerId, settings.timezone), { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("payments:write");
    const parsed = z.object({ id }).safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos inválidos.", 400, "INVALID_INPUT");
    const customerId = await removeClientDiscount(parsed.data.id, actorOf(user));
    const settings = await getSalonSettings();
    return jsonResponse(await clientDiscounts(db, customerId, settings.timezone));
  });
}

/** Nueva cita: what the visit would cost with her best discount, before booking it. Saves nothing. */
export async function PUT(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("customers:read");
    const parsed = previewSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos inválidos.", 400, "INVALID_INPUT");
    const phone = normalizePhone(parsed.data.phone);
    const now = new Date();
    return jsonResponse(await db.$transaction(async (tx) => {
      const plan = await assertBookableVisitPlan(tx, { items: parsed.data.items, staff: true, now });
      const { applied } = await findDiscount(tx, { phoneE164: phone.e164, visitDate: plan.localDate, lines: planLines(plan), settings: plan.settings, now });
      const priced = discountedPlan(plan, applied);
      return { discount: applied ? { cents: applied.cents, label: applied.label } : null, totalCents: priced.totalPriceCents, depositCents: priced.totalDepositCents };
    }));
  });
}
