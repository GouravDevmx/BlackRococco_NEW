/**
 * The public address of the app (for links in messages, payment returns, structured data).
 *
 * Read at run time, never baked in at build time: Next.js inlines `process.env.NEXT_PUBLIC_*`
 * during the build, and a Docker build on Railway does not see service variables, so the
 * live app would otherwise keep whatever (nothing) the build saw.
 *
 * Order: APP_URL, then NEXT_PUBLIC_APP_URL (older installs), then the domain Railway
 * assigns (RAILWAY_PUBLIC_DOMAIN), so a fresh Railway deploy works without setting it.
 */
import { AppError } from "./errors";

function runtimeEnv(name: string): string | undefined {
  // Dynamic key on purpose: a literal `process.env.NAME` could be inlined by the bundler.
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

export function appUrlSource(): "APP_URL" | "NEXT_PUBLIC_APP_URL" | "RAILWAY_PUBLIC_DOMAIN" | null {
  if (runtimeEnv("APP_URL")) return "APP_URL";
  if (runtimeEnv(["NEXT", "PUBLIC", "APP", "URL"].join("_"))) return "NEXT_PUBLIC_APP_URL";
  if (runtimeEnv("RAILWAY_PUBLIC_DOMAIN")) return "RAILWAY_PUBLIC_DOMAIN";
  return null;
}

/** The configured address as written (no trailing slash), or null when none is set. */
export function configuredAppUrl(): string | null {
  const source = appUrlSource();
  if (!source) return null;
  if (source === "RAILWAY_PUBLIC_DOMAIN") {
    const domain = runtimeEnv("RAILWAY_PUBLIC_DOMAIN")!.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${domain}`;
  }
  const value = source === "APP_URL" ? runtimeEnv("APP_URL")! : runtimeEnv(["NEXT", "PUBLIC", "APP", "URL"].join("_"))!;
  return value.replace(/\/+$/, "");
}

/** The origin (scheme://host[:port]) of the configured address. Throws a clear error when missing or invalid. */
export function appOrigin(options: { requireHttpsInProduction?: boolean } = {}): string {
  const value = configuredAppUrl();
  if (!value) throw new AppError("Falta la dirección pública de la app (APP_URL).", 500, "APP_URL_REQUIRED");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError("La dirección pública de la app (APP_URL) no es válida.", 500, "INVALID_APP_URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new AppError("La dirección pública de la app (APP_URL) no es válida.", 500, "INVALID_APP_URL");
  if (options.requireHttpsInProduction && process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new AppError("La dirección pública de la app (APP_URL) debe usar https.", 500, "INVALID_APP_URL");
  }
  return url.origin;
}
