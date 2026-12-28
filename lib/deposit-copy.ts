import { formatMoney } from "./format-money";
import type { DepositRule } from "./booking/pricing";

/** "1 h 30 min" for the smart deposit's threshold. */
function hours(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** When the smart deposit is on (NAIL-501): which visits pay one. */
export function smartDepositCondition(rule: DepositRule) {
  return rule.depositSmart ? `solo en citas de más de ${hours(rule.depositSmartMinutes ?? 90)} o con dos especialistas al mismo tiempo` : null;
}

/** The salon's deposit rule in one line for clients, or null when there is none. */
export function depositLine(rule: DepositRule, locale = "es-MX", currency = "MXN") {
  const only = smartDepositCondition(rule);
  const when = only ? `, ${only}` : "";
  // 1.17: the service is paid in full at the studio; the anticipo stays for her next citas.
  if (rule.depositMode === "PERCENT" && rule.depositPercent > 0) return `Para confirmar tu cita pedimos un anticipo del ${rule.depositPercent}% del total${when}; tu servicio lo pagas en el estudio.`;
  if (rule.depositMode === "FIXED" && rule.depositFixedCents > 0) return `Para confirmar tu cita pedimos un anticipo de ${formatMoney(rule.depositFixedCents, locale, currency)}${when}; tu servicio lo pagas en el estudio.`;
  return null;
}
