"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import WhatsAppButton from "@/components/WhatsAppButton";
import { bookingMessage, displayPhone, telHref, whatsappLink } from "@/lib/contact";
import { otherLangPath, stripLang } from "@/lib/i18n";
import { useI18n } from "@/components/LangProvider";
import { MotionLayer } from "@/components/motion";

// 1.20 (GS): "Inicio" is a link of its own, so every page has an obvious way home.
// 1.21 (GS): only the key pages in the main menu, next to the "Reservar" button. "Mi cita" and
// "Mi cuenta" stay in the footer and, smaller, under the buttons of the phone menu.
const NAV = [
  { href: "/", label: "Inicio", match: "/" },
  { href: "/servicios", label: "Servicios", match: "/servicios" },
  { href: "/galeria", label: "Galería", match: "/galeria" },
];
const MY_VISIT = { href: "/appointment", label: "Mi cita", match: "/appointment" };
const ACCOUNT = { href: "/customer", label: "Mi cuenta", match: "/customer" };

/** 1.20: Español ↔ English, to the same page in the other language. */
function LanguageSwitch({ pathname, className = "" }: { pathname: string; className?: string }) {
  const { lang } = useI18n();
  const target = otherLangPath(pathname);
  const english = lang !== "en";
  return (
    // The spoken name ("EN, English") contains what is visible: "EN" on the phone bar, "English" elsewhere.
    <a className={`lang-switch ${className}`} href={target} hrefLang={english ? "en" : "es"} lang={english ? "en" : "es"} aria-label={english ? "EN, English" : "ES, Español"} title={english ? "Read this page in English" : "Ver esta página en español"}>
      <span className="lang-switch-code">{english ? "EN" : "ES"}</span><span className="lang-switch-name">{english ? "English" : "Español"}</span>
    </a>
  );
}

function Wordmark({ name, light = false }: { name: string; light?: boolean }) {
  const { t, lp } = useI18n();
  return (
    <Link className={`wordmark ${light ? "light" : ""}`} href={lp("/")} aria-label={t("{name} Nail Atelier, inicio", { name })}>
      <strong>{name}</strong>
      <small>Nail Atelier</small>
    </Link>
  );
}

