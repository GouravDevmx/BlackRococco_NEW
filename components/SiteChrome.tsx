"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import WhatsAppButton from "@/components/WhatsAppButton";
import { displayPhone, telHref, whatsappLink } from "@/lib/contact";

const NAV = [
  { href: "/#servicios", label: "Servicios", match: "/#servicios" },
  { href: "/galeria", label: "Galería", match: "/galeria" },
  { href: "/appointment", label: "Mi cita", match: "/appointment" },
];
const ACCOUNT = { href: "/customer", label: "Mi cuenta", match: "/customer" };

function Wordmark({ name, light = false }: { name: string; light?: boolean }) {
  return (
    <Link className={`wordmark ${light ? "light" : ""}`} href="/" aria-label={`${name} Nail Atelier, inicio`}>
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
  const pathname = usePathname();
  const nav = accountsReady ? [...NAV, ACCOUNT] : NAV;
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
    if ((path || "/") !== pathname) return;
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

  if (isAdmin) return <>{children}</>;

  const waLink = whatsappLink(whatsapp);
  // Pages that already have their own booking button or form skip the sticky bar.
  const showBookBar = !["/booking", "/customer", "/appointment"].some((path) => pathname.startsWith(path));
  const current = (match: string) => (match !== "/#servicios" && pathname.startsWith(match) ? "page" : undefined);
  const year = new Date().getFullYear();

  return (
    <>
      {announcement && !isAdmin ? (
        <p className="site-announcement">
          {announcement.link ? (
            <a href={announcement.link} {...(/^https:/.test(announcement.link) ? { target: "_blank", rel: "noreferrer" } : {})}>{announcement.text}</a>
          ) : announcement.text}
        </p>
      ) : null}
      <header className="site-header">
        <div className="container nav-inner">
          <div className="nav-brand" inert={menuOpen}><Wordmark name={salonName} /></div>
          <nav className="site-nav" aria-label="Navegación principal" inert={menuOpen}>
            {nav.map((item) => <Link key={item.href} href={item.href} aria-current={current(item.match)}>{item.label}</Link>)}
            <Link className="button small" href="/booking">Reservar</Link>
          </nav>
          <button
            ref={toggleRef}
            className="menu-toggle"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? "Cerrar menú" : "Abrir menú"}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span /><span /><span />
          </button>
        </div>
      </header>

      <div id="mobile-menu" ref={menuRef} className={`mobile-menu ${menuOpen ? "open" : ""}`} hidden={!menuOpen}>
        <nav aria-label="Menú móvil">
          {nav.map((item) => <Link key={item.href} href={item.href} onClick={() => chooseFromMenu(item.href)}>{item.label}</Link>)}
        </nav>
        <div className="action-row">
          <Link className="button large" href="/booking" onClick={() => chooseFromMenu("/booking")}>Reservar cita</Link>
          {waLink ? <a className="button secondary large" href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
        </div>
      </div>

      <div className="page-content" inert={menuOpen}>{children}</div>

      <footer className={`site-footer ${showBookBar ? "has-bar" : ""}`} inert={menuOpen}>
        <div className="container">
          <div className="footer-grid">
            <div>
              <Wordmark name={salonName} light />
              <p>Manicura rusa y diseño de uñas en Guadalajara. Atención con cita, una clienta a la vez.</p>
              <Link className="button light small footer-cta" href="/booking">Reservar cita</Link>
            </div>
            <div>
              <h2 className="footer-heading">Estudio</h2>
              <Link href="/servicios">Servicios y precios</Link>
              <Link href="/galeria">Galería</Link>
              <Link href="/booking">Reservar</Link>
              <Link href="/#preguntas">Preguntas frecuentes</Link>
              <Link href="/guias">Guías</Link>
            </div>
            <div>
              <h2 className="footer-heading">Tu cita</h2>
              <Link href="/appointment">Consultar o cancelar</Link>
              {accountsReady ? <Link href="/customer">Mi cuenta</Link> : null}
            </div>
            <div>
              <h2 className="footer-heading">Contacto</h2>
              {address && !/pendiente/i.test(address) ? <p>{address}</p> : <p>Guadalajara, Jalisco</p>}
              {phone && telHref(phone) ? <a href={telHref(phone)!}>{displayPhone(phone)}</a> : null}
              {waLink ? <a href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
              {instagram ? <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a> : null}
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {year} {salonName}. Guadalajara, México.</span>
            <span>Tus datos se usan solo para gestionar tu cita.</span>
          </div>
        </div>
      </footer>

      {showBookBar ? (
        <nav className="mobile-book-bar" aria-label="Reservar" inert={menuOpen}>
          <Link className="button" href="/booking">Reservar cita</Link>
          <WhatsAppButton whatsapp={whatsapp} salonName={salonName} className="in-bar" />
        </nav>
      ) : null}

      {/* On phones the booking bar carries the WhatsApp button; booking, appointment and account pages show it in the page. */}
      <WhatsAppButton whatsapp={whatsapp} salonName={salonName} className={`floating ${showBookBar ? "has-bar" : "quiet"}`} inert={menuOpen} />
    </>
  );
}
