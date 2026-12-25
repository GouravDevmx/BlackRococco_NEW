import { describe, expect, it } from "vitest";
import { AppError } from "../lib/errors";
import { assertStrongPassword } from "../lib/passwords";

describe("staff password policy", () => {
  it("accepts a long mixed password", () => {
    expect(() => assertStrongPassword("A-strong-pass9!")).not.toThrow();
  });

  it("rejects weak passwords", () => {
    expect(() => assertStrongPassword("password")).toThrow(AppError);
  });
});
