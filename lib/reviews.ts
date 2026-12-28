import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { AppError } from "./errors";

/**
 * 1.18 (GS, 28 Dec): clients leave a review at the end of the home page, or from their own cita
 * page after a visit ("verified"). Nothing is shown until the salon publishes it in Admin › Reseñas.
 * Only the first name and the initial of the last name are kept, so a full name never goes online.
 */
export const REVIEW_TEXT_MAX = 600;
export const PUBLISHED_ON_HOME = 9;

export type ReviewStatus = "PENDING" | "PUBLISHED" | "HIDDEN";

/** "ana  maría lópez" → "Ana L." ; "ana" → "Ana". */
export function publicName(raw: string) {
  const words = raw.normalize("NFC").replace(/[^\p{L}\p{M}' -]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const cap = (word: string) => word.charAt(0).toLocaleUpperCase("es-MX") + word.slice(1).toLocaleLowerCase("es-MX");
  const first = cap(words[0]).slice(0, 30);
  const last = words.length > 1 ? `${words[words.length - 1].charAt(0).toLocaleUpperCase("es-MX")}.` : "";
  return last ? `${first} ${last}` : first;
}

/** Collapses spaces, keeps line breaks (at most one empty line), strips control characters. */
export function cleanReviewText(raw: string) {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Links and e-mail addresses are the usual spam; a real review does not need them. */
export function looksLikeSpam(text: string) {
  return /(https?:\/\/|www\.|\b[\w.-]+@[\w-]+\.[a-z]{2,}\b|\.(com|net|ru|xyz|top)\b)/i.test(text);
}

export async function createReview(input: {
  name: string;
  rating: number;
  text: string;
  serviceName?: string | null;
  appointmentId?: string | null;
  customerId?: string | null;
}) {
  const name = publicName(input.name);
  const text = cleanReviewText(input.text);
  if (name.length < 2) throw new AppError("Escribe tu nombre.", 400, "INVALID_REVIEW_NAME");
  if (text.length < 10) throw new AppError("Cuéntanos un poco más (al menos 10 letras).", 400, "REVIEW_TOO_SHORT");
  if (text.length > REVIEW_TEXT_MAX) throw new AppError(`Tu reseña puede tener hasta ${REVIEW_TEXT_MAX} caracteres.`, 400, "REVIEW_TOO_LONG");
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new AppError("Elige de 1 a 5 estrellas.", 400, "INVALID_REVIEW_RATING");
  if (looksLikeSpam(text)) throw new AppError("Quita los enlaces o correos de tu reseña.", 400, "REVIEW_HAS_LINKS");
  try {
    return await db.review.create({
      data: {
        name,
        rating: input.rating,
        text,
        serviceName: input.serviceName?.trim().slice(0, 120) || null,
        verified: Boolean(input.appointmentId),
        appointmentId: input.appointmentId ?? null,
        customerId: input.customerId ?? null,
      },
      select: { id: true, status: true },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new AppError("Ya dejaste una reseña de esta cita. ¡Gracias!", 409, "REVIEW_ALREADY_LEFT");
    throw error;
  }
}

export type PublicReview = { id: string; name: string; rating: number; text: string; serviceName: string | null; verified: boolean; reply: string | null; date: string };

export async function publishedReviews(limit = PUBLISHED_ON_HOME): Promise<{ reviews: PublicReview[]; count: number; average: number | null }> {
  const where: Prisma.ReviewWhereInput = { status: "PUBLISHED" };
  const [rows, aggregate] = await Promise.all([
    db.review.findMany({ where, orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }], take: limit }),
    db.review.aggregate({ where, _count: { _all: true }, _avg: { rating: true } }),
  ]);
  return {
    reviews: rows.map((row) => ({
      id: row.id,
      name: row.name,
      rating: row.rating,
      text: row.text,
      serviceName: row.serviceName,
      verified: row.verified,
      reply: row.reply,
      date: row.createdAt.toISOString(),
    })),
    count: aggregate._count._all,
    average: aggregate._avg.rating == null ? null : Math.round(aggregate._avg.rating * 10) / 10,
  };
}
