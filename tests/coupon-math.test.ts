import { describe, expect, it } from "vitest";
import { couponDiscountCents, couponLabel, isValidCouponCode, normalizeCouponCode } from "../lib/coupons/math";

describe("couponDiscountCents", () => {
  it("applies a percentage rounded down to the cent", () => {
    expect(couponDiscountCents({ kind: "PERCENT", value: 15, minSubtotalCents: 0, maxDiscountCents: null }, 65_050)).toBe(9_757);
  });

  it("caps a percentage at the maximum discount", () => {
    expect(couponDiscountCents({ kind: "PERCENT", value: 50, minSubtotalCents: 0, maxDiscountCents: 20_000 }, 100_000)).toBe(20_000);
  });

  it("never discounts more than the subtotal", () => {
    expect(couponDiscountCents({ kind: "FIXED", value: 50_000, minSubtotalCents: 0, maxDiscountCents: null }, 30_000)).toBe(30_000);
  });

  it("returns zero below the minimum spend", () => {
    expect(couponDiscountCents({ kind: "FIXED", value: 10_000, minSubtotalCents: 80_000, maxDiscountCents: null }, 79_999)).toBe(0);
    expect(couponDiscountCents({ kind: "FIXED", value: 10_000, minSubtotalCents: 80_000, maxDiscountCents: null }, 80_000)).toBe(10_000);
  });

  it("returns zero for an empty visit", () => {
    expect(couponDiscountCents({ kind: "PERCENT", value: 20, minSubtotalCents: 0, maxDiscountCents: null }, 0)).toBe(0);
  });
});

describe("coupon codes", () => {
  it("normalises case and spaces", () => {
    expect(normalizeCouponCode("  navidad 15 ")).toBe("NAVIDAD15");
  });

  it("accepts only short letters, digits, dash and underscore", () => {
    expect(isValidCouponCode("NAVIDAD15")).toBe(true);
    expect(isValidCouponCode("BR-VIP_2027")).toBe(true);
    expect(isValidCouponCode("AB")).toBe(false);
    expect(isValidCouponCode("CON ESPACIO")).toBe(false);
  });

  it("labels coupons in Spanish", () => {
    expect(couponLabel({ kind: "PERCENT", value: 15, minSubtotalCents: 0, maxDiscountCents: null })).toBe("15% de descuento");
    expect(couponLabel({ kind: "FIXED", value: 20_000, minSubtotalCents: 0, maxDiscountCents: null })).toMatch(/200.*de descuento/);
  });
});
