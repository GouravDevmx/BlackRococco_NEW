import { describe, expect, it } from "vitest";
import { AppError } from "../lib/errors";
import { maskedPhone, normalizePhone } from "../lib/phone";

describe("Mexican phone normalization", () => {
  it.each([
    ["33 1234 5678", "+523312345678"],
    ["+52 33 1234 5678", "+523312345678"],
    ["0052 33 1234 5678", "+523312345678"],
    ["+52 1 33 1234 5678", "+523312345678"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizePhone(input).e164).toBe(expected);
  });

  it("rejects implausible values", () => {
    expect(() => normalizePhone("123")).toThrow(AppError);
  });

  it("masks all but the last four digits", () => {
    expect(maskedPhone("+523312345678")).toBe("•••• 5678");
  });
});
