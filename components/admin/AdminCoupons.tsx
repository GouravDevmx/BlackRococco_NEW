"use client";

import { formatMoney } from "@/lib/format-money";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "./api";
import { userMessage } from "@/lib/user-message";

type Coupon = {
  id: string;
  name: string;
  description: string | null;
  code: string | null;
  kind: "PERCENT" | "FIXED";
  value: number;
  minSubtotalCents: number;
  maxDiscountCents: number | null;
  validDays: number | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  trigger: "WELCOME" | "BIRTHDAY" | null;
  active: boolean;
  issued: number;
  used: number;
};
type Drink = { id: string; name: string; description: string | null; active: boolean; sortOrder: number; customers: number };
type Purpose = "WELCOME" | "BIRTHDAY" | "MANUAL" | "PROMO";

const PURPOSE: Record<Purpose, { label: string; help: string }> = {
  WELCOME: { label: "Bienvenida", help: "Se entrega automáticamente cuando una clienta crea su cuenta." },
  BIRTHDAY: { label: "Cumpleaños", help: "Se entrega cada año al inicio del mes de cumpleaños, con aviso por WhatsApp." },
  MANUAL: { label: "Regalo del estudio", help: "Lo entregas tú a una clienta desde la pestaña Clientes." },
  PROMO: { label: "Código promocional", help: "Un código que cualquiera puede escribir al reservar. Una vez por clienta." },
};

function purposeOf(coupon: Coupon): Purpose {
  if (coupon.trigger) return coupon.trigger;
  return coupon.code ? "PROMO" : "MANUAL";
}

