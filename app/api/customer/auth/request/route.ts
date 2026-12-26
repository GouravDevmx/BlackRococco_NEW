import { z } from "zod";
import { requestCustomerLogin } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";

const schema = z.object({ phone: z.string().trim().min(7).max(30) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Escribe tu número de WhatsApp.", 400, "INVALID_CUSTOMER_IDENTIFIER");
    }
    const digits = parsed.data.phone.replace(/\D/g, "").slice(-10);
    await enforceRateLimit(request, "customer-login-request", 6, 15 * 60_000, digits);
    await enforceTargetRateLimit("customer-code", digits, 5, 15 * 60_000);
    return jsonResponse(await requestCustomerLogin(parsed.data.phone));
  });
}
