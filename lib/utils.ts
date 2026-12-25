import { randomBytes } from "node:crypto";

export function money(cents: number, locale = "es-MX", currency = "MXN") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

export function bookingReference(now = new Date()) {
  const date = now.toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(5).toString("hex").toUpperCase();
  return `BR-${date}-${suffix}`;
}
