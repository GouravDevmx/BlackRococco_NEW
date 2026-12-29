/** Contact links. Safe for client components (no server imports). */

/** The first WhatsApp message, in the language of the page the visitor is reading. */
export function bookingMessage(lang: "es" | "en") {
  return lang === "en" ? "Hi, I'd like to book an appointment at Black Rococó." : "Hola, me gustaría reservar una cita en Black Rococó.";
}

/** Builds a wa.me link with a friendly prefilled message, or null for a missing/invalid number. */
export function whatsappLink(raw: string | null | undefined, message = "Hola, me gustaría reservar una cita en Black Rococó.") {
  const digits = validWhatsappDigits(raw);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * WhatsApp needs a full international number. A 10-digit number is a Mexican number written
 * without its country code (33 1234 5678): it gets 52 in front. Before 1.11.1 it was used as is,
 * so wa.me read "33…" as a number in France and the salon's WhatsApp buttons opened the wrong chat.
 */
export function validWhatsappDigits(raw: string | null | undefined) {
  const digits = raw?.replace(/\D/g, "") ?? "";
  if (digits.length === 10) return `52${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

/** "+52 33 1234 5678": how a saved WhatsApp number is shown and stored. */
export function formatWhatsapp(raw: string | null | undefined) {
  const digits = validWhatsappDigits(raw);
  if (!digits) return null;
  if (digits.startsWith("52") && digits.length === 12) return `+52 ${digits.slice(2, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
  return `+${digits}`;
}

/** "@blackrococo.gdl", "instagram.com/blackrococo.gdl/" or "blackrococo.gdl" → "blackrococo.gdl"; anything else → null. */
export function instagramHandle(raw: string | null | undefined) {
  const value = (raw ?? "").trim().replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(value) ? value : null;
}

/** "3326553522" → "33 2655 3522"; "+52 33 2655 3522" stays readable; anything else as written. */
export function displayPhone(raw: string | null | undefined) {
  const value = raw?.trim();
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  const national = digits.length === 12 && digits.startsWith("52") ? digits.slice(2) : digits.length === 10 ? digits : null;
  if (!national) return value;
  // Guadalajara, Monterrey and Mexico City numbers have a two-digit area code, the rest three.
  return /^(33|55|81)/.test(national)
    ? `${national.slice(0, 2)} ${national.slice(2, 6)} ${national.slice(6)}`
    : `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}

/** tel: link; a 10-digit Mexican number gets +52 so it dials from a foreign phone too. */
export function telHref(raw: string | null | undefined) {
  const tel = validTelNumber(raw);
  if (!tel) return null;
  return `tel:${!tel.startsWith("+") && tel.length === 10 ? `+52${tel}` : tel}`;
}

/** A dialable number for a tel: link, or null. */
export function validTelNumber(raw: string | null | undefined) {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return cleaned.startsWith("+") ? `+${digits}` : digits;
}

export type ContactChannel =
  | { kind: "whatsapp"; href: string; label: string }
  | { kind: "phone"; href: string; label: string }
  | { kind: "none" };

/**
 * Best way to reach the studio: WhatsApp when configured, then a phone call,
 * otherwise none (callers show plain guidance instead of a dead link).
 * `message` may name a booking reference; never pass access credentials.
 */
export function contactChannel(input: { whatsapp?: string | null; phone?: string | null; message: string }): ContactChannel {
  const wa = whatsappLink(input.whatsapp, input.message);
  if (wa) return { kind: "whatsapp", href: wa, label: "Escribir por WhatsApp" };
  const tel = validTelNumber(input.phone);
  if (tel) return { kind: "phone", href: `tel:${tel}`, label: "Llamar al estudio" };
  return { kind: "none" };
}
