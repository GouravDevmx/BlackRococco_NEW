import { NextResponse, type NextRequest } from "next/server";
import { isTestSite } from "@/lib/stage";

/**
 * 1.20: English pages live under /en. /en/servicios is served by the same page as /servicios,
 * with the x-site-lang header telling it to speak English. The header is always set here, so a
 * visitor cannot choose it by sending their own.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const headers = new Headers(request.headers);
  const english = pathname === "/en" || pathname.startsWith("/en/");
  const lang = english ? "en" : "es";
  headers.set("x-site-lang", lang);
  let response: NextResponse;
  if (english) {
    const url = request.nextUrl.clone();
    url.pathname = pathname === "/en" ? "/" : pathname.slice(3);
    response = NextResponse.rewrite(url, { request: { headers } });
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  if (isTestSite()) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  // The language of the last page seen, so the booking API can answer and write messages in it.
  // Admin pages do not change it, nor pages the browser only loads ahead of a possible tap (1.25).
  const ahead = request.headers.has("next-router-prefetch") || /prefetch/i.test(request.headers.get("sec-purpose") || request.headers.get("purpose") || "");
  if (!ahead && !pathname.startsWith("/admin") && request.cookies.get(LANG_COOKIE)?.value !== lang) {
    response.cookies.set(LANG_COOKIE, lang, { path: "/", sameSite: "lax", httpOnly: true, secure: request.nextUrl.protocol === "https:", maxAge: 60 * 60 * 24 * 180 });
  }
  return response;
}

const LANG_COOKIE = "br_lang";

export const config = {
  // Pages only: not the API, Next's own files, pictures (/scene), icons, share images, robots or the sitemap.
  matcher: ["/((?!api/|_next/|scene/|favicon|icon|apple-icon|opengraph-image|robots.txt|sitemap.xml).*)"],
};
