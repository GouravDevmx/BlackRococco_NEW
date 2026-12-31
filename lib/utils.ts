import { randomInt } from "node:crypto";

export function money(cents: number, locale = "es-MX", currency = "MXN") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

// 1.28: a code a client can read aloud and type. No letters or numbers that look alike (0/O, 1/I/L, 8/B, 5/S, 2/Z).
const CODE_LETTERS = "2345679ACDEFGHJKMNPQRTUVWXY";
const CODE_LENGTH = 5;

/** "BR-7K4M2" */
export function bookingReference() {
  return `BR-${Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("")}`;
}

/** What a client types ("br 7k4m2", "7K4M2", or a long code from before 1.28) as it is stored. */
export function normalizeReference(input: string) {
  const typed = input.trim().toUpperCase();
  const compact = typed.replace(/[^A-Z0-9]/g, "");
  const long = /^(?:BR)?(\d{8})([A-F0-9]{10})$/.exec(compact);
  if (long) return `BR-${long[1]}-${long[2]}`;
  const short = new RegExp(`^(?:BR)?([${CODE_LETTERS}]{${CODE_LENGTH}})$`).exec(compact);
  return short ? `BR-${short[1]}` : typed;
}
