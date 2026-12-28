import { z } from "zod";
import { appointmentIdForAccess } from "@/lib/booking/appointment-service";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createReview, REVIEW_TEXT_MAX } from "@/lib/reviews";
import { getSalonSettings } from "@/lib/settings";

const schema = z.object({
  name: z.string().trim().min(1).max(80),
  rating: z.number().int().min(1).max(5),
  text: z.string().max(REVIEW_TEXT_MAX + 200),
  service: z.string().trim().max(120).optional().nullable(),
  /** Hidden field: people never fill it, form-filling robots do. */
  website: z.string().max(200).optional(),
  /** From the client's own cita page: the review is tied to that visit ("verified"). */
  managementToken: z.string().min(32).max(200).optional(),
  accessToken: z.string().min(20).max(2000).optional(),
});

/** 1.18: a client leaves a review; it waits for the salon to publish it. */
export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "review", 4, 60 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa tu reseña: nombre, estrellas y comentario.", 400, "INVALID_REVIEW_INPUT");
    const settings = await getSalonSettings();
    if (!settings.reviewsOpen) throw new AppError("Por ahora no recibimos reseñas en el sitio.", 403, "REVIEWS_CLOSED");
    // A robot filled the hidden field: answer as if it worked, keep nothing.
    if (parsed.data.website) return jsonResponse({ ok: true, status: "PENDING" }, { status: 201 });

    let appointmentId: string | null = null;
    let customerId: string | null = null;
    let serviceName = parsed.data.service ?? null;
    if (parsed.data.managementToken || parsed.data.accessToken) {
      const id = await appointmentIdForAccess({ managementToken: parsed.data.managementToken, accessToken: parsed.data.accessToken });
      const appointment = await db.appointment.findUnique({ where: { id }, select: { id: true, customerId: true, status: true, bookedServiceName: true } });
      if (!appointment || appointment.status !== "COMPLETED") throw new AppError("Podrás dejar tu reseña cuando termine tu cita.", 409, "REVIEW_BEFORE_VISIT");
      appointmentId = appointment.id;
      customerId = appointment.customerId;
      serviceName = appointment.bookedServiceName;
    }
    const review = await createReview({ name: parsed.data.name, rating: parsed.data.rating, text: parsed.data.text, serviceName, appointmentId, customerId });
    return jsonResponse({ ok: true, status: review.status }, { status: 201 });
  });
}
