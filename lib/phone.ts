import { AppError } from "./errors";

export type NormalizedPhone = { display: string; e164: string };

export function normalizePhone(input: string): NormalizedPhone {
  const display = input.trim().replace(/\s+/g, " ");
  let digits = display.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);

  // Mexico's former mobile prefix +52 1 is normalized to the current +52 format.
  if (digits.length === 13 && digits.startsWith("521")) digits = `52${digits.slice(3)}`;
  if (digits.length === 10) digits = `52${digits}`;

  if (digits.length < 11 || digits.length > 15) {
    throw new AppError("Escribe un teléfono válido con lada.", 400, "INVALID_PHONE");
  }

  return { display, e164: `+${digits}` };
}

export function maskedPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `•••• ${digits.slice(-4)}`;
}