export default function SiteChrome({
  children,
  salonName,
  whatsapp,
  phone,
  address,
  instagram,
  accountsReady,
  announcement = null,
}: {
  children: React.ReactNode;
  /** 1.19: the salon's announcement line, already checked against its end date. */
  announcement?: { text: string; link: string | null } | null;
  salonName: string;
  whatsapp?: string | null;
  phone?: string | null;
  address?: string | null;
  instagram?: string | null;
  /** "Mi cuenta" appears only once client sign-in codes can be delivered. */
  accountsReady: boolean;
}) {
  const fullPath = usePathname();
  // The page without the /en prefix: what the rules below compare against.
  const pathname = stripLang(fullPath);
  const { t, lp, lang } = useI18n();
  const personal = accountsReady ? [MY_VISIT, ACCOUNT] : [MY_VISIT];
  // The menu remembers which page it was opened on, so navigating closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const menuOpen = openedOn === pathname;
  const setMenuOpen = (open: boolean | ((current: boolean) => boolean)) => {
    const next = typeof open === "function" ? open(menuOpen) : open;
    setOpenedOn(next ? pathname : null);
  };
  const isAdmin = pathname.startsWith("/admin");
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // While the menu is open: lock page scroll, keep keyboard focus inside the
  // menu (the rest of the page is also inert), Escape closes it and returns
  // focus to the menu button.
  useEffect(() => {
    if (!menuOpen) return;
    document.body.style.overflow = "hidden";
    const focusables = () => [
      toggleRef.current,
      ...Array.from(menuRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []),
    ].filter((element): element is HTMLElement => Boolean(element));
    focusables()[1]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenedOn(null);
        toggleRef.current?.focus();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const nextIndex = event.shiftKey
        ? (index <= 0 ? items.length - 1 : index - 1)
        : (index === -1 || index === items.length - 1 ? 0 : index + 1);
      event.preventDefault();
      items[nextIndex].focus();
    };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = ""; window.removeEventListener("keydown", onKey); };
  }, [menuOpen]);

  // Growing past the phone breakpoint closes the menu, so desktop never keeps
  // an invisible overlay, a scroll lock or inert content.
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia("(min-width: 861px)");
    const onChange = () => { if (desktop.matches) setOpenedOn(null); };
    onChange();
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, [menuOpen]);

  // After choosing a page in the menu, move focus to the new page's heading
  // (or to the section for a link like /#preguntas), not back to the top bar.
  const focusAfterNavigation = useRef<string | null>(null);
  useEffect(() => {
    const target = focusAfterNavigation.current;
    if (!target) return;
    const [path, hash] = target.split("#");
    if (stripLang(path || "/") !== pathname) return;
    focusAfterNavigation.current = null;
    const frame = window.requestAnimationFrame(() => {
      const element = (hash && document.getElementById(hash)) || document.querySelector<HTMLElement>("main h1, main");
      if (!element) return;
      if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
      element.focus({ preventScroll: !hash });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, openedOn]);
  const chooseFromMenu = (href: string) => {
    focusAfterNavigation.current = href;
    setOpenedOn(null);
  };

  // Gentle fade-in for sections marked .reveal. Content stays visible without JS.
  useEffect(() => {
    if (isAdmin) return;
    document.documentElement.classList.add("js");
    const items = Array.from(document.querySelectorAll<HTMLElement>(".reveal:not(.is-visible)"));
    if (!("IntersectionObserver" in window)) { items.forEach((item) => item.classList.add("is-visible")); return; }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add("is-visible"); observer.unobserve(entry.target); }
      }
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [pathname, isAdmin]);

  // 1.27: on phones the first screen already has "Reservar cita"; the bottom bar joins once that
  // button scrolls away, so the same button never shows twice.
  const [heroButton, setHeroButton] = useState(true);
  useEffect(() => {
    const button = pathname === "/" ? document.querySelector(".hm-hero-actions .button") : null;
    if (!button || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setHeroButton(entry.isIntersecting), { rootMargin: "-64px 0px 0px 0px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [pathname]);

  // 1.29: on the home page the photo runs to the top edge, under a clear bar that darkens once she scrolls.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (isAdmin) return <>{children}</>;

  const waLink = whatsappLink(whatsapp, bookingMessage(lang));
  // Pages that already have their own booking button or form skip the sticky bar.
  const showBookBar = !["/booking", "/customer", "/appointment"].some((path) => pathname.startsWith(path));
  const current = (match: string) => ((match === "/" ? pathname === "/" : pathname.startsWith(match)) ? "page" : undefined);
  const year = new Date().getFullYear();

  return (
    // "site" carries the public colors (1.21); the admin panel keeps its own.
    <div className="site">
      {announcement && !isAdmin ? (
        <p className="site-announcement">
          {announcement.link ? (
            <a href={announcement.link} {...(/^https:/.test(announcement.link) ? { target: "_blank", rel: "noreferrer" } : {})}>{announcement.text}</a>
          ) : announcement.text}
        </p>
      ) : null}
      <MotionLayer path={fullPath} />
      <header className={`site-header ${pathname === "/" && !scrolled && !menuOpen ? "over-photo" : ""}`}>
        <div className="container nav-inner">
          <div className="nav-brand" inert={menuOpen}><Wordmark name={salonName} /></div>
          <nav className="site-nav" aria-label={t("Navegación principal")} inert={menuOpen}>
            {NAV.map((item) => <Link key={item.href} href={lp(item.href)} aria-current={current(item.match)}>{t(item.label)}</Link>)}
            <LanguageSwitch pathname={fullPath} />
            <Link className="button small" href={lp("/booking")}>{t("Reservar")}</Link>
          </nav>
          <LanguageSwitch pathname={fullPath} className="lang-switch-bar" />
          <button
            ref={toggleRef}
            className="menu-toggle"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? t("Cerrar menú") : t("Abrir menú")}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span /><span /><span />
          </button>
        </div>
      </header>

      <div id="mobile-menu" ref={menuRef} className={`mobile-menu ${menuOpen ? "open" : ""}`} hidden={!menuOpen}>
        <nav aria-label={t("Menú móvil")}>
          {NAV.map((item) => <Link key={item.href} href={lp(item.href)} aria-current={current(item.match)} onClick={() => chooseFromMenu(lp(item.href))}>{t(item.label)}</Link>)}
        </nav>
        <div className="action-row">
          <Link className="button large" href={lp("/booking")} onClick={() => chooseFromMenu(lp("/booking"))}>{t("Reservar cita")}</Link>
          {waLink ? <a className="button secondary large" href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
        </div>
        <div className="mobile-menu-personal">
          {personal.map((item) => <Link key={item.href} href={lp(item.href)} aria-current={current(item.match)} onClick={() => chooseFromMenu(lp(item.href))}>{t(item.label)}</Link>)}
        </div>
      </div>

      <div className="page-content" inert={menuOpen}>{children}</div>

      <footer className={`site-footer ${showBookBar ? "has-bar" : ""}`} inert={menuOpen}>
        <div className="container">
          <div className="footer-grid">
            <div>
              <Wordmark name={salonName} light />
              <p>{t("Manicura rusa y diseño de uñas en Guadalajara. Atención con cita, sin prisas.")}</p>
              <Link className="button light small footer-cta" href={lp("/booking")}>{t("Reservar cita")}</Link>
            </div>
            <div>
              <h2 className="footer-heading">{t("Estudio")}</h2>
              <Link href={lp("/")}>{t("Inicio")}</Link>
              <Link href={lp("/servicios")}>{t("Servicios y precios")}</Link>
              <Link href={lp("/galeria")}>{t("Galería")}</Link>
              <Link href={lp("/#preguntas")}>{t("Preguntas frecuentes")}</Link>
              <Link href={lp("/guias")}>{t("Guías")}</Link>
            </div>
            <div>
              <h2 className="footer-heading">{t("Tu cita")}</h2>
              <Link href={lp("/booking")}>{t("Reservar")}</Link>
              <Link href={lp("/appointment")}>{t("Consultar o cancelar")}</Link>
              {accountsReady ? <Link href="/customer">{t("Mi cuenta")}</Link> : null}
              <LanguageSwitch pathname={fullPath} className="lang-switch-footer" />
            </div>
            <div>
              <h2 className="footer-heading">{t("Contacto")}</h2>
              {address && !/pendiente/i.test(address) ? <p>{address}</p> : <p>Guadalajara, Jalisco</p>}
              {phone && telHref(phone) ? <a href={telHref(phone)!}>{displayPhone(phone)}</a> : null}
              {waLink ? <a href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
              {instagram ? <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a> : null}
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {year} {salonName}. Guadalajara, {t("México")}.</span>
            <span>{t("Tus datos se usan solo para gestionar tu cita.")}</span>
          </div>
        </div>
      </footer>

      {showBookBar ? (
        <nav className={`mobile-book-bar ${pathname === "/" && heroButton ? "away" : ""}`} aria-label={t("Reservar")} inert={menuOpen}>
          <Link className="button" href={lp("/booking")}>{t("Reservar cita")}</Link>
          <WhatsAppButton whatsapp={whatsapp} salonName={salonName} className="in-bar" />
        </nav>
      ) : null}

      {/* On phones the booking bar carries the WhatsApp button; booking, appointment and account pages show it in the page. */}
      <WhatsAppButton whatsapp={whatsapp} salonName={salonName} className={`floating ${showBookBar ? "has-bar" : "quiet"}`} inert={menuOpen} />
    </div>
  );
}
