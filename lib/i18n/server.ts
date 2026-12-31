import { headers } from "next/headers";
import { isLang, LANG_HEADER, type Lang } from "./index";

/** The language of the page being rendered (set by the proxy for /en paths). */
export async function currentLang(): Promise<Lang> {
  try {
    const value = (await headers()).get(LANG_HEADER);
    return isLang(value) ? value : "es";
  } catch {
    return "es";
  }
}

/**
 * The language of the visitor calling an API route: the page she is on (1.25; the browser sends its
 * address with every call to the same site) or, without it, the last page she saw (cookie set by the proxy).
 */
export function requestLang(request: Request): Lang {
  try {
    const from = new URL(request.headers.get("referer") || "");
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host;
    if (from.host === host) return from.pathname === "/en" || from.pathname.startsWith("/en/") ? "en" : "es";
  } catch {
    // No page address: use the cookie.
  }
  const match = /(?:^|;\s*)br_lang=(es|en)(?:;|$)/.exec(request.headers.get("cookie") || "");
  return match?.[1] === "en" ? "en" : "es";
}
