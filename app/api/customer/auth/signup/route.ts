import { z } from "zod";
import { requestCustomerSignup } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const schema = z
  .object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(7).max(30),
    birthMonth: z.number().int().min(1).max(12).nullable().optional(),
    birthDay: z.number().int().min(1).max(31).nullable().optional(),
    acceptPrivacy: z.literal(true),
  })
  .refine((value) => (value.birthMonth == null) === (value.birthDay == null), { message: "birthday" })
  .refine((value) => !value.birthMonth || !value.birthDay || value.birthDay <= DAYS_IN_MONTH[value.birthMonth - 1], {
    message: "birthday",
  });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa tu nombre, WhatsApp y fecha de cumpleaños.", 400, "INVALID_SIGNUP_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const phoneKey = parsed.data.phone.replace(/\D/g, "");
    await enforceRateLimit(request, "customer-signup-request", 5, 15 * 60_000, phoneKey);
    await enforceTargetRateLimit("customer-code", phoneKey.slice(-10), 5, 15 * 60_000);
    return jsonResponse(
      await requestCustomerSignup({
        name: parsed.data.name,
        phone: parsed.data.phone,
        birthMonth: parsed.data.birthMonth ?? null,
        birthDay: parsed.data.birthDay ?? null,
      }),
    );
  });
}
