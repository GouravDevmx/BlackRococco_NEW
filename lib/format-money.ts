/**
 * Supported currency model: amounts are stored as integer minor units of 1/100
 * (centavos). Currencies whose minor unit is not 1/100 (JPY, KWD …) are not
 * supported and are rejected when configured (see isSupportedCurrency).
 */
export function isSupportedCurrency(code: string) {
  try {
    // Must be a real ISO 4217 currency, not just three letters.
    if (typeof Intl.supportedValuesOf === "function" && !Intl.supportedValuesOf("currency").includes(code)) return false;
    return new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits === 2;
  } catch {
    return false;
  }
}

/**
 * Money for people: whole amounts without decimals ($450), anything else
 * with cents ($450.50). Never rounds a price to a different number.
 */
export function formatMoney(cents: number, locale = "es-MX", currency = "MXN"): string {
  const whole = Number.isInteger(cents / 100);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}
