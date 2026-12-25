"use client";

import { useCallback, useMemo, useState } from "react";
import { useLoadOnce } from "@/lib/use-load";
import { adminApi, money } from "./api";
import type { AdminService } from "./types";
import { userMessage } from "@/lib/user-message";

type OfferService = { serviceId: string; quantity: number; service: { id: string; name: string } };
type Offer = {
  id: string;
  type: "PACKAGE" | "MEMBERSHIP";
  name: string;
  description: string | null;
  priceCents: number;
  validDays: number;
  billingIntervalMonths: number | null;
  discountPercent: number;
  loyaltyBonusPoints: number;
  active: boolean;
  services: OfferService[];
  _count?: { customerPlans: number };
};
type Customer = { id: string; name: string; phone: string; email: string | null };
type CustomerPlan = {
  id: string;
  status: "ACTIVE" | "PAUSED" | "EXPIRED" | "CANCELLED";
  startsAt: string;
  expiresAt: string | null;
  autoRenew: boolean;
  customer: Customer;
  offerPlan: Offer;
  credits: { serviceId: string; totalUses: number; remainingUses: number; service: { name: string } }[];
};
type OfferDraft = {
  type: "PACKAGE" | "MEMBERSHIP";
  name: string;
  description: string;
  price: string;
  validDays: string;
  billingIntervalMonths: string;
  discountPercent: string;
  loyaltyBonusPoints: string;
  active: boolean;
  services: Record<string, string>;
};

const emptyDraft: OfferDraft = {
  type: "PACKAGE",
  name: "",
  description: "",
  price: "",
  validDays: "90",
  billingIntervalMonths: "1",
  discountPercent: "0",
  loyaltyBonusPoints: "0",
  active: true,
  services: {},
};

function draftFromOffer(offer: Offer): OfferDraft {
  return {
    type: offer.type,
    name: offer.name,
    description: offer.description || "",
    price: String(offer.priceCents / 100),
    validDays: String(offer.validDays),
    billingIntervalMonths: String(offer.billingIntervalMonths || 1),
    discountPercent: String(offer.discountPercent),
    loyaltyBonusPoints: String(offer.loyaltyBonusPoints),
    active: offer.active,
    services: Object.fromEntries(offer.services.map((item) => [item.serviceId, String(item.quantity)])),
  };
}

