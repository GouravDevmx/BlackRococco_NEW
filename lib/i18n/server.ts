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

/** The language of the visitor calling an API route: the last page she saw (cookie set by the proxy). */
export function requestLang(request: Request): Lang {
  const match = /(?:^|;\s*)br_lang=(es|en)(?:;|$)/.exec(request.headers.get("cookie") || "");
  return match?.[1] === "en" ? "en" : "es";
}
