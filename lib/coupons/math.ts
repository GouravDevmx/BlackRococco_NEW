/**
 * Pure coupon rules shared by the server (authoritative) and the booking
 * screen (preview). No database access here.
 */

import { formatMoney } from "../format-money";

export type CouponTerms = {
  kind: "PERCENT" | "FIXED";
  value: number; // percent (1–100) or cents
  minSubtotalCents: number;
  maxDiscountCents: number | null;
};

/** Discount in cents for a subtotal. Never exceeds the subtotal; 0 when the minimum is not met. */
export function couponDiscountCents(terms: CouponTerms, subtotalCents: number): number {
  const subtotal = Math.max(0, Math.floor(subtotalCents));
  if (subtotal <= 0 || subtotal < terms.minSubtotalCents) return 0;
  let discount =
    terms.kind === "PERCENT"
      ? Math.floor((subtotal * Math.min(100, Math.max(0, terms.value))) / 100)
      : Math.max(0, Math.floor(terms.value));
  if (terms.maxDiscountCents !== null && terms.maxDiscountCents > 0) {
    discount = Math.min(discount, terms.maxDiscountCents);
  }
  return Math.min(discount, subtotal);
}

/** Uppercase, trimmed, no spaces: "navidad 15" → "NAVIDAD15". */
export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function isValidCouponCode(code: string): boolean {
  return /^[A-Z0-9_-]{3,32}$/.test(code);
}

/** Short Spanish label such as "15% de descuento" or "$200 de descuento". */
export function couponLabel(terms: CouponTerms, locale = "es-MX", currency = "MXN"): string {
  if (terms.kind === "PERCENT") return `${terms.value}% de descuento`;
  const amount = formatMoney(terms.value, locale, currency);
  return `${amount} de descuento`;
}