export default function AdminBenefits({ locale, currency }: { locale: string; currency: string }) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [plans, setPlans] = useState<CustomerPlan[]>([]);
  const [draft, setDraft] = useState<OfferDraft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [offerPlanId, setOfferPlanId] = useState("");
  const [loyaltyPoints, setLoyaltyPoints] = useState("");
  const [loyaltyNote, setLoyaltyNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [offerData, serviceData, customerData, planData] = await Promise.all([
        adminApi<{ offers: Offer[] }>("/api/admin/offers"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
        adminApi<{ customers: Customer[] }>("/api/admin/customers?pageSize=100"),
        adminApi<{ plans: CustomerPlan[] }>("/api/admin/customer-plans"),
      ]);
      setOffers(offerData.offers);
      setServices(serviceData.services);
      setCustomers(customerData.customers);
      setPlans(planData.plans);
      if (!customerId && customerData.customers[0]) setCustomerId(customerData.customers[0].id);
      if (!offerPlanId && offerData.offers.find((item) => item.active)) {
        setOfferPlanId(offerData.offers.find((item) => item.active)?.id || "");
      }
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los beneficios."));
    }
  }, [customerId, offerPlanId]);

  // Initial load only; subsequent actions invoke load explicitly.
  useLoadOnce(load);

  const applicableServices = useMemo(() => services.filter((item) => item.active), [services]);

  function resetDraft() {
    setDraft(emptyDraft);
    setEditingId(null);
  }

  async function saveOffer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        type: draft.type,
        name: draft.name,
        description: draft.description,
        priceCents: Math.round(Number(draft.price) * 100),
        validDays: Number(draft.validDays),
        billingIntervalMonths: draft.type === "MEMBERSHIP" ? Number(draft.billingIntervalMonths) : null,
        discountPercent: Number(draft.discountPercent),
        loyaltyBonusPoints: Number(draft.loyaltyBonusPoints),
        active: draft.active,
        services: applicableServices
          .map((service) => ({ serviceId: service.id, quantity: Number(draft.services[service.id] || 0) }))
          .filter((item) => draft.type === "MEMBERSHIP" || item.quantity > 0),
      };
      await adminApi("/api/admin/offers", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...payload } : payload),
      });
      setNotice(editingId ? "Plan actualizado." : "Plan creado.");
      resetDraft();
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el plan."));
    } finally {
      setBusy(false);
    }
  }

  async function archiveOffer(id: string) {
    if (!window.confirm("¿Archivar este plan? Los planes ya asignados conservarán su historial.")) return;
    try {
      await adminApi("/api/admin/offers", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setNotice("Plan archivado.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo archivar el plan."));
    }
  }

  async function assignPlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await adminApi("/api/admin/customer-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, offerPlanId, autoRenew: false }),
      });
      setNotice("Plan asignado a la clienta.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo asignar el plan."));
    } finally {
      setBusy(false);
    }
  }

  async function updateCustomerPlan(plan: CustomerPlan, status: CustomerPlan["status"]) {
    try {
      await adminApi("/api/admin/customer-plans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: plan.id, status, autoRenew: plan.autoRenew }),
      });
      setNotice("Estado del plan actualizado.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo actualizar el plan."));
    }
  }

  async function adjustLoyalty(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await adminApi("/api/admin/loyalty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, points: Number(loyaltyPoints), note: loyaltyNote }),
      });
      setLoyaltyPoints("");
      setLoyaltyNote("");
      setNotice("Saldo de lealtad ajustado.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron ajustar los puntos."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Paquetes, membresías y lealtad</h2><p>Crea beneficios, asígnalos a clientas y registra ajustes auditados.</p></div></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}

      <form className="panel form-stack" onSubmit={saveOffer}>
        <div className="panel-title"><div><h3>{editingId ? "Editar plan" : "Nuevo plan"}</h3><p>Los paquetes consumen usos; las membresías aplican descuento.</p></div>{editingId ? <button type="button" className="button ghost" onClick={resetDraft}>Cancelar</button> : null}</div>
        <div className="field-grid three-columns">
          <label>Tipo<select value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as OfferDraft["type"] })}><option value="PACKAGE">Paquete</option><option value="MEMBERSHIP">Membresía</option></select></label>
          <label>Nombre<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>Precio<input type="number" min={0} step="0.01" required value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} /></label>
          <label>Vigencia (días)<input type="number" min={1} max={3650} required value={draft.validDays} onChange={(event) => setDraft({ ...draft, validDays: event.target.value })} /></label>
          {draft.type === "MEMBERSHIP" ? <label>Frecuencia (meses)<input type="number" min={1} max={36} value={draft.billingIntervalMonths} onChange={(event) => setDraft({ ...draft, billingIntervalMonths: event.target.value })} /></label> : null}
          {draft.type === "MEMBERSHIP" ? <label>Descuento (%)<input type="number" min={0} max={100} value={draft.discountPercent} onChange={(event) => setDraft({ ...draft, discountPercent: event.target.value })} /></label> : null}
          <label>Bono de puntos<input type="number" min={0} value={draft.loyaltyBonusPoints} onChange={(event) => setDraft({ ...draft, loyaltyBonusPoints: event.target.value })} /></label>
          <label className="span-three">Descripción<textarea rows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        </div>
        <div className="benefit-service-grid">
          {applicableServices.map((service) => (
            <label key={service.id}>
              <span>{service.name}</span>
              {draft.type === "PACKAGE" ? (
                <input type="number" min={0} max={1000} value={draft.services[service.id] || "0"} onChange={(event) => setDraft({ ...draft, services: { ...draft.services, [service.id]: event.target.value } })} aria-label={`Usos de ${service.name}`} />
              ) : (
                <input type="checkbox" checked={Object.prototype.hasOwnProperty.call(draft.services, service.id)} onChange={(event) => {
                  const next = { ...draft.services };
                  if (event.target.checked) next[service.id] = "0";
                  else delete next[service.id];
                  setDraft({ ...draft, services: next });
                }} aria-label={`Aplicar membresía a ${service.name}`} />
              )}
            </label>
          ))}
        </div>
        <label className="checkbox-line"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Disponible para asignar</label>
        <button className="button" disabled={busy}>{busy ? "Guardando…" : editingId ? "Guardar cambios" : "Crear plan"}</button>
      </form>

      <div className="admin-card-grid">
        {offers.map((offer) => (
          <article className={`panel catalog-card ${offer.active ? "" : "inactive"}`} key={offer.id}>
            <div className="panel-title"><div><span className="eyebrow">{offer.type === "PACKAGE" ? "Paquete" : "Membresía"}</span><h3>{offer.name}</h3></div><span className={`status ${offer.active ? "status-confirmed" : "status-cancelled"}`}>{offer.active ? "Activo" : "Archivado"}</span></div>
            <p>{offer.description || "Sin descripción"}</p>
            <div className="metric-row"><div><small>Precio</small><strong>{money(offer.priceCents, locale, currency)}</strong></div><div><small>Vigencia</small><strong>{offer.validDays} días</strong></div><div><small>Asignados</small><strong>{offer._count?.customerPlans || 0}</strong></div></div>
            <p className="muted">{offer.type === "PACKAGE" ? offer.services.map((item) => `${item.quantity}× ${item.service.name}`).join(" · ") || "Sin créditos" : `${offer.discountPercent}% de descuento${offer.services.length ? ` en ${offer.services.map((item) => item.service.name).join(", ")}` : " en todos los servicios"}`}</p>
            <div className="action-row"><button type="button" className="button secondary" onClick={() => { setEditingId(offer.id); setDraft(draftFromOffer(offer)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button>{offer.active ? <button type="button" className="button danger-ghost" onClick={() => void archiveOffer(offer.id)}>Archivar</button> : null}</div>
          </article>
        ))}
      </div>

      <div className="report-columns">
        <form className="panel form-stack" onSubmit={assignPlan}>
          <h3>Asignar plan</h3>
          <label>Clienta<select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name} · {customer.phone}</option>)}</select></label>
          <label>Plan<select value={offerPlanId} onChange={(event) => setOfferPlanId(event.target.value)} required>{offers.filter((offer) => offer.active).map((offer) => <option value={offer.id} key={offer.id}>{offer.name} · {money(offer.priceCents, locale, currency)}</option>)}</select></label>
          <button className="button" disabled={busy || !customerId || !offerPlanId}>Asignar</button>
        </form>
        <form className="panel form-stack" onSubmit={adjustLoyalty}>
          <h3>Ajustar puntos</h3>
          <label>Clienta<select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name} · {customer.phone}</option>)}</select></label>
          <label>Puntos<input type="number" required value={loyaltyPoints} onChange={(event) => setLoyaltyPoints(event.target.value)} placeholder="Usa negativo para descontar" /></label>
          <label>Motivo<input required minLength={3} maxLength={300} value={loyaltyNote} onChange={(event) => setLoyaltyNote(event.target.value)} /></label>
          <button className="button" disabled={busy || !customerId}>Registrar ajuste</button>
        </form>
      </div>

      <section className="panel form-stack">
        <h3>Planes asignados</h3>
        {plans.length ? (
          <div className="table-wrap"><table><thead><tr><th>Clienta</th><th>Plan</th><th>Vence</th><th>Créditos</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{plans.map((plan) => <tr key={plan.id}><td>{plan.customer.name}</td><td>{plan.offerPlan.name}</td><td>{plan.expiresAt ? new Date(plan.expiresAt).toLocaleDateString(locale) : "Sin vencimiento"}</td><td>{plan.credits.length ? plan.credits.map((credit) => `${credit.service.name}: ${credit.remainingUses}/${credit.totalUses}`).join(" · ") : "Descuento"}</td><td>{plan.status}</td><td><select value={plan.status} onChange={(event) => void updateCustomerPlan(plan, event.target.value as CustomerPlan["status"])}><option value="ACTIVE">Activo</option><option value="PAUSED">Pausado</option><option value="EXPIRED">Vencido</option><option value="CANCELLED">Cancelado</option></select></td></tr>)}</tbody></table></div>
        ) : <div className="empty-state compact"><strong>No hay planes asignados</strong></div>}
      </section>
    </div>
  );
}
