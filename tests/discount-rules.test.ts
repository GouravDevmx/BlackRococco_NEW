import { describe, expect, it } from "vitest";
import { discountCents, isYearlyDate, yearlyMatch, yearlyWindow, type DiscountLine, type DiscountRule } from "../lib/discount-rules";
import { repriced } from "../lib/booking/discounts";

const percent = (value: number, more: Partial<DiscountRule> = {}): DiscountRule => ({ mode: "PERCENT", percent: value, amountCents: 0, serviceIds: [], bundles: true, ...more });
const fixed = (cents: number, more: Partial<DiscountRule> = {}): DiscountRule => ({ mode: "FIXED", percent: 0, amountCents: cents, serviceIds: [], bundles: true, ...more });
const line = (serviceId: string, priceCents: number, more: Partial<DiscountLine> = {}): DiscountLine => ({ serviceId, inBundle: false, priceCents, extras: [], ...more });

describe("how much a discount takes off", () => {
  it("rounds a percentage to whole pesos", () => {
    expect(discountCents(percent(15), [line("a", 35000)])).toBe(5300);
    expect(discountCents(percent(10), [line("a", 45000), line("b", 48000)])).toBe(9300);
  });
  it("never goes below zero, and 100 % is everything", () => {
    expect(discountCents(fixed(50000), [line("a", 35000)])).toBe(35000);
    expect(discountCents(percent(100), [line("a", 45050)])).toBe(45050);
    expect(discountCents(percent(15), [])).toBe(0);
    expect(discountCents(percent(15), [line("a", 0)])).toBe(0);
  });
  it("counts only its services and their own extras, not a drink for the whole visit", () => {
    const visit = [line("gel", 35000, { extras: [{ priceCents: 10000 }, { priceCents: 6000, wholeVisit: true }] }), line("acrylic", 75000)];
    expect(discountCents(percent(10, { serviceIds: ["gel"] }), visit)).toBe(4500);
    expect(discountCents(percent(10), visit)).toBe(12600);
    expect(discountCents(percent(10, { serviceIds: ["other"] }), visit)).toBe(0);
  });
  it("leaves packages out when the rule says so", () => {
    const visit = [line("a", 40000, { inBundle: true }), line("b", 35000)];
    expect(discountCents(percent(10, { bundles: false }), visit)).toBe(3500);
    expect(discountCents(percent(10, { bundles: false }), [visit[0]])).toBe(0);
    expect(discountCents(percent(10), visit)).toBe(7500);
  });
});

describe("birthdays and anniversaries", () => {
  it("covers the day, the week around it or its month", () => {
    expect(yearlyMatch(3, 14, "DAY", "2027-03-14")).toMatchObject({ period: "2027" });
    expect(yearlyMatch(3, 14, "DAY", "2027-03-15")).toBeNull();
    expect(yearlyMatch(3, 14, "WEEK", "2027-03-17")).toMatchObject({ period: "2027", from: "2027-03-11", until: "2027-03-17" });
    expect(yearlyMatch(3, 14, "WEEK", "2027-03-18")).toBeNull();
    expect(yearlyMatch(3, 14, "MONTH", "2027-03-31")).toMatchObject({ from: "2027-03-01", until: "2027-03-31" });
  });
  it("counts the week around New Year for the right year", () => {
    expect(yearlyMatch(1, 1, "WEEK", "2026-12-30")).toMatchObject({ period: "2027" });
    expect(yearlyMatch(1, 1, "WEEK", "2027-01-03")).toMatchObject({ period: "2027" });
    expect(yearlyMatch(12, 31, "WEEK", "2027-01-02")).toMatchObject({ period: "2026" });
  });
  it("moves 29 February to the 28th in ordinary years", () => {
    expect(yearlyWindow(2, 29, "DAY", 2027)).toEqual({ from: "2027-02-28", until: "2027-02-28" });
    expect(yearlyWindow(2, 29, "DAY", 2028)).toEqual({ from: "2028-02-29", until: "2028-02-29" });
    expect(isYearlyDate(2, 30)).toBe(false);
    expect(isYearlyDate(null, 3)).toBe(false);
  });
});

describe("a visit whose services change", () => {
  const item = (serviceId: string, cents: number) => ({ serviceId, bookedBundleName: null, bookedPriceCents: cents, extras: [] });
  it("recalculates with the same rule, or lets the discount go when nothing it covers is left", () => {
    const current = { discountCents: 8500, discountRule: percent(10, { serviceIds: ["a", "b"] }) };
    expect(repriced(current, [item("a", 45000), item("c", 20000)])).toMatchObject({ total: 60500, columns: { discountCents: 4500 } });
    expect(repriced(current, [item("c", 20000)])).toMatchObject({ total: 20000, columns: { discountCents: 0, customerDiscountId: null } });
    expect(repriced({ discountCents: 0, discountRule: null }, [item("c", 20000)])).toMatchObject({ total: 20000, columns: {} });
  });
});
