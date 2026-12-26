"use client";

import Link from "next/link";
import { formatMoney } from "@/lib/format-money";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { couponLabel, type CouponTerms } from "@/lib/coupons/math";
import { cancellationPolicyText, CHANGE_POLICY } from "@/lib/policy-copy";
import { userMessage } from "@/lib/user-message";
import { sameVisit, type VisitRef } from "@/lib/booking/visit-match";

type Service = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  imageUrl?: string | null;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianIds: string[];
};
type Technician = { id: string; name: string; bio: string | null; serviceIds: string[] };
type AvailabilityItem = {
  position: number;
  serviceId: string;
  serviceName: string;
  serviceCategory: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianId: string;
  technicianName: string;
  startAt: string;
  endAt: string;
};
type AvailabilityPlan = {
  id: string;
  layout: "SEQUENTIAL" | "PARALLEL";
  startAt: string;
  endAt: string;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: AvailabilityItem[];
};
type Settings = {
  timezone: string;
  locale: string;
  currency: string;
  cancellationCutoffHours: number;
  paymentHoldMinutes: number;
  loyaltyMinimumRedeemPoints: number;
  loyaltyRedemptionCents: number;
};
type ApiError = { error?: string; code?: string };
type Benefits = {
  customer: { name: string; phone: string; email: string | null };
  loyalty: { points: number };
  plans: {
    id: string;
    status: string;
    expiresAt: string | null;
    offer: { type: string; name: string; description: string | null; discountPercent: number };
    credits: { serviceId: string; serviceName: string; remainingUses: number }[];
  }[];
  coupons?: { id: string; name: string; status: string; terms: CouponTerms; expiresAt: string | null }[];
};
type PromoPreview = { code: string; name: string; terms: CouponTerms };
type Quote = {
  version: string;
  currency: string;
  subtotalCents: number;
  planDiscountCents: number;
  couponDiscountCents: number;
  couponName: string | null;
  loyaltyDiscountCents: number;
  loyaltyPointsRedeemed: number;
  totalCents: number;
  depositCents: number;
  balanceCents: number;
  paymentHoldMinutes: number;
  holdExpiresAt: string;
  layout: VisitRef["layout"];
  items: { position: number; serviceId: string; technicianId: string; startAt: string }[];
};
/** An error whose text came from our server and is safe to show as written. */
class ServerMessage extends Error {}

/** ok: a quote the client can accept. benefit: a choice must be fixed. unavailable: offer a retry. */
type QuoteState = { key: string; kind: "ok" | "benefit" | "unavailable"; quote: Quote | null; error: string };
// Answers that mean the held time is gone: send the client back to choose another.
const SLOT_GONE_CODES = new Set(["HOLD_EXPIRED", "HOLD_MISMATCH", "SLOT_TAKEN", "SLOT_HELD", "PAST_SLOT"]);

/** The visit a time option stands for, in the shape the server checks. */
function visitOf(plan: AvailabilityPlan): VisitRef {
  return { layout: plan.layout, items: plan.items.map(({ position, serviceId, technicianId, startAt }) => ({ position, serviceId, technicianId, startAt })) };
}

function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (value) => value.toString(16).padStart(2, "0")).join("");
}
function money(cents: number, settings: Settings) {
  return formatMoney(cents, settings.locale, settings.currency);
}
/** Current time for event handlers (kept outside the component so render stays pure). */
const nowMs = () => Date.now();
async function responseJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}
function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}

