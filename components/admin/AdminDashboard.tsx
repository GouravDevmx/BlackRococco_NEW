"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { adminApi, SESSION_EXPIRED_EVENT } from "./api";
import AdminAgenda from "./AdminAgenda";
import AdminCatalog from "./AdminCatalog";
import AdminCustomers from "./AdminCustomers";
import AdminGallery from "./AdminGallery";
import AdminHomePage from "./AdminHomePage";
import AdminMessages, { type MessageItem } from "./AdminMessages";
import AdminReviews from "./AdminReviews";
import AdminSettingsPanel from "./AdminSettings";
import AdminStaff from "./AdminStaff";
import AdminTeam from "./AdminTeam";
import type { Role } from "./types";

type Tab = "agenda" | "messages" | "services" | "gallery" | "home" | "reviews" | "team" | "customers" | "settings" | "staff";
const TAB_HASH: Record<Tab, string> = { agenda: "agenda", messages: "mensajes", services: "servicios", gallery: "galeria", home: "pagina-de-inicio", reviews: "resenas", team: "equipo", customers: "clientes", settings: "configuracion", staff: "personal" };
const roleLabels: Record<Role, string> = { OWNER: "Propietaria", MANAGER: "Gerencia", RECEPTIONIST: "Recepción", TECHNICIAN: "Especialista" };

