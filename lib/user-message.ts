/**
 * Text that is safe to show in the interface after a failed request.
 * Errors raised by our own code carry the server's Spanish message and are shown as written.
 * Errors raised by the browser are not: a dropped connection is a TypeError ("Failed to fetch",
 * "Load failed"), a broken response a SyntaxError, a cancelled one an AbortError, all in
 * English. Those get the Spanish fallback instead.
 */
const BROWSER_ERRORS = new Set(["TypeError", "SyntaxError", "RangeError", "ReferenceError", "AbortError", "TimeoutError", "NetworkError"]);

export function userMessage(reason: unknown, fallback: string): string {
  if (!(reason instanceof Error) || BROWSER_ERRORS.has(reason.name)) return fallback;
  if (typeof DOMException !== "undefined" && reason instanceof DOMException) return fallback;
  return reason.message.trim() ? reason.message : fallback;
}
