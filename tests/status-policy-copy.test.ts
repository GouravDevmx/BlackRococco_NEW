import { describe, expect, it } from "vitest";
import { assertStatusTransition } from "../lib/status-policy";

describe("status change refusals read in Spanish", () => {
  it("names both states the way the agenda does, never the internal codes", () => {
    try {
      assertStatusTransition("CONFIRMED", "COMPLETED", "OWNER");
      throw new Error("expected a refusal");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toBe("No se puede pasar una cita de “Confirmada” a “Completada”.");
      expect(message).not.toMatch(/[A-Z]{4,}_?[A-Z]*/);
    }
  });

  it("allowed steps pass", () => {
    expect(() => assertStatusTransition("CONFIRMED", "CHECKED_IN", "RECEPTIONIST")).not.toThrow();
    expect(() => assertStatusTransition("CHECKED_IN", "IN_SERVICE", "TECHNICIAN")).not.toThrow();
  });
});
