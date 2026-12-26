import { formatMoney } from "./format-money";
import type { DepositRule } from "./booking/pricing";

/** The salon's deposit rule in one line for clients, or null when there is none. */
export function depositLine(rule: DepositRule, locale = "es-MX", currency = "MXN") {
  if (rule.depositMode === "PERCENT" && rule.depositPercent > 0) return `Para apartar tu cita pedimos un anticipo del ${rule.depositPercent}% del total; el resto lo pagas en el estudio.`;
  if (rule.depositMode === "FIXED" && rule.depositFixedCents > 0) return `Para apartar tu cita pedimos un anticipo de ${formatMoney(rule.depositFixedCents, locale, currency)}; el resto lo pagas en el estudio.`;
  return null;
}
