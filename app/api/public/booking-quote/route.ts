import { z } from "zod";
import { computeBookingQuote } from "@/lib/booking/quote";
import { getCustomerSessionId } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { normalizePhone } from "@/lib/phone";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { expectedVisitSchema } from "@/lib/booking/visit-schema";

const optionalId = z.union([z.string().trim().min(1).max(100), z.literal(""), z.null()]).optional();
const schema = z.object({
  holdToken: z.string().min(32).max(200),
  phone: z.string().trim().min(7).max(30),
  loyaltyPointsToRedeem: z.number().int().min(0).max(1_000_000).optional(),
  customerPlanId: optionalId,
  customerCouponId: optionalId,
  promoCode: z.union([z.string().trim().min(3).max(32), z.literal(""), z.null()]).optional(),
  expectedVisit: expectedVisitSchema,
});

/**
 * Exact price for the time the client is holding, before she books.
 * Read-only: see computeBookingQuote. The returned `version` must be sent back
 * with the booking, which is refused if anything that affects the price changed.
 */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "booking-quote", 60, 15 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa tus datos para calcular el total.", 400, "INVALID_QUOTE_INPUT", {
        fields: parsed.error.issues.map((issue) => issue.path.join(".")),
      });
    }
    const input = parsed.data;
    const phone = normalizePhone(input.phone);
    // Per number too, so nobody can probe which phones already used a promo code.
    await enforceTargetRateLimit("booking-quote", phone.e164.slice(-10), 40, 15 * 60_000);
    const quote = await computeBookingQuote({
      holdToken: input.holdToken,
      phone,
      authenticatedCustomerId: await getCustomerSessionId(),
      expectedVisit: input.expectedVisit,
      choices: {
        customerPlanId: input.customerPlanId,
        customerCouponId: input.customerCouponId,
        promoCode: input.promoCode,
        loyaltyPointsToRedeem: input.loyaltyPointsToRedeem,
      },
    });
    return jsonResponse({ quote });
  });
}
