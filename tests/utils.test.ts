import { describe, expect, it } from "vitest";
import { bookingReference, money, normalizeReference } from "../lib/utils";

describe("general utilities", () => {
  it("creates high-entropy, date-prefixed booking references", () => {
    const first = bookingReference();
    const second = bookingReference();
    expect(first).toMatch(/^BR-[2-79ACDEFGHJKMNPQRTUVWXY]{5}$/);
    expect(second).toMatch(/^BR-[2-79ACDEFGHJKMNPQRTUVWXY]{5}$/);
    expect(first).not.toBe(second);
  });

  it("formats prices from integer cents", () => {
    expect(money(45_000, "es-MX", "MXN")).toContain("450");
  });
});

describe("the code a client types", () => {
  it.each([
    ["BR-7K4M2", "BR-7K4M2"],
    [" br 7k4m2 ", "BR-7K4M2"],
    ["7k4m2", "BR-7K4M2"],
    ["br-20261231-549425218f", "BR-20261231-549425218F"],
    ["20261231 549425218F", "BR-20261231-549425218F"],
    ["BR-LEGACY-0001", "BR-LEGACY-0001"],
  ])("%s is %s", (typed, stored) => expect(normalizeReference(typed)).toBe(stored));
});
