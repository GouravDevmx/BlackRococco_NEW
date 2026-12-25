import { describe, expect, it } from "vitest";
import { sessionRevoked, tokenIssuedAtMs } from "../lib/auth";

describe("session revocation", () => {
  const signed = Date.parse("2026-12-11T18:00:00.500Z");

  it("keeps a token signed after the last logout or password change", () => {
    expect(sessionRevoked(signed, new Date(signed - 1), null, undefined)).toBe(false);
  });

  it("kills a token signed before (or at) a logout or password change", () => {
    expect(sessionRevoked(signed, new Date(signed + 1))).toBe(true);
    expect(sessionRevoked(signed, null, new Date(signed))).toBe(true);
  });

  it("treats a token with no signing time as dead", () => {
    expect(sessionRevoked(undefined)).toBe(true);
  });

  it("prefers the millisecond claim and falls back to the standard one", () => {
    expect(tokenIssuedAtMs({ iat: 100, iat_ms: 100_250 })).toBe(100_250);
    expect(tokenIssuedAtMs({ iat: 100 })).toBe(100_000);
    expect(tokenIssuedAtMs({})).toBeUndefined();
  });
});
