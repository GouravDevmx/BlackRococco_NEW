"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import type { AdminAppointment, AdminCategory, AdminExtra, AdminService, AdminSettings, AdminTechnician, AvailabilityPlan, Role } from "./types";
import { localMinutes } from "./AgendaCalendar";
import { whatsappHref, type MessageItem } from "./AdminMessages";

type Found = { id: string; name: string; phone: string; appointmentCount: number; anticipoPaid?: boolean; lastAppointment: { bookedServiceName: string } | null };
type Deposit = "REQUEST" | "PAID" | "WAIVE";

const length = (total: number) => (total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ""}`);
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * A new visit in a few taps, for clients who write on WhatsApp or call: who (with her past
 * visits found by name or number), what (service chips by category), when (the free times of
 * that day, the tapped time first), and the deposit. Afterwards, one tap sends the confirmation by WhatsApp.
 */
export default function NewVisit({ services, technicians, today, timezone, locale, currency, role, initial, onClose, onCreated }: {
  services: AdminService[];
  technicians: AdminTechnician[];
  today: string;
  timezone: string;
  locale: string;
  currency: string;
  role: Role;
  initial: { date: string; minutes: number | null; technicianId: string | null };
  onClose: () => void;
  onCreated: (appointment: AdminAppointment) => void;
}) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [picked, setPicked] = useState<string>("");
  // 1.17: the client already left her anticipo, so this cita is confirmed without a new one.
  const [pickedAnticipo, setPickedAnticipo] = useState(false);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  // 1.15: the menu's extras, those ticked for each service, and those for the whole visit.
  const [extras, setExtras] = useState<AdminExtra[]>([]);
  const [extraPicks, setExtraPicks] = useState<Record<string, string[]>>({});
  const [visitExtraIds, setVisitExtraIds] = useState<string[]>([]);
  const [technicianId, setTechnicianId] = useState(initial.technicianId ?? "");
  const [date, setDate] = useState(initial.date < today ? today : initial.date);
  const [plans, setPlans] = useState<AvailabilityPlan[]>([]);
  const [planId, setPlanId] = useState("");
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [deposit, setDeposit] = useState<Deposit>("REQUEST");
  const [method, setMethod] = useState<"CASH" | "TRANSFER" | "CARD">("TRANSFER");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ appointment: AdminAppointment; message: MessageItem | null } | null>(null);
  const canPay = role !== "TECHNICIAN";

  const loadSetup = useCallback(async () => {
    try {
      const [main, current, menuExtras] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ settings: AdminSettings }>("/api/admin/settings"),
        adminApi<{ extras: AdminExtra[] }>("/api/admin/extras").catch(() => ({ extras: [] as AdminExtra[] })),
      ]);
      setCategories(main.categories); setSettings(current.settings); setExtras(menuExtras.extras.filter((extra) => extra.active));
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el menú."));
    }
  }, []);
  useLoad(loadSetup);

  // Past clients by name or number, so her details and history come along.
  useEffect(() => {
    if (!canPay) return;
    const query = (phone.replace(/\D/g, "").length >= 4 ? phone : name).trim();
    if (query.length < 3 || picked) { const clear = window.setTimeout(() => setFound([]), 0); return () => window.clearTimeout(clear); }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      adminApi<{ customers: Found[] }>(`/api/admin/customers?search=${encodeURIComponent(query)}&pageSize=10`, { signal: controller.signal })
        .then((data) => setFound(data.customers.slice(0, 4)))
        .catch(() => undefined);
    }, 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [name, phone, picked, canPay]);

  const digits = (value: string) => value.replace(/\D/g, "").slice(-10);
  const typedMatch = digits(phone).length === 10 ? found.find((customer) => digits(customer.phone) === digits(phone)) : undefined;
  const hasAnticipo = pickedAnticipo || Boolean(typedMatch?.anticipoPaid);

  const active = useMemo(() => services.filter((service) => service.active), [services]);
  const chosen = serviceIds.map((id) => active.find((service) => service.id === id)).filter((service): service is AdminService => Boolean(service));
  const firstCategory = chosen[0]?.categoryId;
  const offeredWith = (serviceId: string) => extras.filter((extra) => !extra.wholeVisit && extra.serviceIds.includes(serviceId));
  const visitWide = extras.filter((extra) => extra.wholeVisit);
  // Each service with its extras; the whole-visit ones ride on the first service.
  const extrasFor = (serviceId: string, index: number) => [
    ...(extraPicks[serviceId] ?? []).filter((id) => offeredWith(serviceId).some((extra) => extra.id === id)),
    ...(index === 0 ? visitExtraIds.filter((id) => visitWide.some((extra) => extra.id === id)) : []),
  ];
  const pickedExtras = serviceIds.flatMap((serviceId, index) => extrasFor(serviceId, index)).map((id) => extras.find((extra) => extra.id === id)).filter((extra): extra is AdminExtra => Boolean(extra));
  const requestKey = `${serviceIds.map((serviceId, index) => `${serviceId}:${extrasFor(serviceId, index).join("+")}`).join(",")}|${technicianId}|${date}`;

  useEffect(() => {
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      if (!serviceIds.length || !date) { setPlans([]); setPlanId(""); return; }
      setLoadingPlans(true); setPlanId("");
      adminApi<{ plans: AvailabilityPlan[] }>("/api/admin/availability", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          // The chosen specialist does the first category (for example Manos); others are assigned.
          services: serviceIds.map((serviceId, index) => {
            const service = active.find((item) => item.id === serviceId);
            const offers = technicians.find((item) => item.id === technicianId)?.services.some((item) => item.serviceId === serviceId);
            return { serviceId, extraIds: extrasFor(serviceId, index), technicianId: technicianId && service?.categoryId === firstCategory && offers ? technicianId : null };
          }),
        }),
      })
        .then((data) => {
          // With no preference, one time per start (the visit with fewest specialists).
          const best = new Map<string, AvailabilityPlan>();
          for (const plan of data.plans) {
            const people = new Set(plan.items.map((item) => item.technicianId)).size;
            const current = best.get(plan.startAt);
            if (!current || people < new Set(current.items.map((item) => item.technicianId)).size) best.set(plan.startAt, plan);
          }
          const list = [...best.values()].sort((a, b) => a.startAt.localeCompare(b.startAt));
          setPlans(list);
          // The time that was tapped in the calendar, if it is free.
          if (initial.minutes !== null && date === initial.date) {
            const match = list.find((plan) => localMinutes(plan.startAt, timezone) === initial.minutes);
            if (match) setPlanId(match.id);
          }
        })
        .catch((reason: unknown) => { if (!controller.signal.aborted) { setPlans([]); setError(userMessage(reason, "No se pudieron cargar los horarios.")); } })
        .finally(() => { if (!controller.signal.aborted) setLoadingPlans(false); });
    }, 0);
    return () => { controller.abort(); window.clearTimeout(start); };
    // requestKey stands for the services, specialist and day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  // 1.26: her best discount for this time, looked up once the number and the time are there.
  const [useDiscount, setUseDiscount] = useState(true);
  const [preview, setPreview] = useState<{ key: string; discount: { cents: number; label: string } | null; totalCents: number; depositCents: number } | null>(null);
  const plan = plans.find((item) => item.id === planId) ?? null;
  const previewKey = canPay && plan && phone.replace(/\D/g, "").length >= 10 ? `${phone.replace(/\D/g, "")}|${plan.id}|${requestKey}` : "";
  useEffect(() => {
    if (!previewKey || !plan) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      adminApi<{ discount: { cents: number; label: string } | null; totalCents: number; depositCents: number }>("/api/admin/discounts", {
        method: "PUT", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, items: plan.items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: item.technicianId, startAt: item.startAt, extraIds: item.extraIds ?? [] })) }),
      }).then((data) => setPreview({ key: previewKey, ...data })).catch(() => undefined); // the server applies it anyway when the visit is saved
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // previewKey stands for the number, the time and the services.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);
  const looked = preview?.key === previewKey && previewKey ? preview : null;
  const discount = looked?.discount ?? null;
  const depositAsked = plan ? (discount && useDiscount ? looked!.depositCents : plan.totalDepositCents) : 0;
  const depositRule = settings && settings.depositMode !== "NONE";
  const timeOf = (value: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
  const eligibleTechnicians = technicians.filter((technician) => technician.active && (!chosen.length || chosen.filter((service) => service.categoryId === firstCategory).every((service) => technician.services.some((item) => item.serviceId === service.id))));

  function toggle(id: string) {
    setError("");
    setServiceIds((current) => (current.includes(id) ? current.filter((value) => value !== id) : current.length >= 6 ? current : [...current, id]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!plan) { setError("Elige un horario."); return; }
    setSaving(true); setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: plan.items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: item.technicianId, startAt: item.startAt, extraIds: item.extraIds ?? [] })),
          name, phone, notes,
          deposit: canPay && depositRule && !hasAnticipo ? deposit : "REQUEST",
          ...(deposit === "PAID" && !hasAnticipo ? { paymentMethod: method } : {}),
          discount: useDiscount ? "auto" : "none",
        }),
      });
      let message: MessageItem | null = null;
      if (canPay) {
        try {
          const list = await adminApi<{ items: MessageItem[] }>(`/api/admin/notifications?appointmentId=${encodeURIComponent(data.appointment.id)}`);
          message = list.items.find((item) => item.state === "pending") ?? null;
        } catch {
          message = null; // the message is also in Mensajes
        }
      }
      setCreated({ appointment: data.appointment, message });
      onCreated(data.appointment);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo agendar la cita."));
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    const { appointment, message } = created;
    return (
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Cita agendada">
        <div className="panel form-stack drawer-panel new-visit">
          <div className="panel-title"><h3>Cita agendada</h3><button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">×</button></div>
          <div className="nv-done">
            <strong>{appointment.customer.name}</strong>
            <span>{appointment.items.map((item) => item.service.name).join(" + ")}</span>
            <span>{new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(appointment.startAt))}</span>
            <span className={`status status-${appointment.status.toLowerCase()}`}>{appointment.status === "CONFIRMED" ? (appointment.coveredByAnticipo ? "Confirmada con su anticipo" : "Confirmada") : "Anticipo pendiente"}</span>
          </div>
          {message ? (
            <a className="button large" href={whatsappHref(message)} target="_blank" rel="noreferrer">Enviar confirmación por WhatsApp</a>
          ) : null}
          <p className="muted">{message ? "El mensaje también queda en Mensajes, para marcarlo como enviado." : "La cita ya está en la agenda."}</p>
          <button type="button" className="button secondary" onClick={onClose}>Listo</button>
        </div>
      </div>
    );
  }

  const byCategory = categories.map((category) => ({ category, items: active.filter((service) => service.categoryId === category.id) })).filter((group) => group.items.length);
  return (
    <div className="drawer" role="dialog" aria-modal="true" aria-label="Nueva cita">
      <form className="panel form-stack drawer-panel new-visit" onSubmit={submit}>
        <div className="panel-title">
          <div><h3>Nueva cita</h3><p className="muted">Para clientas que escriben por WhatsApp o llaman.</p></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">×</button>
        </div>

        <fieldset className="nv-step">
          <legend>Clienta</legend>
          <div className="field-grid two-columns">
            <label>Nombre<input value={name} onChange={(event) => { setName(event.target.value); setPicked(""); setPickedAnticipo(false); }} required minLength={2} maxLength={100} autoComplete="off" /></label>
            <label>WhatsApp o teléfono<input value={phone} onChange={(event) => { setPhone(event.target.value); setPicked(""); setPickedAnticipo(false); }} required inputMode="tel" maxLength={30} autoComplete="off" placeholder="33 1234 5678" /></label>
          </div>
          {found.length ? (
            <ul className="nv-found" aria-label="Clientas encontradas">
              {found.map((customer) => (
                <li key={customer.id}>
                  <button type="button" onClick={() => { setName(customer.name); setPhone(customer.phone); setPicked(customer.id); setPickedAnticipo(Boolean(customer.anticipoPaid)); setFound([]); }}>
                    <strong>{customer.name}{customer.anticipoPaid ? <em className="anticipo-tag">Anticipo pagado</em> : null}</strong><span>{customer.phone}{customer.appointmentCount ? ` · ${customer.appointmentCount} visita${customer.appointmentCount === 1 ? "" : "s"}` : ""}{customer.lastAppointment ? ` · última: ${customer.lastAppointment.bookedServiceName}` : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </fieldset>

        <fieldset className="nv-step">
          <legend>Servicios</legend>
          {byCategory.map(({ category, items }) => (
            <div className="nv-cat" key={category.id}>
              <span>{category.name}</span>
              <div className="bundle-chips">
                {items.map((service) => {
                  const on = serviceIds.includes(service.id);
                  return (
                    <button type="button" key={service.id} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(service.id)}>
                      {service.name} <small>{length(service.durationMinutes)}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {chosen.some((service) => offeredWith(service.id).length) || (chosen.length && visitWide.length) ? (
            <div className="nv-cat nv-extras">
              <span>Extras</span>
              {chosen.map((service) => offeredWith(service.id).length ? (
                <div className="bundle-chips" key={service.id} role="group" aria-label={`Extras de ${service.name}`}>
                  {offeredWith(service.id).map((extra) => {
                    const on = (extraPicks[service.id] ?? []).includes(extra.id);
                    return (
                      <button type="button" key={extra.id} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => setExtraPicks((current) => ({ ...current, [service.id]: on ? (current[service.id] ?? []).filter((id) => id !== extra.id) : [...(current[service.id] ?? []), extra.id] }))}>
                        + {extra.name} <small>{chosen.length > 1 ? `con ${service.name}` : extra.durationMinutes ? length(extra.durationMinutes) : ""}</small>
                      </button>
                    );
                  })}
                </div>
              ) : null)}
              {visitWide.length ? (
                <div className="bundle-chips" role="group" aria-label="Extras para toda la visita">
                  {visitWide.map((extra) => {
                    const on = visitExtraIds.includes(extra.id);
                    return (
                      <button type="button" key={extra.id} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => setVisitExtraIds((current) => (on ? current.filter((id) => id !== extra.id) : [...current, extra.id]))}>
                        + {extra.name} <small>toda la visita</small>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
          {chosen.length ? <p className="muted">{chosen.map((service) => service.name).join(" + ")}{pickedExtras.length ? ` con ${pickedExtras.map((extra) => extra.name).join(", ")}` : ""} · {money(chosen.reduce((total, service) => total + service.priceCents, 0) + pickedExtras.reduce((total, extra) => total + extra.priceCents, 0), locale, currency)}</p> : null}
        </fieldset>

        <fieldset className="nv-step">
          <legend>Día y hora</legend>
          <div className="field-grid two-columns">
            <label>Día<input type="date" min={today} value={date} onChange={(event) => event.target.value && setDate(event.target.value)} required /></label>
            <label>Con quién
              <select value={technicianId} onChange={(event) => setTechnicianId(event.target.value)}>
                <option value="">Sin preferencia</option>
                {eligibleTechnicians.map((technician) => <option value={technician.id} key={technician.id}>{technician.name}</option>)}
              </select>
            </label>
          </div>
          {initial.minutes !== null && date === initial.date && serviceIds.length && !loadingPlans && !plans.some((item) => localMinutes(item.startAt, timezone) === initial.minutes) ? (
            <p className="notice notice-warm">A las {clock(initial.minutes)} no cabe esta visita. Estos son los horarios libres de ese día.</p>
          ) : null}
          {!serviceIds.length ? <p className="muted">Elige uno o más servicios para ver los horarios.</p> : null}
          {loadingPlans ? <p className="muted" role="status"><span className="spinner" /> Buscando horarios…</p> : null}
          {serviceIds.length && !loadingPlans && !plans.length ? <p className="muted">No hay horarios libres ese día. Prueba otro día u otra especialista.</p> : null}
          {plans.length ? (
            <div className="nv-times" role="radiogroup" aria-label="Horarios libres">
              {plans.map((item) => (
                <button type="button" role="radio" aria-checked={planId === item.id} key={item.id} className={`nv-time ${planId === item.id ? "on" : ""}`} onClick={() => setPlanId(item.id)}>
                  <strong>{timeOf(item.startAt)}</strong>
                  <small>{[...new Set(item.items.map((part) => part.technicianName))].join(" y ")}</small>
                </button>
              ))}
            </div>
          ) : null}
        </fieldset>

        {plan && discount ? (
          <div className="nv-discount" data-testid="nv-discount">
            <label className="checkbox-line"><input type="checkbox" checked={useDiscount} onChange={(event) => setUseDiscount(event.target.checked)} /><span>{discount.label}: −{money(discount.cents, locale, currency)}</span></label>
            <p>Total: <strong>{money(useDiscount ? looked!.totalCents : plan.totalPriceCents, locale, currency)}</strong>{useDiscount ? <s>{money(plan.totalPriceCents, locale, currency)}</s> : null}</p>
          </div>
        ) : null}
        {/* With the smart deposit a short visit with one specialist asks for nothing (NAIL-501). */}
        {canPay && depositRule && hasAnticipo && (!plan || depositAsked > 0) ? (
          <p className="notice anticipo-note" data-testid="nv-anticipo">Tiene su anticipo pagado: la cita queda confirmada al agendarla.</p>
        ) : null}
        {canPay && depositRule && !hasAnticipo && (!plan || depositAsked > 0) ? (
          <fieldset className="nv-step">
            <legend>Anticipo</legend>
            <div className="nv-deposit">
              <label className="checkbox-line"><input type="radio" name="deposit" checked={deposit === "REQUEST"} onChange={() => setDeposit("REQUEST")} /><span>Pedir anticipo{plan ? ` de ${money(depositAsked, locale, currency)}` : ""} <small>(la cita espera el pago {settings?.paymentHoldMinutes} min)</small></span></label>
              <label className="checkbox-line"><input type="radio" name="deposit" checked={deposit === "PAID"} onChange={() => setDeposit("PAID")} /><span>Ya pagó el anticipo</span></label>
              {deposit === "PAID" ? (
                <div className="segmented small" role="group" aria-label="Cómo pagó">
                  {(["TRANSFER", "CASH", "CARD"] as const).map((value) => (
                    <button type="button" key={value} aria-pressed={method === value} onClick={() => setMethod(value)}>{{ TRANSFER: "Transferencia", CASH: "Efectivo", CARD: "Tarjeta" }[value]}</button>
                  ))}
                </div>
              ) : null}
              <label className="checkbox-line"><input type="radio" name="deposit" checked={deposit === "WAIVE"} onChange={() => setDeposit("WAIVE")} /><span>Sin anticipo para esta cita</span></label>
            </div>
          </fieldset>
        ) : null}

        <label>Nota (opcional)<textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} maxLength={500} placeholder="Diseño, color, lo que pidió por WhatsApp" /></label>
        {error ? <div className="alert error" role="alert">{error}</div> : null}
        <button className="button large" disabled={saving || !plan || name.trim().length < 2 || phone.replace(/\D/g, "").length < 7}>
          {saving ? "Agendando…" : plan ? `Agendar ${timeOf(plan.startAt)}` : "Agendar cita"}
        </button>
      </form>
    </div>
  );
}
