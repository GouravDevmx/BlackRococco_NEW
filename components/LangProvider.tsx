"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import { errorText, intlLocale, localePath, pick, tr, type Lang, type Vars } from "@/lib/i18n";

const LangContext = createContext<Lang>("es");

/** 1.20: the page's language for client components (set once in the layout). */
export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}

/** t("Reservar cita") → "Book now" on English pages. */
export function useT() {
  const lang = useLang();
  return useCallback((es: string, vars?: Vars) => tr(lang, es, vars), [lang]);
}

/** Helpers bound to the page's language: links, names with an English version, dates, errors. */
export function useI18n() {
  const lang = useLang();
  // The same functions on every render (they change only with the language), so they are safe
  // in effect dependencies.
  return useMemo(() => ({
    lang,
    t: (es: string, vars?: Vars) => tr(lang, es, vars),
    lp: (path: string) => localePath(lang, path),
    pick: (es: string, english?: string | null) => pick(lang, es, english),
    locale: intlLocale(lang),
    err: (code: string | undefined, fallback: string) => errorText(lang, code, fallback),
  }), [lang]);
}
