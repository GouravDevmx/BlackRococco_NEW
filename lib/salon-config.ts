import { isSupportedCurrency } from "./format-money";

export function integerFromEnv(
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(Math.max(value, minimum), maximum);
}

export function normalizeTimeZone(
  value: string | null | undefined,
  fallback = "America/Mexico_City",
): string {
  const candidate = value?.trim() || fallback;
  try {
    new Intl.DateTimeFormat("en", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return fallback;
  }
}

export function normalizeCurrency(
  value: string | null | undefined,
  fallback = "MXN",
): string {
  const candidate = value?.trim().toUpperCase();
  return candidate && /^[A-Z]{3}$/.test(candidate) && isSupportedCurrency(candidate) ? candidate : fallback;
}

export function normalizeLocale(
  value: string | null | undefined,
  fallback = "es-MX",
): string {
  const candidate = value?.trim() || fallback;
  try {
    const [canonical] = Intl.getCanonicalLocales(candidate);
    if (
      canonical &&
      Intl.DateTimeFormat.supportedLocalesOf([canonical], { localeMatcher: "lookup" }).length
    ) {
      return canonical;
    }
  } catch {
    // Fall through to the known-good salon default.
  }
  return fallback;
}

export function salonEnvironmentDefaults() {
  return {
    name: process.env.SALON_NAME?.trim() || "Black Rococó",
    address: process.env.SALON_ADDRESS?.trim() || "",
    phone: process.env.SALON_PHONE?.trim() || null,
    whatsapp: process.env.SALON_WHATSAPP?.trim() || null,
    timezone: normalizeTimeZone(process.env.SALON_TIMEZONE),
    currency: normalizeCurrency(process.env.SALON_CURRENCY),
    locale: normalizeLocale(process.env.SALON_LOCALE),
    slotMinutes: integerFromEnv("BOOKING_SLOT_MINUTES", 30, 5, 120),
    bookingHorizonDays: integerFromEnv("BOOKING_HORIZON_DAYS", 90, 1, 365),
    minLeadMinutes: integerFromEnv("BOOKING_MIN_LEAD_MINUTES", 60, 0, 10_080),
    cancellationCutoffHours: integerFromEnv("CANCELLATION_CUTOFF_HOURS", 4, 0, 720),
    paymentHoldMinutes: integerFromEnv("PAYMENT_HOLD_MINUTES", 30, 5, 10_080),
    waitlistOfferMinutes: integerFromEnv("WAITLIST_OFFER_MINUTES", 30, 5, 1440),
    customerLoginCodeMinutes: integerFromEnv("CUSTOMER_LOGIN_CODE_MINUTES", 10, 5, 60),
    loyaltyEarnEveryCents: integerFromEnv("LOYALTY_EARN_EVERY_CENTS", 1000, 1, 1_000_000),
    loyaltyRedemptionCents: integerFromEnv("LOYALTY_REDEMPTION_CENTS", 100, 1, 100_000),
    loyaltyMinimumRedeemPoints: integerFromEnv("LOYALTY_MINIMUM_REDEEM_POINTS", 20, 1, 1_000_000),
    allowNegativeInventory: process.env.ALLOW_NEGATIVE_INVENTORY === "true",
    manualPaymentInstructions: process.env.MANUAL_PAYMENT_INSTRUCTIONS?.trim() || null,
  };
}
