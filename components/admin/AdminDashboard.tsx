"use client";

import Link from "next/link";
import { useState } from "react";
import AdminAgenda from "./AdminAgenda";
import AdminCatalog from "./AdminCatalog";
import AdminCustomers from "./AdminCustomers";
import AdminGallery from "./AdminGallery";
import AdminMessages from "./AdminMessages";
import AdminSettingsPanel from "./AdminSettings";
import AdminStaff from "./AdminStaff";
import AdminTeam from "./AdminTeam";
import type { Role } from "./types";

type Tab = "agenda" | "services" | "gallery" | "team" | "customers" | "settings" | "staff";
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
  const [tab, setTab] = useState<Tab>("agenda");
  const canManage = user.role === "OWNER" || user.role === "MANAGER";
  const tabs: { id: Tab; label: string; visible: boolean }[] = [
    { id: "agenda", label: "Agenda", visible: true },
    { id: "services", label: "Servicios", visible: canManage },
    { id: "gallery", label: "Galería", visible: canManage },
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
        <Link href="/" className="admin-brand"><span>BR</span><div><strong>{salonName}</strong><small>Panel de operación</small></div></Link>
        <nav className="admin-tabs" aria-label="Secciones del panel">
          {tabs.filter((item) => item.visible).map((item) => (
            <button type="button" key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>{item.label}</button>
          ))}
        </nav>
        <div className="admin-user"><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div><div><strong>{user.name}</strong><small>{roleLabels[user.role]}</small></div></div>
        <div className="admin-sidebar-actions"><Link href="/" className="button ghost small">Ver sitio público</Link><Link href="/admin/change-password" className="button ghost small">Cambiar contraseña</Link><button className="button danger-ghost small" type="button" onClick={logout}>Cerrar sesión</button></div>
      </aside>
      <section className="admin-main">
        <h1 className="sr-only">{tabs.find((item) => item.id === tab)?.label || "Panel"} · {salonName}</h1>
        <header className="admin-mobile-header"><strong>{salonName}</strong><select aria-label="Sección del panel" value={tab} onChange={(event) => setTab(event.target.value as Tab)}>{tabs.filter((item) => item.visible).map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></header>
        {tab === "agenda" && user.role !== "TECHNICIAN" ? <AdminMessages locale={locale} timezone={timezone} /> : null}
        {tab === "agenda" ? <AdminAgenda today={today} timezone={timezone} locale={locale} currency={currency} role={user.role} /> : null}
        {tab === "services" && canManage ? <AdminCatalog locale={locale} currency={currency} /> : null}
        {tab === "gallery" && canManage ? <AdminGallery /> : null}
        {tab === "team" && canManage ? <AdminTeam locale={locale} timezone={timezone} /> : null}
        {tab === "customers" && user.role !== "TECHNICIAN" ? <AdminCustomers locale={locale} timezone={timezone} /> : null}
        {tab === "settings" && canManage ? <AdminSettingsPanel /> : null}
        {tab === "staff" && user.role === "OWNER" ? <AdminStaff /> : null}
      </section>
    </main>
  );
}
