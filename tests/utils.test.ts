import { describe, expect, it } from "vitest";
import { bookingReference, money } from "../lib/utils";

describe("general utilities", () => {
  it("creates high-entropy, date-prefixed booking references", () => {
    const first = bookingReference(new Date("2026-08-12T18:00:00.000Z"));
    const second = bookingReference(new Date("2026-08-12T18:00:00.000Z"));
    expect(first).toMatch(/^BR-20260812-[A-F0-9]{10}$/);
    expect(second).toMatch(/^BR-20260812-[A-F0-9]{10}$/);
    expect(first).not.toBe(second);
  });

  it("formats prices from integer cents", () => {
    expect(money(45_000, "es-MX", "MXN")).toContain("450");
  });
});
