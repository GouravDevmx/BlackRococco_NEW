import { formatMoney } from "./format-money";
import type { DepositRule } from "./booking/pricing";
import type { Lang } from "./i18n";

/** "1 h 30 min" for the smart deposit's threshold. */
function hours(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** When the smart deposit is on (NAIL-501): which visits pay one. */
export function smartDepositCondition(rule: DepositRule, lang: Lang = "es") {
  if (!rule.depositSmart) return null;
  const limit = hours(rule.depositSmartMinutes ?? 90);
  return lang === "en"
    ? `only for appointments longer than ${limit} or with two specialists at once`
    : `solo en citas de más de ${limit} o con dos especialistas al mismo tiempo`;
}

/** The salon's deposit rule in one line for clients, or null when there is none. */
export function depositLine(rule: DepositRule, locale = "es-MX", currency = "MXN", lang: Lang = "es") {
  const only = smartDepositCondition(rule, lang);
  const when = only ? `, ${only}` : "";
  const amount = rule.depositMode === "PERCENT" && rule.depositPercent > 0
    ? (lang === "en" ? `${rule.depositPercent}% of the total` : `del ${rule.depositPercent}% del total`)
    : rule.depositMode === "FIXED" && rule.depositFixedCents > 0
      ? (lang === "en" ? formatMoney(rule.depositFixedCents, locale, currency) : `de ${formatMoney(rule.depositFixedCents, locale, currency)}`)
      : null;
  if (!amount) return null;
  // 1.17: the service is paid in full at the studio; the anticipo stays for her next citas.
  return lang === "en"
    ? `To confirm your appointment we ask for a deposit of ${amount}${when}; you pay for your service at the studio.`
    : `Para confirmar tu cita pedimos un anticipo ${amount}${when}; tu servicio lo pagas en el estudio.`;
}
