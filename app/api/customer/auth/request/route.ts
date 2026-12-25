import { z } from "zod";
import { requestCustomerLogin } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";

const schema = z.object({ identifier: z.string().trim().min(5).max(200) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Escribe tu número de WhatsApp.", 400, "INVALID_CUSTOMER_IDENTIFIER");
    }
    await enforceRateLimit(request, "customer-login-request", 6, 15 * 60_000, parsed.data.identifier.toLowerCase());
    const target = parsed.data.identifier.includes("@") ? parsed.data.identifier : parsed.data.identifier.replace(/\D/g, "").slice(-10);
    await enforceTargetRateLimit("customer-code", target, 5, 15 * 60_000);
    return jsonResponse(await requestCustomerLogin(parsed.data.identifier));
  });
}