export default function BookingForm({
  services,
  technicians,
  settings,
  today,
  maxDate,
  initialServiceIds,
  initialDate,
  initialLayout,
  initialPlanId,
  initialCouponId,
  waitlistAccessToken,
}: {
  services: Service[];
  technicians: Technician[];
  settings: Settings;
  today: string;
  maxDate: string;
  initialServiceIds?: string[];
  initialDate?: string;
  initialLayout?: "SEQUENTIAL" | "PARALLEL";
  initialPlanId?: string;
  initialCouponId?: string;
  waitlistAccessToken?: string;
}) {
  const validInitial = (initialServiceIds || []).filter((id, index, all) => services.some((service) => service.id === id) && all.indexOf(id) === index).slice(0, 6);
  const [serviceIds, setServiceIds] = useState<string[]>(validInitial);
  const [layout, setLayout] = useState<"SEQUENTIAL" | "PARALLEL">(validInitial.length > 1 && initialLayout === "PARALLEL" ? "PARALLEL" : "SEQUENTIAL");
  const [technicianPreferences, setTechnicianPreferences] = useState<Record<string, string>>({});
  const [date, setDate] = useState(initialDate && initialDate >= today && initialDate <= maxDate ? initialDate : "");
  const [plans, setPlans] = useState<AvailabilityPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [holdingPlanId, setHoldingPlanId] = useState("");
  const [availabilityState, setAvailabilityState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  // The token of the hold behind the selected time. Each selection gets its own token,
  // so a late reply for an earlier choice can never change what is held for this one.
  const [heldToken, setHeldToken] = useState("");
  const [clock, setClock] = useState(nowMs);
  const [quoteState, setQuoteState] = useState<QuoteState | null>(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [priceNotice, setPriceNotice] = useState<{ key: string; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referenceImageUrl, setReferenceImageUrl] = useState("");
  const [benefits, setBenefits] = useState<Benefits | null>(null);
  const [customerPlanId, setCustomerPlanId] = useState(initialPlanId || "");
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  const [walletCouponId, setWalletCouponId] = useState(initialCouponId || "");
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<PromoPreview | null>(null);
  const [promoError, setPromoError] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const [waitlistDateTo, setWaitlistDateTo] = useState(date || today);
  const [waitlistStart, setWaitlistStart] = useState("");
  const [waitlistEnd, setWaitlistEnd] = useState("");
  const [waitlistSubmitting, setWaitlistSubmitting] = useState(false);
  const [waitlistSuccess, setWaitlistSuccess] = useState("");
  const [showAllTimes, setShowAllTimes] = useState(false);
  const holdToken = useRef("");
  const hasActiveHold = useRef(false);
  const managementToken = useRef("");
  const idempotencyKey = useRef("");
  const requestVersion = useRef(0);
  // Bumped by every slot click and every change of services, date or specialist.
  // A hold reply that is not for the latest action is discarded (and its hold released).
  const selectionSeq = useRef(0);
  // Every hold token this page used that may still hold a time on the server: waiting for
  // its reply, held, or being released. A new choice names them ("replaces") so the server
  // ignores and removes them in the same step: the client's own earlier click can never
  // block her new time. A token leaves the list once the server confirms it is gone.
  const ownTokens = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());

  const ensureTokens = useCallback(() => {
    if (!holdToken.current) holdToken.current = randomToken();
    if (!managementToken.current) managementToken.current = randomToken();
    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
  }, []);

  useEffect(() => { ensureTokens(); }, [ensureTokens]);
  useEffect(() => {
    fetch("/api/customer/me", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return;
      const data = await responseJson<Benefits>(response);
      setBenefits(data);
      setName((current) => current || data.customer.name);
      setPhone((current) => current || data.customer.phone);
      setEmail((current) => current || data.customer.email || "");
      if (initialPlanId && data.plans.some((plan) => plan.id === initialPlanId && plan.status === "ACTIVE")) setCustomerPlanId(initialPlanId);
      if (initialCouponId && !data.coupons?.some((coupon) => coupon.id === initialCouponId && coupon.status === "AVAILABLE")) setWalletCouponId("");
    }).catch(() => undefined);
  }, [initialPlanId, initialCouponId]);

  const releaseToken = useCallback((token: string, keepalive = false) => {
    if (!token) return;
    void fetch("/api/public/holds", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      keepalive,
    }).then((response) => {
      if (response.ok) ownTokens.current.delete(token);
    }).catch(() => undefined); // still listed, so the next choice replaces it
  }, []);
  const releaseHold = useCallback((keepalive = false) => {
    if (!hasActiveHold.current || !holdToken.current) return;
    hasActiveHold.current = false;
    releaseToken(holdToken.current, keepalive);
  }, [releaseToken]);

  const preferenceKey = serviceIds.map((id) => `${id}:${technicianPreferences[id] || ""}`).join("|");
  const selectedServices = useMemo(() => serviceIds.map((id) => services.find((service) => service.id === id)).filter((service): service is Service => Boolean(service)), [serviceIds, services]);
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) || null;
  const activePlans = benefits?.plans.filter((plan) => plan.status === "ACTIVE" && (!plan.expiresAt || new Date(plan.expiresAt) > new Date())) || [];

  useEffect(() => {
    const controller = new AbortController();
    // Built from preferenceKey (a stable string) so a new array with the same choices does not refetch.
    const requested = preferenceKey.split("|").filter(Boolean).map((pair) => {
      const [serviceId, technicianId] = pair.split(":");
      return { serviceId, technicianId: technicianId || null };
    });
    // Deferred so the effect never sets state synchronously; the cleanup still aborts it.
    queueMicrotask(() => {
    if (controller.signal.aborted) return;
    const version = ++requestVersion.current;
    selectionSeq.current += 1; // a hold reply still on its way is for the previous choices
    releaseHold();
    setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken(""); setHoldingPlanId(""); setPlans([]); setError("");
    if (!requested.length || !date) {
      setAvailabilityState("idle");
      return;
    }
    setAvailabilityState("loading");
    fetch("/api/public/availability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        services: requested,
        layout: requested.length > 1 ? layout : "SEQUENTIAL",
        date,
      }),
      signal: controller.signal,
      cache: "no-store",
    }).then(async (response) => {
      const data = await responseJson<{ plans?: AvailabilityPlan[] } & ApiError>(response);
      if (!response.ok) throw new ServerMessage(data.error || "No pudimos consultar los horarios en este momento.");
      if (version !== requestVersion.current) return;
      setPlans(data.plans || []); setAvailabilityState("ready");
    }).catch((reason: unknown) => {
      if (controller.signal.aborted || version !== requestVersion.current) return;
      // Browser network errors arrive in English ("Failed to fetch"); the client only sees Spanish.
      setAvailabilityState("error"); setError(reason instanceof ServerMessage ? reason.message : "No pudimos consultar los horarios. Revisa tu conexión e intenta de nuevo.");
    });
    });
    return () => controller.abort();
  }, [preferenceKey, layout, date, releaseHold, availabilityRetry]);

  useEffect(() => {
    const tokens = ownTokens.current;
    return () => { for (const token of tokens) releaseToken(token, true); };
  }, [releaseToken]);
  const holdSeconds = holdExpiresAt ? Math.max(0, Math.ceil((new Date(holdExpiresAt).getTime() - clock) / 1000)) : 0;
  useEffect(() => {
    if (!holdExpiresAt) return;
    const expiresAt = new Date(holdExpiresAt).getTime();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= expiresAt) {
        hasActiveHold.current = false; setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken("");
        setError("El tiempo para completar la reserva terminó. Selecciona de nuevo el horario.");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [holdExpiresAt]);

  function toggleService(id: string) {
    setServiceIds((current) => {
      if (current.includes(id)) {
        const next = current.filter((value) => value !== id);
        if (next.length <= 1) setLayout("SEQUENTIAL");
        return next;
      }
      if (current.length >= 6) { setError("Puedes combinar hasta seis servicios en una visita."); return current; }
      return [...current, id];
    });
  }
  function moveService(index: number, direction: -1 | 1) {
    setServiceIds((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current]; [next[index], next[target]] = [next[target], next[index]]; return next;
    });
  }

  async function selectPlan(plan: AvailabilityPlan) {
    const seq = ++selectionSeq.current;
    // The client is changing her time: let go of what was held and show nothing as
    // selected until the server confirms this exact visit.
    releaseHold();
    const replaces = [...ownTokens.current].slice(-10);
    const token = randomToken();
    holdToken.current = token;
    ownTokens.current.add(token);
    inFlight.current.add(token);
    setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken(""); setHoldingPlanId(plan.id); setError("");
    const wanted = visitOf(plan);
    try {
      const response = await fetch("/api/public/holds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, replaces, layout: plan.layout, items: plan.items.map((item) => ({ position: item.position, serviceId: item.serviceId, technicianId: item.technicianId, startAt: item.startAt })) }),
      });
      inFlight.current.delete(token);
      const data = await responseJson<{ expiresAt?: string; layout?: VisitRef["layout"]; items?: VisitRef["items"] } & ApiError>(response);
      if (response.ok) {
        // The server removed the replaced holds. One whose own request is still travelling
        // stays listed: if it lands later, the next choice (or its stale reply) clears it.
        for (const old of replaces) if (!inFlight.current.has(old)) ownTokens.current.delete(old);
      } else {
        ownTokens.current.delete(token); // refused: it never held anything
      }
      if (seq !== selectionSeq.current) {
        // Superseded by a newer click or by new services/date. Never shown; free the slot.
        if (response.ok) releaseToken(token);
        return;
      }
      if (!response.ok || !data.expiresAt) {
        // Only a time the server rejected is removed from the list; a dropped connection or a busy server is not.
        if (response.status >= 400 && response.status < 500 && response.status !== 429) setPlans((current) => current.filter((item) => item.id !== plan.id));
        throw new ServerMessage(data.error || "Ese horario ya no está disponible.");
      }
      if (!sameVisit({ layout: data.layout ?? plan.layout, items: data.items ?? [] }, wanted)) {
        releaseToken(token);
        throw new ServerMessage("No pudimos apartar ese horario. Elígelo de nuevo.");
      }
      hasActiveHold.current = true; setClock(nowMs());
      setSelectedPlanId(plan.id); setHoldExpiresAt(data.expiresAt); setHeldToken(token);
      idempotencyKey.current = crypto.randomUUID();
    } catch (reason) {
      // A dropped connection may or may not have reached the server: the token stays listed.
      inFlight.current.delete(token);
      if (seq !== selectionSeq.current) return;
      setError(reason instanceof ServerMessage ? reason.message : "No pudimos apartar ese horario. Revisa tu conexión e intenta de nuevo.");
    } finally {
      if (seq === selectionSeq.current) setHoldingPlanId("");
    }
  }

  async function uploadReference() {
    if (referenceImageUrl || !referenceFile) return referenceImageUrl || null;
    const form = new FormData(); form.set("file", referenceFile);
    const response = await fetch("/api/public/uploads/reference", { method: "POST", body: form });
    const data = await responseJson<{ url?: string } & ApiError>(response);
    if (!response.ok || !data.url) throw new Error(data.error || "No se pudo cargar la imagen de referencia.");
    setReferenceImageUrl(data.url); return data.url;
  }

  async function checkPromo() {
    const code = promoInput.trim();
    if (code.length < 3) { setPromoError("Escribe el código completo."); return; }
    setPromoBusy(true); setPromoError("");
    try {
      const response = await fetch("/api/public/coupons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = await responseJson<{ coupon?: PromoPreview } & ApiError>(response);
      if (!response.ok || !data.coupon) throw new Error(data.error || "Ese código no es válido.");
      setPromo(data.coupon); setWalletCouponId("");
    } catch (reason) {
      setPromo(null); setPromoError(userMessage(reason, "Ese código no es válido."));
    } finally { setPromoBusy(false); }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedPlan || !holdExpiresAt || !heldToken) { setError("Selecciona y conserva un horario antes de continuar."); return; }
    if (new Date(holdExpiresAt).getTime() <= nowMs()) { hasActiveHold.current = false; setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken(""); setError("La reserva temporal venció. Selecciona de nuevo el horario."); return; }
    if (!policyAccepted) { setError("Acepta la política de cancelación para reservar."); return; }
    if (!currentQuote) { setError("Espera a ver el total exacto antes de reservar."); return; }
    const acceptedKey = quoteBody;
    ensureTokens(); setSubmitting(true); setError(""); setPriceNotice(null);
    try {
      const uploadedReference = await uploadReference();
      const response = await fetch("/api/public/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, phone, email, notes,
          referenceImageUrl: uploadedReference,
          idempotencyKey: idempotencyKey.current,
          managementToken: managementToken.current,
          holdToken: heldToken,
          expectedVisit: visitOf(selectedPlan),
          customerPlanId: customerPlanId || null,
          loyaltyPointsToRedeem: loyaltyPoints,
          customerCouponId: effectiveWalletId || null,
          promoCode: !effectiveWalletId && promo ? promo.code : null,
          waitlistAccessToken: waitlistAccessToken || null,
          policyAccepted: true,
          acceptedQuoteVersion: currentQuote.version,
        }),
      });
      const data = await responseJson<{ managePath?: string; details?: { quote?: Quote } } & ApiError>(response);
      if (data.code === "QUOTE_CHANGED" && data.details?.quote) {
        // Nothing was booked. Show the new total and ask for a fresh confirmation.
        const revised = data.details.quote;
        setQuoteState({ key: acceptedKey, kind: "ok", quote: revised, error: "" });
        setPriceNotice({ key: acceptedKey, text: `El total cambió: ahora es ${money(revised.totalCents, settings)}${revised.depositCents > 0 ? ` con un anticipo de ${money(revised.depositCents, settings)}` : ""}. Revísalo y confirma de nuevo.` });
        setSubmitting(false);
        return;
      }
      if (data.code && SLOT_GONE_CODES.has(data.code)) {
        releaseHold();
        hasActiveHold.current = false; setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken("");
        setError(data.code === "HOLD_EXPIRED" ? "Tu horario apartado venció. Elige de nuevo el horario; tus datos se conservan."
          : data.code === "HOLD_MISMATCH" ? "El horario apartado no coincide con el que elegiste. Elige de nuevo el horario; tus datos se conservan."
          : "Ese horario acaba de ocuparse. Elige otro; tus datos se conservan.");
        setSubmitting(false);
        document.querySelector(".time-grid, .availability-section")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      if (!response.ok || !data.managePath) throw new Error(data.error || "No fue posible crear la cita.");
      hasActiveHold.current = false; window.location.assign(data.managePath);
    } catch (reason) {
      setError(userMessage(reason, "No fue posible crear la cita.")); setSubmitting(false);
    }
  }

  async function joinWaitlist() {
    if (!date || !serviceIds.length) { setError("Elige servicios y una fecha inicial."); return; }
    if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 7) {
      setError("Escribe tu nombre y teléfono en “Tus datos” para que podamos avisarte.");
      document.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
      return;
    }
    ensureTokens(); setWaitlistSubmitting(true); setError("");
    const token = randomToken();
    try {
      const response = await fetch("/api/public/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          managementToken: token, name, phone, email,
          layout: serviceIds.length > 1 ? layout : "SEQUENTIAL",
          dateFrom: date,
          dateTo: waitlistDateTo || date,
          preferredStartMinutes: waitlistStart ? Number(waitlistStart.split(":")[0]) * 60 + Number(waitlistStart.split(":")[1]) : null,
          preferredEndMinutes: waitlistEnd ? Number(waitlistEnd.split(":")[0]) * 60 + Number(waitlistEnd.split(":")[1]) : null,
          notes,
          services: serviceIds.map((serviceId) => ({ serviceId, technicianId: technicianPreferences[serviceId] || null })),
        }),
      });
      const data = await responseJson<{ entry?: { id: string } } & ApiError>(response);
      if (!response.ok || !data.entry) throw new Error(data.error || "No se pudo crear la alerta.");
      const stored = JSON.parse(localStorage.getItem("blackrococcov1_waitlist_tokens") || "[]") as string[];
      localStorage.setItem("blackrococcov1_waitlist_tokens", JSON.stringify([...new Set([...stored, token])].slice(-20)));
      setWaitlistSuccess("Te avisaremos cuando se abra un horario compatible. También podrás verlo al entrar a Mi cuenta."); setWaitlistOpen(false);
    } catch (reason) { setError(userMessage(reason, "No se pudo crear la alerta.")); }
    finally { setWaitlistSubmitting(false); }
  }

  const walletCoupons = (benefits?.coupons || []).filter((coupon) => coupon.status === "AVAILABLE");
  const effectiveWalletId = walletCoupons.some((coupon) => coupon.id === walletCouponId) ? walletCouponId : "";
  const activeCoupon = effectiveWalletId ? walletCoupons.find((coupon) => coupon.id === effectiveWalletId) : promo;
  const phoneDigits = phone.replace(/\D/g, "");
  // The total and the booking need the full number (10 digits in Mexico). Say so
  // instead of leaving the button switched off without a reason.
  const phoneIncomplete = phoneDigits.length > 0 && phoneDigits.length < 10;
  const phoneHint = "Escribe tu teléfono completo, a 10 dígitos (ej. 33 1234 5678).";
  // The exact total comes from the server for the held time, who is booking
  // and the chosen benefits. Any change to these asks for a fresh quote.
  const quoteBody = selectedPlan && holdExpiresAt && heldToken && phoneDigits.length >= 10
    ? JSON.stringify({
        holdToken: heldToken,
        expectedVisit: visitOf(selectedPlan),
        phone: phoneDigits,
        loyaltyPointsToRedeem: loyaltyPoints,
        customerPlanId: customerPlanId || null,
        customerCouponId: effectiveWalletId || null,
        promoCode: !effectiveWalletId && promo ? promo.code : null,
      })
    : "";
  useEffect(() => {
    if (!quoteBody) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch("/api/public/booking-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: quoteBody,
        signal: controller.signal,
        cache: "no-store",
      }).then(async (response) => {
        // A late answer for an older selection is ignored: the key no longer matches.
        const data = await responseJson<{ quote?: Quote } & ApiError>(response);
        if (controller.signal.aborted) return;
        if (response.ok && data.quote) {
          setQuoteState({ key: quoteBody, kind: "ok", quote: data.quote, error: "" });
        } else if (data.code === "HOLD_EXPIRED" || data.code === "HOLD_MISMATCH") {
          hasActiveHold.current = false; setSelectedPlanId(""); setHoldExpiresAt(null); setHeldToken("");
          setError(data.code === "HOLD_EXPIRED" ? "Tu horario apartado venció. Elige de nuevo el horario." : "El horario apartado no coincide con el que elegiste. Elige de nuevo el horario.");
        } else if (response.status === 429 || response.status >= 500) {
          setQuoteState({ key: quoteBody, kind: "unavailable", quote: null, error: "No pudimos calcular tu total en este momento." });
        } else {
          setQuoteState({ key: quoteBody, kind: "benefit", quote: null, error: data.error || "No pudimos aplicar ese beneficio." });
        }
      }).catch(() => {
        if (!controller.signal.aborted) setQuoteState({ key: quoteBody, kind: "unavailable", quote: null, error: "No pudimos calcular tu total. Revisa tu conexión." });
      });
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [quoteBody, quoteRetry]);
  const quoteForBody = quoteState && quoteState.key === quoteBody ? quoteState : null;
  // A quote is only usable for the exact visit on screen (layout, services, specialists, times).
  const currentQuote = quoteForBody?.kind === "ok" && selectedPlan && quoteForBody.quote && sameVisit(quoteForBody.quote, visitOf(selectedPlan)) ? quoteForBody.quote : null;
  const quotePending = Boolean(quoteBody) && !quoteForBody;
  const quoteReady = Boolean(currentQuote);
  const shownPriceNotice = priceNotice && priceNotice.key === quoteBody ? priceNotice.text : "";

  if (!services.length) return <div className="empty-state"><h2>Las reservas aún no están abiertas</h2><p>El salón está preparando su catálogo.</p></div>;

  const formatTime = (value: string) => new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  const formatDay = (value: string) => new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, weekday: "long", day: "numeric", month: "long" }).format(new Date(value));
  // What the server holds and prices, in words, right above the confirm button.
  const heldWhen = currentQuote && selectedPlan ? (() => {
    const first = [...currentQuote.items].sort((a, b) => a.position - b.position)[0];
    const names = [...new Set(currentQuote.items.map((item) => selectedPlan.items.find((planned) => planned.technicianId === item.technicianId)?.technicianName.split(" ")[0]).filter(Boolean))];
    return `${formatDay(first.startAt)} · ${formatTime(first.startAt)}${names.length ? ` con ${names.join(" y ")}` : ""}`;
  })() : "";
  const totalSelected = selectedServices.reduce((total, service) => total + service.priceCents, 0);
  // Only the server quote may show a discount as applied.
  const shownCouponDiscount = currentQuote?.couponDiscountCents ?? 0;
  const depositDue = currentQuote ? currentQuote.depositCents > 0 : false;
  const durationSelected = layout === "PARALLEL" ? Math.max(...selectedServices.map((service) => service.durationMinutes)) : selectedServices.reduce((total, service) => total + service.durationMinutes, 0);

  return <form className="booking-form" onSubmit={submit}>
    <section className="form-section">
      <div className="step-heading"><span>1</span><div><h2>Elige tus servicios</h2><p>Puedes combinar varios en una misma visita.</p></div></div>
      <div className="service-options multi-service-options" role="group" aria-label="Servicios">
        {services.map((service) => {
          const position = serviceIds.indexOf(service.id);
          const selected = position >= 0;
          return <button className={`service-option ${selected ? "selected" : ""}`} key={service.id} type="button" aria-pressed={selected} onClick={() => toggleService(service.id)}><span>{selected ? <i className="selection-order">{position + 1}</i> : null}<strong>{service.name}</strong><small>{service.category} · {service.durationMinutes} min</small></span><b>{money(service.priceCents, settings)}</b></button>;
        })}
      </div>
      {selectedServices.length ? <div className="visit-builder">
        <div><strong>Tu visita</strong><span>{selectedServices.length} servicio{selectedServices.length === 1 ? "" : "s"} · desde {durationSelected} min · {money(totalSelected, settings)}</span></div>
        {selectedServices.map((service, index) => <div className="visit-builder-item" key={service.id}><span><b>{index + 1}. {service.name}</b><small>{layout === "SEQUENTIAL" ? "Orden de atención" : "Inicio simultáneo"}</small></span><div className="reorder-actions"><button type="button" aria-label="Mover arriba" disabled={index === 0 || layout === "PARALLEL"} onClick={() => moveService(index, -1)}>↑</button><button type="button" aria-label="Mover abajo" disabled={index === selectedServices.length - 1 || layout === "PARALLEL"} onClick={() => moveService(index, 1)}>↓</button></div></div>)}
      </div> : null}
      {selectedServices.length > 1 ? <fieldset className="layout-choice"><legend>¿Cómo prefieres la visita?</legend><label className={layout === "SEQUENTIAL" ? "selected" : ""}><input type="radio" checked={layout === "SEQUENTIAL"} onChange={() => setLayout("SEQUENTIAL")} /> <span><strong>Una después de otra</strong><small>Un servicio después de otro.</small></span></label><label className={layout === "PARALLEL" ? "selected" : ""}><input type="radio" checked={layout === "PARALLEL"} onChange={() => setLayout("PARALLEL")} /> <span><strong>Al mismo tiempo</strong><small>Dos especialistas trabajan a la vez y tu visita es más corta.</small></span></label></fieldset> : null}
    </section>

    <section className="form-section">
      <div className="step-heading"><span>2</span><div><h2>Fecha y especialista</h2><p>Elige a tu especialista o déjanos asignarte a quien tenga el mejor horario.</p></div></div>
      <div className="field-grid two-columns"><label>Fecha<input type="date" min={today} max={maxDate} value={date} onChange={(event) => { const nextDate = event.target.value; setDate(nextDate); if (!nextDate) { setWaitlistDateTo(today); return; } const suggestedEnd = addDays(nextDate, 7); setWaitlistDateTo(suggestedEnd > maxDate ? maxDate : suggestedEnd); }} required /></label><div className="timezone-note"><strong>Horario del estudio</strong><span>{settings.timezone === "America/Mexico_City" ? "Hora de Guadalajara (centro de México)" : `Hora local del estudio`}</span></div></div>
      <div className="technician-preferences">{selectedServices.map((service) => <label key={service.id}>{service.name}<select value={technicianPreferences[service.id] || ""} onChange={(event) => setTechnicianPreferences((current) => ({ ...current, [service.id]: event.target.value }))}><option value="">Cualquier especialista disponible</option>{technicians.filter((technician) => technician.serviceIds.includes(service.id)).map((technician) => <option value={technician.id} key={technician.id}>{technician.name}</option>)}</select></label>)}</div>
      {!serviceIds.length ? <p className="fine-print">Elige al menos un servicio en el paso 1 para ver horarios.</p> : null}
      {availabilityState === "loading" ? <div className="availability-loading"><span className="spinner" /> Buscando horarios para tu visita…</div> : null}
      {availabilityState === "error" ? <div className="alert error availability-error" role="alert">{error} <button className="text-button" type="button" onClick={() => setAvailabilityRetry((value) => value + 1)}>Reintentar</button></div> : null}
      {availabilityState === "ready" && plans.length ? (
        <div className="visit-plans">
          <div className="slot-heading"><strong>{plans.length} {plans.length === 1 ? "horario disponible" : "horarios disponibles"}</strong><span>Al elegir uno lo apartamos para ti unos minutos.</span></div>
          <div className="time-grid" role="group" aria-label="Horarios disponibles">
            {(showAllTimes ? plans : plans.slice(0, 12)).map((plan) => (
              <button type="button" key={plan.id} className={`visit-plan-option ${selectedPlanId === plan.id ? "selected" : ""}`} aria-pressed={selectedPlanId === plan.id} aria-busy={holdingPlanId === plan.id} data-start={plan.startAt} data-technicians={plan.items.map((item) => item.technicianId).join(",")} onClick={() => selectPlan(plan)} disabled={holdingPlanId === plan.id}>
                <strong>{formatTime(plan.startAt)}</strong>
                <small>{holdingPlanId === plan.id ? "Apartando…" : [...new Set(plan.items.map((item) => item.technicianName.split(" ")[0]))].join(" y ")}</small>
              </button>
            ))}
          </div>
          {plans.length > 12 && !showAllTimes ? <button type="button" className="link-button more-times" onClick={() => setShowAllTimes(true)}>Ver los {plans.length} horarios</button> : null}
          {selectedPlan ? (
            <div className="plan-detail">
              <div className="plan-detail-items">{selectedPlan.items.map((item) => <span key={`${item.position}-${item.serviceId}`}><b>{item.serviceName}</b><small>con {item.technicianName} · {formatTime(item.startAt)}–{formatTime(item.endAt)}</small></span>)}</div>
              <div className="plan-detail-price"><strong>{money(selectedPlan.totalPriceCents, settings)}</strong><small>{selectedPlan.totalDepositCents ? `Depósito ${money(selectedPlan.totalDepositCents, settings)}` : "Sin depósito"} · {selectedPlan.visitDurationMinutes} min</small></div>
            </div>
          ) : null}
        </div>
      ) : null}
      {availabilityState === "ready" && !plans.length ? <div className="empty-state compact"><strong>Este día ya está completo</strong><span>Prueba otra fecha o deja tu alerta y te avisaremos si se libera un espacio.</span><button className="button secondary small" type="button" onClick={() => setWaitlistOpen(true)}>Avisarme cuando se abra un horario</button></div> : null}
      {selectedPlan && holdExpiresAt ? <div className="hold-banner"><strong>Te apartamos este horario mientras completas tus datos</strong><span>Tiempo restante: {Math.floor(holdSeconds / 60)}:{String(holdSeconds % 60).padStart(2, "0")}</span></div> : null}
      {waitlistSuccess ? <div className="alert success">{waitlistSuccess}</div> : null}
    </section>

    {waitlistOpen ? <section className="form-section waitlist-panel"><div className="step-heading"><span>↗</span><div><h2>Crear alerta de disponibilidad</h2><p>Te avisaremos por el canal configurado cuando una cancelación coincida.</p></div></div><div className="field-grid two-columns"><label>Desde<input type="date" value={date} readOnly /></label><label>Hasta<input type="date" min={date || today} max={maxDate} value={waitlistDateTo} onChange={(event) => setWaitlistDateTo(event.target.value)} required /></label><label>Después de (opcional)<input type="time" value={waitlistStart} onChange={(event) => setWaitlistStart(event.target.value)} /></label><label>Antes de (opcional)<input type="time" value={waitlistEnd} onChange={(event) => setWaitlistEnd(event.target.value)} /></label></div><p className="fine-print">Completa tus datos de contacto abajo y pulsa “Unirme a la lista”.</p><div className="action-row"><button className="button secondary" type="button" disabled={waitlistSubmitting} onClick={() => void joinWaitlist()}>{waitlistSubmitting ? "Guardando alerta…" : "Unirme a la lista"}</button><button className="button ghost" type="button" onClick={() => setWaitlistOpen(false)}>Cerrar</button></div></section> : null}

    <section className="form-section">
      <div className="step-heading"><span>3</span><div><h2>Tus datos</h2><p>Solo los usamos para confirmar y recordarte tu cita.</p></div></div>
      {benefits ? <div className="benefits-banner"><div><strong>Hola, {benefits.customer.name.split(" ")[0]}</strong><span>{benefits.loyalty.points} puntos disponibles</span></div><Link href="/customer" className="text-link">Ver mi cuenta</Link></div> : <div className="benefits-banner"><div><strong>¿Ya eres clienta?</strong><span>Entra para usar tus puntos o tu paquete.</span></div><Link href="/customer" className="button ghost small">Entrar</Link></div>}
      <div className="field-grid two-columns"><label>Nombre completo<input name="name" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} autoComplete="name" /></label><label>Teléfono<input name="phone" value={phone} onChange={(event) => setPhone(event.target.value)} required minLength={7} maxLength={30} inputMode="tel" autoComplete="tel" aria-label="Teléfono" aria-invalid={phoneIncomplete || undefined} aria-describedby={phoneIncomplete ? "phone-hint" : undefined} />{phoneIncomplete ? <small className="field-error" id="phone-hint" data-testid="phone-hint">{phoneHint}</small> : null}</label><label>Correo (opcional)<input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label><label>Imagen de referencia (opcional)<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={(event) => { setReferenceFile(event.target.files?.[0] || null); setReferenceImageUrl(""); }} /></label></div>
      {referenceFile ? <p className="fine-print">Referencia seleccionada: <strong>{referenceFile.name}</strong> ({Math.ceil(referenceFile.size / 1024)} KB)</p> : null}
      <label>Notas para el salón<textarea name="notes" rows={4} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Diseño, color, retiro previo, accesibilidad u otra preferencia" /></label>
      {activePlans.length ? <label>Paquete o membresía<select value={customerPlanId} onChange={(event) => setCustomerPlanId(event.target.value)}><option value="">No usar un plan</option>{activePlans.map((plan) => <option value={plan.id} key={plan.id}>{plan.offer.name}{plan.offer.discountPercent ? ` · ${plan.offer.discountPercent}%` : ""}{plan.credits.length ? ` · ${plan.credits.filter((credit) => credit.remainingUses > 0).map((credit) => `${credit.serviceName}: ${credit.remainingUses}`).join(", ")}` : ""}</option>)}</select></label> : null}
      {benefits && benefits.loyalty.points >= settings.loyaltyMinimumRedeemPoints ? <label>Puntos a canjear <span className="field-hint">Cada punto descuenta {money(settings.loyaltyRedemptionCents, settings)}. Mínimo {settings.loyaltyMinimumRedeemPoints}.</span><input type="number" min={0} max={benefits.loyalty.points} step={1} value={loyaltyPoints} onChange={(event) => { const value = Math.floor(Number(event.target.value) || 0); setLoyaltyPoints(Math.min(benefits.loyalty.points, Math.max(0, value))); }} /></label> : null}
      <fieldset className="coupon-field">
        <legend>Cupón</legend>
        {walletCoupons.length ? (
          <label>Tus cupones
            <select value={effectiveWalletId} onChange={(event) => { setWalletCouponId(event.target.value); if (event.target.value) { setPromo(null); setPromoInput(""); setPromoError(""); } }}>
              <option value="">No usar un cupón de mi cuenta</option>
              {walletCoupons.map((coupon) => <option key={coupon.id} value={coupon.id}>{coupon.name} · {couponLabel(coupon.terms, settings.locale, settings.currency)}</option>)}
            </select>
          </label>
        ) : null}
        {!effectiveWalletId ? (
          <div className="promo-row">
            <label>Código promocional<input value={promoInput} onChange={(event) => { setPromoInput(event.target.value.toUpperCase()); setPromo(null); setPromoError(""); }} placeholder="Ej. NAVIDAD15" maxLength={32} autoCapitalize="characters" /></label>
            <button className="button secondary" type="button" disabled={promoBusy || promoInput.trim().length < 3} onClick={() => void checkPromo()}>{promoBusy ? "Revisando…" : "Aplicar"}</button>
          </div>
        ) : null}
        {promoError ? <p className="field-error">{promoError}</p> : null}
        {activeCoupon ? (
          <p className="coupon-applied">
            <strong>{activeCoupon.name}</strong> · {couponLabel(activeCoupon.terms, settings.locale, settings.currency)}
            {shownCouponDiscount > 0 ? <> · <b>−{money(shownCouponDiscount, settings)}</b> en esta visita</> : activeCoupon.terms.minSubtotalCents ? <> · aplica en visitas desde {money(activeCoupon.terms.minSubtotalCents, settings)}</> : null}
          </p>
        ) : null}
      </fieldset>
      {selectedPlan ? (
        <section className="price-summary" aria-live="polite" aria-label="Resumen de pago">
          <h3>Resumen de pago</h3>
          {currentQuote ? <>
            <p className="summary-when" data-testid="summary-when" data-start={currentQuote.items[0]?.startAt}>{heldWhen}</p>
            <dl>
              <div><dt>{selectedPlan.items.map((item) => item.serviceName).join(" + ")}</dt><dd>{money(currentQuote.subtotalCents, settings)}</dd></div>
              {currentQuote.planDiscountCents > 0 ? <div className="discount"><dt>Paquete o membresía</dt><dd>−{money(currentQuote.planDiscountCents, settings)}</dd></div> : null}
              {currentQuote.couponDiscountCents > 0 ? <div className="discount"><dt>Cupón{currentQuote.couponName ? ` · ${currentQuote.couponName}` : ""}</dt><dd>−{money(currentQuote.couponDiscountCents, settings)}</dd></div> : null}
              {currentQuote.loyaltyDiscountCents > 0 ? <div className="discount"><dt>Puntos ({currentQuote.loyaltyPointsRedeemed})</dt><dd>−{money(currentQuote.loyaltyDiscountCents, settings)}</dd></div> : null}
              <div className="total"><dt>Total de la visita</dt><dd data-testid="final-total">{money(currentQuote.totalCents, settings)}</dd></div>
              {currentQuote.depositCents > 0 ? <div className="due-now"><dt>Anticipo para apartar tu horario</dt><dd data-testid="deposit-due">{money(currentQuote.depositCents, settings)}</dd></div> : null}
              {currentQuote.totalCents > 0 ? <div><dt>Saldo en el salón</dt><dd data-testid="balance-due">{money(currentQuote.balanceCents, settings)}</dd></div> : null}
            </dl>
            <p className="deposit-line">
              {currentQuote.depositCents > 0
                ? <><strong>Tu cita se confirma cuando validamos el anticipo.</strong><span>Después de reservar tendrás {currentQuote.paymentHoldMinutes} minutos para pagarlo; si no lo recibimos, el horario se libera.</span></>
                : currentQuote.totalCents > 0
                  ? <><strong>Sin anticipo.</strong><span>Tu cita queda confirmada al reservar y pagas en el salón.</span></>
                  : <><strong>No hay nada que pagar.</strong><span>Tu cita queda confirmada al reservar.</span></>}
            </p>
          </> : null}
          {!quoteBody ? <p className="fine-print">{phoneIncomplete ? phoneHint : "Escribe tu teléfono en “Tus datos” para ver el total exacto."}</p> : null}
          {quotePending ? <p className="fine-print">Calculando tu total…</p> : null}
          {quoteForBody?.kind === "benefit" ? <p className="field-error quote-error" role="alert">{quoteForBody.error} Quita o corrige el beneficio para continuar.</p> : null}
          {quoteForBody?.kind === "unavailable" ? <p className="field-error quote-error" role="alert">{quoteForBody.error} <button className="text-button" type="button" onClick={() => { setQuoteState(null); setQuoteRetry((value) => value + 1); }}>Reintentar</button></p> : null}
          {shownPriceNotice ? <p className="notice notice-warm price-notice" role="status">{shownPriceNotice}</p> : null}
        </section>
      ) : null}
      <label className="checkbox-line policy-check"><input type="checkbox" checked={policyAccepted} onChange={(event) => setPolicyAccepted(event.target.checked)} /> <span>Acepto la política de cancelación. {cancellationPolicyText(settings.cancellationCutoffHours)} {CHANGE_POLICY.replace("Cancela en línea. ", "")}</span></label>
    </section>

    {loyaltyPoints > 0 && loyaltyPoints < settings.loyaltyMinimumRedeemPoints ? <div className="alert error">El canje mínimo es de {settings.loyaltyMinimumRedeemPoints} puntos.</div> : null}
    {error && availabilityState !== "error" ? <div className="alert error" role="alert">{error}</div> : null}
    <button className="button large full" disabled={submitting || !quoteReady || !selectedPlan || !holdExpiresAt || !policyAccepted || (loyaltyPoints > 0 && loyaltyPoints < settings.loyaltyMinimumRedeemPoints)}>{submitting ? "Enviando tu reserva…" : !selectedPlan ? "Elige un horario para continuar" : depositDue ? "Reservar y pagar anticipo" : "Confirmar reserva"}</button>
    <p className="fine-print centered">{!selectedPlan ? "" : depositDue ? "Recibirás tu referencia al instante. Tu cita queda confirmada cuando validamos el anticipo." : quoteReady ? "Tu cita queda confirmada al instante y recibirás el enlace para gestionarla." : phoneDigits.length < 10 ? phoneHint : "Revisa el total para continuar."}</p>
  </form>;
}
