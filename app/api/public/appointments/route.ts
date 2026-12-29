import { z } from "zod";
import { createBooking } from "@/lib/booking/booking-service";
import { expectedVisitSchema } from "@/lib/booking/visit-schema";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { requestLang } from "@/lib/i18n/server";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.union([z.string().trim().email(), z.literal(""), z.null()]).optional(),
  notes: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  idempotencyKey: z.string().uuid(),
  managementToken: z.string().min(32).max(200),
  holdToken: z.string().min(32).max(200),
  policyAccepted: z.literal(true),
  // The total the client reviewed (returned with the hold). A changed total is refused with QUOTE_CHANGED.
  acceptedQuoteVersion: z.string().trim().min(16).max(128),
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
    const { name, phone, email, notes, idempotencyKey, managementToken, holdToken, acceptedQuoteVersion, expectedVisit } = parsed.data;
    const result = await createBooking({ name, phone, email, notes, idempotencyKey, managementToken, holdToken, acceptedQuoteVersion, expectedVisit, language: requestLang(request) });
    return jsonResponse(
      { ...result, managePath: `/appointment/manage#${encodeURIComponent(`m:${result.managementToken}`)}` },
      { status: result.created ? 201 : 200 },
    );
  });
}
