import { z } from "zod";
import { createBooking } from "@/lib/booking/booking-service";
import { expectedVisitSchema } from "@/lib/booking/visit-schema";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";
import { homeContent } from "@/lib/home-content";
import { liveOffers, offerNote, offerRule } from "@/lib/offers";
import { getSalonSettings } from "@/lib/settings";
import { requestLang } from "@/lib/i18n/server";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.union([z.string().trim().email(), z.literal(""), z.null()]).optional(),
  /** 1.25: the offer she came with; checked again here, and written for the team in the visit's note. */
  offerId: z.string().max(40).optional(),
  /** 1.26: "auto" takes off her best discount; "none" (she keeps it for later) charges the full price. */
  discount: z.enum(["auto", "none"]).default("none"),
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
    let offerLine = "";
    if (parsed.data.offerId) {
      const settings = await getSalonSettings();
      const offer = liveOffers(homeContent(settings.homeContent).offers, settings.timezone).find((item) => item.id === parsed.data.offerId);
      // An offer with a price rule is on the visit as its discount; only an announcement needs a note.
      if (offer && !offerRule(offer)) offerLine = offerNote(offer);
    }
    const result = await createBooking({ name, phone, email, notes: [offerLine, notes].filter(Boolean).join("\n") || null, idempotencyKey, managementToken, holdToken, acceptedQuoteVersion, expectedVisit, language: requestLang(request), useDiscount: parsed.data.discount === "auto" });
    return jsonResponse(
      { ...result, managePath: `/appointment/manage#${encodeURIComponent(`m:${result.managementToken}`)}` },
      { status: result.created ? 201 : 200 },
    );
  });
}
