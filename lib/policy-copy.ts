import type { Lang } from "./i18n";

/**
 * Customer-facing policy wording, shared by the homepage, booking page,
 * appointment pages and account so every view says the same thing.
 * 1.20: each helper takes the page language (Spanish by default).
 */

/** The one sentence about changes, used everywhere a client looks for it. */
export const CHANGE_POLICY = "Para cambiar tu horario, comunícate con el estudio.";
const CHANGE_POLICY_EN = "To change your time, contact the studio.";

export function changePolicy(lang: Lang = "es") {
  return lang === "en" ? CHANGE_POLICY_EN : CHANGE_POLICY;
}

/**
 * "hasta 4 horas antes de tu cita". Mirrors canCustomerCancel: a client may
 * cancel while the time left is at least the cutoff, so a cutoff of 0 means
 * up to the start time itself.
 */
export function cancellationWindow(cutoffHours: number, lang: Lang = "es") {
  const hours = Math.max(0, Math.floor(cutoffHours));
  if (lang === "en") {
    if (hours === 0) return "up to the start time of your appointment";
    if (hours === 1) return "up to 1 hour before your appointment";
    if (hours >= 48 && hours % 24 === 0) return `up to ${hours / 24} days before your appointment`;
    return `up to ${hours} hours before your appointment`;
  }
  if (hours === 0) return "hasta la hora de inicio de tu cita";
  if (hours === 1) return "hasta 1 hora antes de tu cita";
  if (hours >= 48 && hours % 24 === 0) return `hasta ${hours / 24} días antes de tu cita`;
  return `hasta ${hours} horas antes de tu cita`;
}

/** "Puedes cancelar en línea hasta 4 horas antes de tu cita." */
export function cancellationPolicyText(cutoffHours: number, lang: Lang = "es") {
  return lang === "en" ? `You can cancel online ${cancellationWindow(cutoffHours, lang)}.` : `Puedes cancelar en línea ${cancellationWindow(cutoffHours)}.`;
}
