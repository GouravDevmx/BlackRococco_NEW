/**
 * Customer-facing policy wording, shared by the homepage, booking page,
 * appointment pages and account so every view says the same thing.
 */

/** The one sentence about changes, used everywhere a client looks for it. */
export const CHANGE_POLICY = "Cancela en línea. Para cambiar tu horario, comunícate con el estudio.";

/**
 * "hasta 4 horas antes de tu cita". Mirrors canCustomerCancel: a client may
 * cancel while the time left is at least the cutoff, so a cutoff of 0 means
 * up to the start time itself.
 */
export function cancellationWindow(cutoffHours: number) {
  const hours = Math.max(0, Math.floor(cutoffHours));
  if (hours === 0) return "hasta la hora de inicio de tu cita";
  if (hours === 1) return "hasta 1 hora antes de tu cita";
  if (hours >= 48 && hours % 24 === 0) return `hasta ${hours / 24} días antes de tu cita`;
  return `hasta ${hours} horas antes de tu cita`;
}

/** "Puedes cancelar en línea hasta 4 horas antes de tu cita." */
export function cancellationPolicyText(cutoffHours: number) {
  return `Puedes cancelar en línea ${cancellationWindow(cutoffHours)}.`;
}
