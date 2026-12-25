import { z } from "zod";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { normalizeCouponCode } from "@/lib/coupons/math";
import { termsOf } from "@/lib/coupons/service";
import { enforceRateLimit } from "@/lib/rate-limit";

const schema = z.object({ code: z.string().trim().min(3).max(32) });

/** Checks a promo code for the booking preview. Booking re-validates it in its transaction. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "coupon-preview", 20, 15 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Escribe un código válido.", 400, "INVALID_COUPON_CODE");
    const now = new Date();
    const coupon = await db.coupon.findUnique({ where: { code: normalizeCouponCode(parsed.data.code) } });
    const live = coupon && coupon.active && (!coupon.startsAt || coupon.startsAt <= now) && (!coupon.endsAt || coupon.endsAt > now);
    if (!coupon || !live) throw new AppError("Ese código no es válido o ya venció.", 404, "COUPON_CODE_INVALID");
    return jsonResponse({ coupon: { code: coupon.code, name: coupon.name, description: coupon.description, terms: termsOf(coupon) } });
  });
}
