import { describe, expect, it } from "vitest";
import { AppError } from "../lib/errors";
import {
  allowedNextStatuses,
  assertCustomerCancellationAllowed,
  assertStatusTransition,
  canCustomerCancel,
} from "../lib/status-policy";

describe("appointment status policy", () => {
  it("permits only the configured operational sequence", () => {
    expect(allowedNextStatuses("CONFIRMED", "RECEPTIONIST")).toEqual([
      "CHECKED_IN",
      "CANCELLED",
      "NO_SHOW",
    ]);
    expect(allowedNextStatuses("CONFIRMED", "TECHNICIAN")).toEqual(["CHECKED_IN"]);
    expect(() => assertStatusTransition("COMPLETED", "PENDING", "OWNER")).toThrow(AppError);
  });

  it("allows customer cancellation only while pending/confirmed and before cutoff", () => {
    const now = new Date("2026-08-12T12:00:00.000Z");
    expect(canCustomerCancel("CONFIRMED", new Date("2026-08-12T18:00:00.000Z"), 4, now)).toBe(true);
    expect(canCustomerCancel("CONFIRMED", new Date("2026-08-12T15:00:00.000Z"), 4, now)).toBe(false);
    expect(canCustomerCancel("IN_SERVICE", new Date("2026-08-13T18:00:00.000Z"), 4, now)).toBe(false);
    expect(() =>
      assertCustomerCancellationAllowed(
        "IN_SERVICE",
        new Date("2026-08-13T18:00:00.000Z"),
        4,
        now,
      ),
    ).toThrow(AppError);
  });
});
