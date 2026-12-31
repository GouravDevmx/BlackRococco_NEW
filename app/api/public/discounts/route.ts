import { z } from "zod";
import { discountedPlan, findDiscount, planLines } from "@/lib/booking/discounts";
import { loadHeldPlan, quoteFor } from "@/lib/booking/quote";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { normalizePhone } from "@/lib/phone";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { hashToken } from "@/lib/security";
import { withSerializableRetry } from "@/lib/transaction";

const schema = z.object({
  holdToken: z.string().min(32).max(200),
  /** Empty until she writes it: offers for everyone are found without it. */
  phone: z.string().trim().max(30).default(""),
  offerId: z.string().max(40).optional(),
});

/**
 * 1.26: the total of the time she is holding, with her best discount taken off. She must be holding
 * a time, and each number can be asked about only a few times an hour, so this can't be used to go
 * through phone numbers. The answer never says why a discount is hers (a birthday, for example).
 */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "discount-quote", 60, 10 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la cita.", 400, "INVALID_BOOKING_INPUT");
    const { holdToken, offerId } = parsed.data;
    const phone = parsed.data.phone.replace(/\D/g, "").length >= 10 ? normalizePhone(parsed.data.phone) : null;
    if (phone) await enforceTargetRateLimit("discount-quote", phone.e164, 20, 60 * 60_000);
    const tokenHash = hashToken(holdToken);
    const now = new Date();
    return jsonResponse(await withSerializableRetry(async (tx) => {
      const { hold, plan } = await loadHeldPlan(tx, tokenHash, now, false);
      const { applied, refusal } = await findDiscount(tx, { phoneE164: phone?.e164, visitDate: plan.localDate, lines: planLines(plan), settings: plan.settings, now, tappedOfferId: offerId });
      return { quote: quoteFor(tokenHash, discountedPlan(plan, applied), hold.expiresAt, applied), refusal };
    }));
  });
}
