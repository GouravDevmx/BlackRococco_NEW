import { describe, expect, it } from "vitest";
import { formatMoney } from "../lib/format-money";
import { couponLabel } from "../lib/coupons/math";

describe("formatMoney", () => {
  it("never rounds a price with cents", () => {
    expect(formatMoney(45050)).toBe("$450.50");
    expect(formatMoney(38250)).toBe("$382.50");
    expect(formatMoney(5)).toBe("$0.05");
  });
  it("drops decimals only for whole amounts", () => {
    expect(formatMoney(45000)).toBe("$450");
    expect(formatMoney(0)).toBe("$0");
  });
  it("is used for fixed coupon labels", () => {
    expect(couponLabel({ kind: "FIXED", value: 12550, minSubtotalCents: 0, maxDiscountCents: null })).toBe("$125.50 de descuento");
  });
});

describe("BR-05 exact amounts and the supported currency model", () => {
  it("renders $450, $450.01 and $450.50 exactly, and free as $0", async () => {
    const { formatMoney } = await import("../lib/format-money");
    expect(formatMoney(45000)).toBe("$450");
    expect(formatMoney(45001)).toBe("$450.01");
    expect(formatMoney(45050)).toBe("$450.50");
    expect(formatMoney(0)).toBe("$0");
  });

  it("follows the configured locale and currency", async () => {
    const { formatMoney } = await import("../lib/format-money");
    expect(formatMoney(45050, "en-US", "USD")).toBe("$450.50");
    expect(formatMoney(45050, "es-ES", "EUR").replace(/\s/g, " ")).toBe("450,50 €");
  });

  it("accepts only currencies with two decimals; others fall back to MXN", async () => {
    const { isSupportedCurrency } = await import("../lib/format-money");
    const { normalizeCurrency } = await import("../lib/salon-config");
    expect(isSupportedCurrency("MXN")).toBe(true);
    expect(isSupportedCurrency("USD")).toBe(true);
    expect(isSupportedCurrency("JPY")).toBe(false);
    expect(isSupportedCurrency("KWD")).toBe(false);
    expect(isSupportedCurrency("ZZZ")).toBe(false);
    expect(normalizeCurrency("jpy")).toBe("MXN");
    expect(normalizeCurrency("usd")).toBe("USD");
  });
});
