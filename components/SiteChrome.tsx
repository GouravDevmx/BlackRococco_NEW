"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { whatsappLink } from "@/lib/contact";

const NAV = [
  { href: "/#servicios", label: "Servicios", match: "/#servicios" },
  { href: "/appointment", label: "Mi cita", match: "/appointment" },
];
const ACCOUNT = { href: "/customer", label: "Mi cuenta", match: "/customer" };

function Wordmark({ name, light = false }: { name: string; light?: boolean }) {
  return (
    <Link className={`wordmark ${light ? "light" : ""}`} href="/" aria-label={`${name}, inicio`}>
      <strong>{name}</strong>
      <small>Nail Atelier</small>
    </Link>
  );
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.03 1.02-1.03 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.28-.2-.57-.35M12.05 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.22-3.74.99 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.33.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.16-3.48-8.41" />
    </svg>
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
}: {
  children: React.ReactNode;
  salonName: string;
  whatsapp?: string | null;
  phone?: string | null;
  address?: string | null;
  instagram?: string;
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
          <Link className="button large" href="/booking" onClick={() => chooseFromMenu("/booking")}>Reserva tu experiencia</Link>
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
              <h3>Estudio</h3>
              <Link href="/#servicios">Servicios</Link>
              <Link href="/booking">Reservar</Link>
              <Link href="/#preguntas">Preguntas frecuentes</Link>
            </div>
            <div>
              <h3>Tu cita</h3>
              <Link href="/appointment">Consultar o cancelar</Link>
              {accountsReady ? <Link href="/customer">Mi cuenta</Link> : null}
            </div>
            <div>
              <h3>Contacto</h3>
              {address && !/pendiente/i.test(address) ? <p>{address}</p> : <p>Guadalajara, Jalisco</p>}
              {phone ? <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a> : null}
              {waLink ? <a href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
              {instagram ? <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a> : null}
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {year} {salonName}. Guadalajara, México.</span>
            <span>Tus datos se usan solo para gestionar tu cita. · <Link href="/admin/login">Acceso del equipo</Link></span>
          </div>
        </div>
      </footer>

      {showBookBar ? (
        <div className="mobile-book-bar" inert={menuOpen}>
          <Link className="button" href="/booking">Reservar cita</Link>
          {waLink ? (
            <a className="mobile-book-wa" href={waLink} target="_blank" rel="noreferrer" aria-label="Escríbenos por WhatsApp">
              <WhatsAppIcon />
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Not on booking, account or appointment pages: a floating button there sits on top of
          form text and controls on a phone. Those pages offer WhatsApp inline instead. */}
      {waLink && showBookBar ? (
        <a inert={menuOpen} className={`whatsapp-fab ${showBookBar ? "has-bar" : ""}`} href={waLink} target="_blank" rel="noreferrer" aria-label="Escríbenos por WhatsApp">
          <WhatsAppIcon />
        </a>
      ) : null}
    </>
  );
}