export default function AdminCoupons({ locale, currency }: { locale: string; currency: string }) {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [drinks, setDrinks] = useState<Drink[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [purpose, setPurpose] = useState<Purpose>("WELCOME");
  const [form, setForm] = useState({ name: "", description: "", code: "", kind: "PERCENT" as "PERCENT" | "FIXED", value: "10", minSubtotal: "", maxDiscount: "", validDays: "60", endsAt: "", maxRedemptions: "" });
  const [drinkName, setDrinkName] = useState("");

  const money = (cents: number) => formatMoney(cents, locale, currency);

  const load = useCallback(async () => {
    try {
      const [couponData, drinkData] = await Promise.all([
        adminApi<{ coupons: Coupon[] }>("/api/admin/coupons"),
        adminApi<{ drinks: Drink[] }>("/api/admin/drinks"),
      ]);
      setCoupons(couponData.coupons);
      setDrinks(drinkData.drinks);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar la información."));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await action();
      setMessage(success);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "La operación no pudo completarse."));
    } finally {
      setBusy(false);
    }
  }

  function createCoupon(event: React.FormEvent) {
    event.preventDefault();
    const value = form.kind === "PERCENT" ? Number(form.value) : Math.round(Number(form.value) * 100);
    const body = {
      name: form.name,
      description: form.description || null,
      code: purpose === "PROMO" ? form.code : null,
      kind: form.kind,
      value,
      minSubtotalCents: form.minSubtotal ? Math.round(Number(form.minSubtotal) * 100) : 0,
      maxDiscountCents: form.kind === "PERCENT" && form.maxDiscount ? Math.round(Number(form.maxDiscount) * 100) : null,
      validDays: purpose === "PROMO" ? null : form.validDays ? Number(form.validDays) : null,
      endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59`).toISOString() : null,
      maxRedemptions: purpose === "PROMO" && form.maxRedemptions ? Number(form.maxRedemptions) : null,
      trigger: purpose === "WELCOME" || purpose === "BIRTHDAY" ? purpose : null,
    };
    void run(
      () => adminApi("/api/admin/coupons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      "Cupón creado.",
    ).then(() => setForm((current) => ({ ...current, name: "", description: "", code: "" })));
  }

  function toggleCoupon(coupon: Coupon) {
    void run(
      () => adminApi("/api/admin/coupons", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: coupon.id, active: !coupon.active }) }),
      coupon.active ? "Cupón pausado. Los cupones ya entregados siguen siendo válidos." : "Cupón activado.",
    );
  }

  function addDrink(event: React.FormEvent) {
    event.preventDefault();
    void run(
      () => adminApi("/api/admin/drinks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: drinkName, sortOrder: drinks.length }) }),
      "Bebida agregada al menú.",
    ).then(() => setDrinkName(""));
  }

  function toggleDrink(drink: Drink) {
    void run(
      () => adminApi("/api/admin/drinks", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: drink.id, active: !drink.active }) }),
      drink.active ? "Bebida oculta del menú." : "Bebida visible en el menú.",
    );
  }

  const activeTrigger = (trigger: "WELCOME" | "BIRTHDAY") => coupons.find((coupon) => coupon.trigger === trigger && coupon.active);

  return (
    <section className="admin-section">
      <div className="section-toolbar"><div><h2>Cupones y bebidas</h2><p>Regalos para tus clientas y el menú de bebidas que eligen en su perfil.</p></div></div>
      {message ? <div className="alert success">{message}<button type="button" onClick={() => setMessage("")}>×</button></div> : null}
      {error ? <div className="alert error">{error}<button type="button" onClick={() => setError("")}>×</button></div> : null}

      <div className="admin-card-grid">
        <form className="panel form-stack" onSubmit={createCoupon}>
          <h3>Nuevo cupón</h3>
          <fieldset className="layout-choice coupon-purpose">
            <legend>¿Para qué es?</legend>
            {(Object.keys(PURPOSE) as Purpose[]).map((key) => (
              <label key={key} className={purpose === key ? "selected" : ""}>
                <input type="radio" checked={purpose === key} onChange={() => setPurpose(key)} />
                <span><strong>{PURPOSE[key].label}</strong><small>{PURPOSE[key].help}</small></span>
              </label>
            ))}
          </fieldset>
          {(purpose === "WELCOME" || purpose === "BIRTHDAY") && activeTrigger(purpose) ? (
            <p className="notice notice-warm">Ya tienes activo “{activeTrigger(purpose)!.name}”. Se usará el más reciente.</p>
          ) : null}
          <label>Nombre que verá la clienta<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required minLength={2} maxLength={80} placeholder="Regalo de bienvenida" /></label>
          {purpose === "PROMO" ? (
            <label>Código<input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/\s/g, "") })} required minLength={3} maxLength={32} placeholder="NAVIDAD15" /></label>
          ) : null}
          <div className="field-grid two-columns">
            <label>Tipo
              <select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as "PERCENT" | "FIXED" })}>
                <option value="PERCENT">Porcentaje</option>
                <option value="FIXED">Monto fijo</option>
              </select>
            </label>
            <label>{form.kind === "PERCENT" ? "Porcentaje (%)" : `Monto (${currency})`}
              <input type="number" min={1} max={form.kind === "PERCENT" ? 100 : 100000} step={1} value={form.value} onChange={(event) => setForm({ ...form, value: event.target.value })} required />
            </label>
            <label>Compra mínima (opcional)<input type="number" min={0} step={1} value={form.minSubtotal} onChange={(event) => setForm({ ...form, minSubtotal: event.target.value })} placeholder="0" /></label>
            {form.kind === "PERCENT" ? <label>Descuento máximo (opcional)<input type="number" min={1} step={1} value={form.maxDiscount} onChange={(event) => setForm({ ...form, maxDiscount: event.target.value })} /></label> : null}
            {purpose !== "PROMO" ? <label>Días para usarlo<input type="number" min={1} max={730} value={form.validDays} onChange={(event) => setForm({ ...form, validDays: event.target.value })} /></label> : null}
            {purpose === "PROMO" ? <label>Usos totales (opcional)<input type="number" min={1} value={form.maxRedemptions} onChange={(event) => setForm({ ...form, maxRedemptions: event.target.value })} /></label> : null}
            <label>Válido hasta (opcional)<input type="date" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></label>
          </div>
          <label>Descripción (opcional)<input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={200} placeholder="Válido en cualquier servicio" /></label>
          <button className="button" disabled={busy}>Crear cupón</button>
        </form>

        <div className="panel form-stack">
          <h3>Menú de bebidas</h3>
          <p className="muted">Tus clientas eligen su bebida en su perfil y el equipo la ve en la agenda.</p>
          <form className="promo-row" onSubmit={addDrink}>
            <label>Nueva bebida<input value={drinkName} onChange={(event) => setDrinkName(event.target.value)} required minLength={2} maxLength={60} placeholder="Café americano" /></label>
            <button className="button small" disabled={busy}>Agregar</button>
          </form>
          <div className="panel-list">
            {drinks.map((drink) => (
              <div className={`list-row ${drink.active ? "" : "inactive"}`} key={drink.id}>
                <span><strong>{drink.name}</strong><small>{drink.customers} clientas la prefieren</small></span>
                <button type="button" className="button ghost small" disabled={busy} onClick={() => toggleDrink(drink)}>{drink.active ? "Ocultar" : "Mostrar"}</button>
              </div>
            ))}
            {!drinks.length ? <div className="empty-state compact"><span>Agrega tu primera bebida: café, té, agua mineral, prosecco…</span></div> : null}
          </div>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Cupón</th><th>Tipo</th><th>Descuento</th><th>Entregados</th><th>Usados</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {coupons.map((coupon) => (
              <tr key={coupon.id} className={coupon.active ? "" : "inactive"}>
                <td><strong>{coupon.name}</strong>{coupon.code ? <span className="table-note">Código {coupon.code}</span> : null}</td>
                <td>{PURPOSE[purposeOf(coupon)].label}</td>
                <td>{coupon.kind === "PERCENT" ? `${coupon.value}%` : money(coupon.value)}{coupon.minSubtotalCents ? <span className="table-note">desde {money(coupon.minSubtotalCents)}</span> : null}</td>
                <td>{coupon.issued}</td>
                <td>{coupon.used}{coupon.maxRedemptions ? ` / ${coupon.maxRedemptions}` : ""}</td>
                <td><span className={`status ${coupon.active ? "status-confirmed" : "status-cancelled"}`}>{coupon.active ? "Activo" : "Pausado"}</span></td>
                <td><button type="button" className="button ghost small" disabled={busy} onClick={() => toggleCoupon(coupon)}>{coupon.active ? "Pausar" : "Activar"}</button></td>
              </tr>
            ))}
            {!coupons.length ? <tr><td colSpan={7}><span className="muted">Aún no hay cupones. Empieza con uno de bienvenida.</span></td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
