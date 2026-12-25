import { z } from "zod";
import { verifyCustomerLogin } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  requestId: z.string().trim().min(12).max(200),
  code: z.string().trim().regex(/^\d{6}$/),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("El código debe tener seis dígitos.", 400, "INVALID_CUSTOMER_CODE_INPUT");
    await enforceRateLimit(request, "customer-login-verify", 10, 15 * 60_000, parsed.data.requestId);
    await enforceTargetRateLimit("customer-verify", parsed.data.requestId, 10, 15 * 60_000);
    const result = await verifyCustomerLogin(parsed.data.requestId, parsed.data.code);
    return jsonResponse({ ok: true, newAccount: result.newAccount, welcomeCoupon: Boolean(result.welcomeCouponId) });
  });
}
