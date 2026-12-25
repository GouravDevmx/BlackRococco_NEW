import { describe, expect, it } from "vitest";
import { AdminApiError } from "../components/admin/api";
import { userMessage } from "../lib/user-message";

describe("userMessage: what the client reads after a failed request", () => {
  const fallback = "No pudimos cargar tu cita.";

  it("shows the server's own Spanish message as written", () => {
    expect(userMessage(new Error("Ese horario acaba de ocuparse. Selecciona otro."), fallback)).toBe("Ese horario acaba de ocuparse. Selecciona otro.");
  });

  it("shows staff-screen errors that carry the server's message", () => {
    expect(userMessage(new AdminApiError("Falta configurar CLOUDINARY_CLOUD_NAME para subir fotos.", "UPLOADS_UNCONFIGURED"), fallback)).toContain("CLOUDINARY");
  });

  it("never shows a browser's English network or parsing error", () => {
    expect(userMessage(new TypeError("Failed to fetch"), fallback)).toBe(fallback); // Chrome
    expect(userMessage(new TypeError("Load failed"), fallback)).toBe(fallback); // Safari
    expect(userMessage(new TypeError("NetworkError when attempting to fetch resource."), fallback)).toBe(fallback); // Firefox
    expect(userMessage(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), fallback)).toBe(fallback);
    expect(userMessage(new DOMException("The user aborted a request.", "AbortError"), fallback)).toBe(fallback);
  });

  it("falls back for empty messages and non-errors", () => {
    expect(userMessage(new Error("   "), fallback)).toBe(fallback);
    expect(userMessage("boom", fallback)).toBe(fallback);
    expect(userMessage(undefined, fallback)).toBe(fallback);
  });
});
