import { en } from "./en";

/**
 * 1.20 (GS, 28 Dec 18:21): the client side in Spanish and English. Spanish stays the source
 * text in the code; `tr` looks the Spanish sentence up in the English dictionary (./en.ts).
 * English pages live under /en (the proxy rewrites /en/... to the same page with the language
 * set), so search engines see two real sites and people can share an English link.
 * A missing English entry falls back to the Spanish text; tests/i18n.test.ts fails if any text
 * the code passes to `tr`/`t` has no English entry.
 */
export type Lang = "es" | "en";
export const LANG_HEADER = "x-site-lang";

export function isLang(value: unknown): value is Lang {
  return value === "es" || value === "en";
}

/** "/servicios" → "/en/servicios" in English; "/" → "/en". Links that are not paths stay as they are. */
export function localePath(lang: Lang, path: string) {
  if (lang !== "en" || !path.startsWith("/") || path.startsWith("//")) return path;
  if (path.startsWith("/en/") || path === "/en") return path;
  if (/^\/(admin|api)(\/|$)/.test(path)) return path;
  return path === "/" ? "/en" : path.startsWith("/#") || path.startsWith("/?") ? `/en${path.slice(1)}` : `/en${path}`;
}

/** The same page in the other language: "/en/servicios" ↔ "/servicios". */
export function otherLangPath(pathname: string) {
  if (pathname === "/en") return "/";
  if (pathname.startsWith("/en/")) return pathname.slice(3);
  return pathname === "/" ? "/en" : `/en${pathname}`;
}

/** The path without the /en prefix (what the router serves). */
export function stripLang(pathname: string) {
  return pathname === "/en" ? "/" : pathname.startsWith("/en/") ? pathname.slice(3) : pathname;
}

export type Vars = Record<string, string | number>;

function fill(text: string, vars?: Vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match)) : text;
}

/** Spanish text in, the text in `lang` out ({name} placeholders filled in both). */
export function tr(lang: Lang, es: string, vars?: Vars) {
  return fill(lang === "en" ? en[es] ?? es : es, vars);
}

/** A value with an optional English version (menu names, the salon's own texts). */
export function pick(lang: Lang, es: string, english?: string | null) {
  return lang === "en" && english?.trim() ? english.trim() : es;
}

/** Locale for dates and numbers. */
export function intlLocale(lang: Lang) {
  return lang === "en" ? "en-US" : "es-MX";
}

/** Error messages from the server come in Spanish with a code; English pages show the code's text. */
export function errorText(lang: Lang, code: string | undefined, fallback: string) {
  if (lang !== "en" || !code) return fallback;
  return en[`error:${code}`] ?? fallback;
}

/** Canonical link and the hreflang pair for a page path ("/servicios"). */
export function pageAlternates(lang: Lang, path: string) {
  return {
    canonical: localePath(lang, path),
    languages: { "es-MX": path, en: localePath("en", path), "x-default": path },
  };
}
