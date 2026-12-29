import { appOrigin, configuredAppUrl } from "@/lib/app-url";
import { randomUUID } from "node:crypto";
import { AppError, asAppError } from "./errors";
import { tr } from "./i18n";
import { cancellationWindow } from "./policy-copy";
import { requestLang } from "./i18n/server";

export async function readJson<T = unknown>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new AppError("El cuerpo de la solicitud no es JSON válido.", 400, "INVALID_JSON");
  }
}

export function jsonResponse(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  return Response.json(data, { ...init, headers });
}

function requestId(request?: Request): string {
  return request?.headers.get("x-request-id") || randomUUID();
}

/** The English text of a server error: from the dictionary, or built from its details when it has numbers in it. */
function englishMessage(error: AppError) {
  const cutoff = Number((error.details as { cutoffHours?: unknown } | undefined)?.cutoffHours);
  if (error.code === "CANCELLATION_CUTOFF" && Number.isFinite(cutoff)) {
    return `Online cancellation was ${cancellationWindow(cutoff, "en")}. To cancel or change your time now, contact the studio.`;
  }
  const longReview = /^Tu reseña puede tener hasta (\d+) caracteres\.$/.exec(error.message);
  if (longReview) return `Your review can be up to ${longReview[1]} characters.`;
  return tr("en", error.message);
}

function errorResponse(error: unknown, id: string = randomUUID(), english = false): Response {
  const appError = asAppError(error);
  if (appError.status >= 500) {
    console.error("API_ERROR", { requestId: id, code: appError.code, error });
  }
  return jsonResponse(
    {
      // 1.20: visitors on the English pages get the English text when there is one.
      error: english ? englishMessage(appError) : appError.message,
      code: appError.code,
      requestId: id,
      // Validation details are useful to clients, but upstream/network/database
      // diagnostics can contain credentials, provider payloads, or internal
      // topology. Keep those details in server logs only.
      ...(appError.details && appError.status < 500 ? { details: appError.details } : {}),
    },
    { status: appError.status },
  );
}

export async function apiHandler(
  request: Request,
  operation: (id: string) => Promise<Response>,
): Promise<Response> {
  const id = requestId(request);
  try {
    const response = await operation(id);
    response.headers.set("X-Request-Id", id);
    return response;
  } catch (error) {
    const response = errorResponse(error, id, requestLang(request) === "en" && !new URL(request.url).pathname.startsWith("/api/admin"));
    response.headers.set("X-Request-Id", id);
    return response;
  }
}

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

function forwardedOrigin(request: Request): string | null {
  // Railway, Vercel and most proxies terminate TLS and forward the public host.
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
  if (!host) return null;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  return `${proto}://${host}`;
}

export function assertSameOrigin(request: Request): void {
  // Browsers tag every request with Sec-Fetch-Site; a cross-site one is refused even
  // if an old browser or privacy extension stripped the Origin header.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new AppError("Solicitud rechazada.", 403, "INVALID_ORIGIN");
  }
  const origin = request.headers.get("origin");
  if (!origin) return;
  const allowed = new Set<string>();
  if (configuredAppUrl()) allowed.add(appOrigin());
  const proxied = forwardedOrigin(request);
  if (proxied) allowed.add(proxied);
  if (!allowed.size || allowed.has(origin)) return;
  throw new AppError("Solicitud rechazada.", 403, "INVALID_ORIGIN");
}
