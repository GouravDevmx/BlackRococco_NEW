import { z } from "zod";
import { createBooking } from "@/lib/booking/booking-service";
import { getCustomerSessionId } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { isHttpsUrl } from "@/lib/url-validation";
import { expectedVisitSchema } from "@/lib/booking/visit-schema";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.union([z.string().trim().email(), z.literal(""), z.null()]).optional(),
  notes: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  referenceImageUrl: z.union([z.string().trim().url().max(1000).refine(isHttpsUrl, "Usa una URL HTTPS."), z.literal(""), z.null()]).optional(),
  idempotencyKey: z.string().uuid(),
  managementToken: z.string().min(32).max(200),
  holdToken: z.string().min(32).max(200),
  loyaltyPointsToRedeem: z.number().int().min(0).max(1_000_000).optional(),
  customerPlanId: z.union([z.string().trim().min(1).max(100), z.literal(""), z.null()]).optional(),
  customerCouponId: z.union([z.string().trim().min(1).max(100), z.literal(""), z.null()]).optional(),
  promoCode: z.union([z.string().trim().min(3).max(32), z.literal(""), z.null()]).optional(),
  waitlistManagementToken: z.string().min(32).max(200).optional().nullable(),
  waitlistAccessToken: z.string().min(32).max(4000).optional().nullable(),
  policyAccepted: z.literal(true),
  // Version of the price quote the client reviewed. Required: a missing or
  // outdated version is answered with QUOTE_CHANGED and the current quote.
  acceptedQuoteVersion: z.string().trim().min(16).max(128).optional().nullable(),
  // The visit on the client's screen. The held visit must be this one (HOLD_MISMATCH otherwise).
  expectedVisit: expectedVisitSchema,
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "create-booking", 8, 15 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de la cita.", 400, "INVALID_BOOKING_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    // Per phone, regardless of IP or browser: stops one number being used to flood the agenda.
    await enforceTargetRateLimit("create-booking", parsed.data.phone.replace(/\D/g, "").slice(-10), 10, 60 * 60_000);
    const authenticatedCustomerId = await getCustomerSessionId();
    const result = await createBooking({
      ...parsed.data,
      authenticatedCustomerId,
      requireAcceptedQuote: true,
    });
    return jsonResponse(
      {
        ...result,
        managePath: `/appointment/manage#${encodeURIComponent(`m:${result.managementToken}`)}`,
      },
      { status: result.created ? 201 : 200 },
    );
  });
}