export default function AdminDashboard({
  user,
  today,
  timezone,
  locale,
  currency,
  salonName,
}: {
  user: { name: string; email: string; role: Role };
  today: string;
  timezone: string;
  locale: string;
  currency: string;
  salonName: string;
}) {
  const [tab, setTabState] = useState<Tab>("agenda");
  const canManage = user.role === "OWNER" || user.role === "MANAGER";
  const canMessage = user.role !== "TECHNICIAN";
  // A visit to open in the Agenda (from Mensajes or Clientes), on its own day.
  const [focus, setFocus] = useState<{ id: string; startAt: string } | null>(null);
  const [waiting, setWaiting] = useState(0);
  // 1.18: reviews waiting for the salon to publish them.
  const [pendingReviews, setPendingReviews] = useState(0);
  // Tapping the section you are in reloads it fresh (for example the Agenda after a client cancels online).
  const [reload, setReload] = useState(0);
  // An open panel outlives its 12-hour session: say so once and stop asking the server.
  const [expired, setExpired] = useState(false);
  // 1.20 (GS): the section lives in the address (#mensajes…), so reloading or going back keeps it.
  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    const hash = next === "agenda" ? "" : `#${TAB_HASH[next]}`;
    if (window.location.hash !== hash) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${hash}`);
  }, []);
  useEffect(() => {
    const fromHash = () => {
      const wanted = (Object.keys(TAB_HASH) as Tab[]).find((key) => `#${TAB_HASH[key]}` === window.location.hash);
      if (wanted) setTabState(wanted);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  /** The logo and the name go back to the panel's start: today's agenda, fresh. */
  const goHome = () => { if (tab === "agenda") setReload((value) => value + 1); setTab("agenda"); window.scrollTo({ top: 0 }); };

  useEffect(() => {
    const onExpired = () => setExpired(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);
  const countMessages = useCallback(async () => {
    if (!canMessage || expired) return;
    try {
      setWaiting((await adminApi<{ items: MessageItem[] }>("/api/admin/notifications")).items.length);
    } catch {
      // the count is a convenience; the section itself shows any error
    }
  }, [canMessage, expired]);
  useEffect(() => {
    if (!canManage || expired) return;
    adminApi<{ pending: number }>("/api/admin/reviews").then((data) => setPendingReviews(data.pending)).catch(() => undefined);
  }, [canManage, expired]);
  useEffect(() => {
    const first = window.setTimeout(() => void countMessages(), 0);
    const timer = window.setInterval(() => void countMessages(), 60_000);
    // Coming back to a tab left open refreshes the count right away (and finds an ended session).
    const onVisible = () => { if (document.visibilityState === "visible") void countMessages(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [countMessages]);
  const openAppointment = useCallback((item: { appointmentId: string | null; startAt: string }) => {
    if (!item.appointmentId) return;
    setFocus({ id: item.appointmentId, startAt: item.startAt });
    setTab("agenda");
  }, [setTab]);
  const tabs: { id: Tab; label: string; visible: boolean }[] = [
    { id: "agenda", label: "Agenda", visible: true },
    { id: "messages", label: "Mensajes", visible: canMessage },
    { id: "services", label: "Servicios", visible: canManage },
    { id: "gallery", label: "Galería", visible: canManage },
    { id: "home", label: "Página de inicio", visible: canManage },
    { id: "reviews", label: "Reseñas", visible: canManage },
    { id: "team", label: "Equipo", visible: canManage },
    { id: "customers", label: "Clientes", visible: user.role !== "TECHNICIAN" },
    { id: "settings", label: "Configuración", visible: canManage },
    { id: "staff", label: "Personal", visible: user.role === "OWNER" },
  ];

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/admin/login");
  }

  return (
    <main className="admin-app">
      <aside className="admin-sidebar">
        <button type="button" className="admin-brand" onClick={goHome}><span>BR</span><div><strong>{salonName}</strong><small>Panel de operación<span className="sr-only">, ir a la agenda de hoy</span></small></div></button>
        <nav className="admin-tabs" aria-label="Secciones del panel">
          {tabs.filter((item) => item.visible).map((item) => (
            <button type="button" key={item.id} className={tab === item.id ? "active" : ""} onClick={() => { if (item.id === tab) setReload((value) => value + 1); setTab(item.id); if (item.id === "messages") void countMessages(); }}>
              {item.label}{item.id === "messages" && waiting ? <span className="count-badge" aria-label={`${waiting} por enviar`}>{waiting}</span> : null}
              {item.id === "reviews" && pendingReviews ? <span className="count-badge" aria-label={`${pendingReviews} por revisar`}>{pendingReviews}</span> : null}
            </button>
          ))}
        </nav>
        <div className="admin-user"><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div><div><strong>{user.name}</strong><small>{roleLabels[user.role]}</small></div></div>
        <div className="admin-sidebar-actions"><Link href="/" className="button ghost small" target="_blank" rel="noreferrer">Ver sitio público</Link><Link href="/admin/change-password" className="button ghost small">Cambiar contraseña</Link><button className="button danger-ghost small" type="button" onClick={logout}>Cerrar sesión</button></div>
      </aside>
      <section className="admin-main">
        <h1 className="sr-only">{tabs.find((item) => item.id === tab)?.label || "Panel"} · {salonName}</h1>
        <header className="admin-mobile-header"><button type="button" className="admin-mobile-home" onClick={goHome}><span>BR</span><strong>{salonName}<span className="sr-only">, ir a la agenda de hoy</span></strong></button><select aria-label="Sección del panel" value={tab} onChange={(event) => setTab(event.target.value as Tab)}>{tabs.filter((item) => item.visible).map((item) => <option value={item.id} key={item.id}>{item.label}{item.id === "messages" && waiting ? ` (${waiting})` : ""}{item.id === "reviews" && pendingReviews ? ` (${pendingReviews})` : ""}</option>)}</select></header>
        {expired ? (
          <div className="session-ended" role="alert">
            <p><strong>Tu sesión terminó.</strong> Por seguridad dura 12 horas. Entra de nuevo para ver la agenda al día y guardar cambios.</p>
            <a className="button small" href="/admin/login">Entrar de nuevo</a>
          </div>
        ) : null}
        {tab === "agenda" ? <AdminAgenda key={reload} today={today} timezone={timezone} locale={locale} currency={currency} role={user.role} focus={focus} onFocused={() => setFocus(null)} onMessagesChanged={countMessages} /> : null}
        {tab === "messages" && canMessage ? <AdminMessages key={reload} locale={locale} timezone={timezone} today={today} onOpenAppointment={openAppointment} onCount={setWaiting} /> : null}
        {tab === "services" && canManage ? <AdminCatalog locale={locale} currency={currency} /> : null}
        {tab === "gallery" && canManage ? <AdminGallery /> : null}
        {tab === "home" && canManage ? <AdminHomePage /> : null}
        {tab === "reviews" && canManage ? <AdminReviews key={reload} locale={locale} timezone={timezone} onCount={setPendingReviews} /> : null}
        {tab === "team" && canManage ? <AdminTeam locale={locale} timezone={timezone} /> : null}
        {tab === "customers" && user.role !== "TECHNICIAN" ? <AdminCustomers locale={locale} timezone={timezone} currency={currency} /> : null}
        {tab === "settings" && canManage ? <AdminSettingsPanel /> : null}
        {tab === "staff" && user.role === "OWNER" ? <AdminStaff /> : null}
      </section>
    </main>
  );
}
