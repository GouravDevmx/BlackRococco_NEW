"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PhotoLightbox from "@/components/PhotoLightbox";
import { ServiceArt } from "@/components/NailArt";
import { bestBundleOffer, extraMinutes } from "@/lib/booking/upsell";
import { sameVisit, type VisitRef } from "@/lib/booking/visit-match";
import { depositFor, visitMinutes, type DepositRule } from "@/lib/booking/pricing";
import { formatMoney } from "@/lib/format-money";
import { shortDescription, splitDescription } from "@/lib/description";
import { cancellationWindow, changePolicy } from "@/lib/policy-copy";
import { useI18n } from "@/components/LangProvider";
import { GlidePill, RollNumber, tick } from "@/components/motion";
import { categoryServices, type BookingExtra, type CatalogBundle, type CatalogCategory, type CatalogPhoto, type CatalogService, type CatalogTechnician } from "@/lib/catalog-shape";
import { Icon } from "@/components/Icons";
import { userMessage } from "@/lib/user-message";
import { BODY_AREA_LABELS } from "@/lib/catalog";

type Settings = { timezone: string; locale: string; currency: string; cancellationCutoffHours: number; paymentHoldMinutes: number; deposit: DepositRule };
type PlanItem = { position: number; serviceId: string; serviceName: string; priceCents: number; technicianId: string; technicianName: string; bundleId: string | null; extraIds?: string[]; startAt: string; endAt: string };
/** One line of the visit as sent to the server: a service, alone or inside a bundle, with its extras (1.15). */
type Line = { serviceId: string; bundleId: string | null; extraIds: string[] };
type Plan = {
  id: string; startAt: string; endAt: string; visitDurationMinutes: number; totalPriceCents: number; totalDepositCents: number; items: PlanItem[];
  /** 1.12: how the parts fit, the time saved against one after the other, and whether it leaves a useless gap. */
  mode?: "together" | "staggered" | "sequential"; savedMinutes?: number; leavesGap?: boolean;
};
type Quote = { discount?: { cents: number; label: string; labelEn: string } | null; version: string; totalCents: number; depositCents: number; balanceCents: number; holdExpiresAt: string; items: VisitRef["items"] };
type ApiError = { error?: string; code?: string };
type DayKind = "duo" | "sequential" | "open" | "full" | "closed";
// 1.17.1 (GS, 28 Dec: booking on phones is confusing): a day either has times or it doesn't.
// (Spanish keys; shown through t() so English pages say "Full" / "Closed".)
const FULL_LABELS: Partial<Record<DayKind, string>> = { full: "Lleno", closed: "Cerrado" };
type Step = "service" | "time" | "details";
const STEP_ORDER: Step[] = ["service", "time", "details"];

/** Stores the step in the current (or a new) history entry, keeping the router's own state. */
function remember(step: Step, how: "push" | "replace") {
  const state = { ...(window.history.state ?? {}), bkStep: step };
  if (how === "push") window.history.pushState(state, "");
  else window.history.replaceState(state, "");
}

/** An error whose text came from our server and is safe to show as written. */
class ServerMessage extends Error {}
// Answers that mean the held time is gone: send the client back to choose another.
const SLOT_GONE_CODES = new Set(["HOLD_EXPIRED", "HOLD_MISMATCH", "SLOT_TAKEN", "SLOT_HELD", "PAST_SLOT"]);
/** Why the offer she tapped is not in her total, in her words. */
const REFUSALS: Record<string, string> = {
  ENDED: "La oferta «{offer}» ya terminó.",
  VISIT_DATE: "«{offer}» vale para citas dentro de sus fechas. Con otro día se aplica.",
  SERVICES: "«{offer}» no aplica a los servicios que elegiste.",
  NEW_CLIENTS: "«{offer}» es para la primera cita, y este número ya tiene citas con nosotros.",
  USED: "Ya usaste «{offer}» en otra cita.",
  NEEDS_PHONE: "Escribe tu teléfono para aplicar «{offer}».",
  BETTER: "Aplicamos otro descuento que te ahorra más que «{offer}».",
};
const MAX_SERVICES = 6;
const BUNDLES_TAB = "paquetes";
/** The key of a visit line for its extras: the same service inside a bundle or alone are different lines. */
const lineKey = (line: { serviceId: string; bundleId: string | null }) => `${line.bundleId ?? ""}:${line.serviceId}`;
/** The services, bundles and extras as one string ("serviceId:bundleId:extra+extra"), the key of every request. */
const encodeLines = (lines: Line[]) => lines.map((line) => `${line.serviceId}:${line.bundleId ?? ""}:${line.extraIds.join("+")}`).join(",");
const decodePair = (pair: string) => {
  const [serviceId, bundleId, extras] = pair.split(":");
  return { serviceId, bundleId: bundleId || null, extraIds: extras ? extras.split("+") : [] };
};

function visitOf(plan: Plan): VisitRef {
  return { items: plan.items.map(({ position, serviceId, technicianId, startAt, bundleId, extraIds }) => ({ position, serviceId, technicianId, startAt, bundleId, extraIds: extraIds ?? [] })) };
}
function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (value) => value.toString(16).padStart(2, "0")).join("");
}
async function responseJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}
function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
const nowMs = () => Date.now();

export default function BookingForm({
  categories,
  bundles = [],
  extras = [],
  technicians,
  settings,
  today,
  maxDate,
  initialServiceIds = [],
  initialBundleIds = [],
  initialDate,
  initialExtraIds = [],
  initialStep = "service",
  initialStartAt,
  popularIds = [],
  offer: gift = null,
}: {
  categories: CatalogCategory[];
  bundles?: CatalogBundle[];
  /** 1.15: extras ticked on this page, with a service or for the whole visit. */
  extras?: BookingExtra[];
  technicians: CatalogTechnician[];
  settings: Settings;
  today: string;
  maxDate: string;
  initialServiceIds?: string[];
  initialBundleIds?: string[];
  initialDate?: string;
  /** 1.22: from the details window: extras already ticked, the time step first, and the time she tapped. */
  initialExtraIds?: string[];
  initialStep?: "service" | "time";
  initialStartAt?: string;
  /** The services booked most lately (real visits): marked "Lo más pedido". */
  popularIds?: string[];
  /** 1.25: the salon's offer she came with. */
  offer?: { id: string; value: string; title: string; detail: string; priced: boolean } | null;
}) {
  const services = useMemo(() => {
    const all = new Map<string, CatalogService & { categoryId: string; categoryOrder: number }>();
    categories.forEach((category, order) => { for (const service of categoryServices(category)) all.set(service.id, { ...service, categoryId: category.id, categoryOrder: order }); });
    return all;
  }, [categories]);
  const bundleById = useMemo(() => new Map(bundles.map((bundle) => [bundle.id, bundle])), [bundles]);
  const preselectedBundles = initialBundleIds.filter((id) => bundleById.has(id)).slice(0, 1);
  const preselected = initialServiceIds.filter((id) => services.has(id)).slice(0, MAX_SERVICES);
  // On by default: discounts apply by themselves. Off: she keeps hers for another visit.
  const [offerOn, setOfferOn] = useState(true);
  const [discounted, setDiscounted] = useState<{ key: string; quote: Quote; refusal: string | null } | null>(null);
  const [step, setStep] = useState<Step>("service");
  const [categoryId, setCategoryId] = useState(preselectedBundles.length ? BUNDLES_TAB : preselected[0] ? services.get(preselected[0])!.categoryId : categories[0]?.id ?? "");
  const [serviceIds, setServiceIds] = useState<string[]>(preselected);
  const [bundleIds, setBundleIds] = useState<string[]>(preselectedBundles);
  // 1.31 (GS, 1 Jan): what she had already chosen when this step opened goes first, not lost down the
  // menu. What she taps in the menu stays where it is, so nothing moves under her finger.
  const [onTop, setOnTop] = useState<string[]>([...preselectedBundles, ...preselected]);
  const chosenNow = [...bundleIds, ...serviceIds];
  if (step !== "service" && onTop.join() !== chosenNow.join()) setOnTop(chosenNow);
  // 1.15 extras: those ticked for each line (see lineKey), and those for the whole visit.
  const [extraPicks, setExtraPicks] = useState<Record<string, string[]>>(() => Object.fromEntries(preselected.map((serviceId) => [lineKey({ serviceId, bundleId: null }), extras.filter((extra) => !extra.wholeVisit && extra.serviceIds.includes(serviceId) && initialExtraIds.includes(extra.id)).map((extra) => extra.id)])));
  const [visitExtraIds, setVisitExtraIds] = useState<string[]>(() => extras.filter((extra) => extra.wholeVisit && initialExtraIds.includes(extra.id)).map((extra) => extra.id));
  const [technicianId, setTechnicianId] = useState("");
  // 1.16: the salon assigns the specialist; a client who prefers someone opens the picker.
  const [pickWho, setPickWho] = useState(false);
  const [date, setDateValue] = useState(initialDate || today);
  // A day the client picked herself (or came with in the link) is kept even when it is full;
  // only the automatic "today" moves on to the first day with times.
  const dateChosen = useRef(Boolean(initialDate));
  const jumped = useRef(false);
  // Times the server already sent for the day it moved to (see `advance`), used instead of asking again.
  const prefetched = useRef<{ key: string; plans: Plan[]; utilization: number } | null>(null);
  // How full the day already is: on quiet days, times that leave a useless gap wait under "Más horarios".
  const [utilization, setUtilization] = useState(0);
  const [allTimes, setAllTimes] = useState(false);
  const setDate = useCallback((day: string) => { dateChosen.current = true; setDateValue(day); }, []);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [nextDates, setNextDates] = useState<string[]>([]);
  // NAIL-901: what each day looks like for these services (the dots under the days).
  const [dayKinds, setDayKinds] = useState<{ key: string; kinds: Record<string, DayKind>; free: Record<string, number> }>({ key: "", kinds: {}, free: {} });
  // NAIL-901 near miss: with the chosen specialist nothing fits, but with anyone it does.
  const [otherTimes, setOtherTimes] = useState<{ key: string; count: number }>({ key: "", count: 0 });
  // NAIL-503: "Avísame si se libera" for the day on screen.
  const [waitOpen, setWaitOpen] = useState(false);
  const [waitDone, setWaitDone] = useState<string[]>([]);
  const [waitError, setWaitError] = useState("");
  const [waitSending, setWaitSending] = useState(false);
  const [availability, setAvailability] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  // 1.20 (GS): reading a service's full description never selects it.
  const [openInfo, setOpenInfo] = useState<string[]>([]);
  const toggleInfo = (id: string) => setOpenInfo((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  const [holdingPlanId, setHoldingPlanId] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  // The token of the hold behind the selected time. Each selection gets its own token,
  // so a late reply for an earlier choice can never change what is held for this one.
  const [heldToken, setHeldToken] = useState("");
  const [clock, setClock] = useState(nowMs);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const stepsRef = useRef<HTMLOListElement>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [booked, setBooked] = useState(false);
  // 1.30 (GS, 1 Jan): the extras of what she just chose open in a small window, so the list stays short.
  const [extrasFor, setExtrasFor] = useState<string | null>(null);
  const extrasWindow = useRef<HTMLDialogElement>(null);
  const extrasTitle = useRef<HTMLHeadingElement>(null);
  const ownBack = useRef(false);
  useEffect(() => {
    const box = extrasWindow.current;
    if (!extrasFor || !box || box.open) return;
    box.showModal();
    extrasTitle.current?.focus({ preventScroll: true });
    document.body.style.overflow = "hidden";
    // The phone's Back button closes the window, not the booking.
    window.history.pushState({ ...(window.history.state ?? {}), bkExtras: true }, "");
  }, [extrasFor]);
  function extrasClosed() {
    document.body.style.overflow = "";
    setExtrasFor(null);
    if (window.history.state?.bkExtras) { ownBack.current = true; window.history.back(); }
  }
  const [lightbox, setLightbox] = useState<{ photos: CatalogPhoto[]; label: string; index: number } | null>(null);
  const panelRef = useRef<HTMLHeadingElement>(null);
  const managementToken = useRef("");
  const idempotencyKey = useRef("");
  const requestVersion = useRef(0);
  // Bumped by every time click and every change of services, date or specialist.
  // A hold reply that is not for the latest action is discarded (and its hold released).
  const selectionSeq = useRef(0);
  // Every hold token this page used that may still hold a time on the server. A new
  // choice names them ("replaces") so the server removes them in the same step: the
  // client's own earlier click can never block her new time.
  const ownTokens = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const activeToken = useRef("");

  const money = useCallback((cents: number) => formatMoney(cents, settings.locale, settings.currency), [settings.locale, settings.currency]);
  // 1.20: the page's language for words and dates (money keeps the salon's format).
  const { t, lang, lp } = useI18n();
  const dateLocale = lang === "en" ? "en-US" : settings.locale;
  const timeOf = (value: string) => new Intl.DateTimeFormat(dateLocale, { timeZone: settings.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
  const longDay = (value: string) => new Intl.DateTimeFormat(dateLocale, { timeZone: settings.timezone, weekday: "long", day: "numeric", month: "long" }).format(new Date(value));
  const dayLabel = (local: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dateLocale, { timeZone: "UTC", ...options }).format(new Date(`${local}T12:00:00Z`));

  const chosenBundles = bundleIds.map((id) => bundleById.get(id)!).filter(Boolean);
  const inBundle = new Map(chosenBundles.flatMap((bundle) => bundle.serviceIds.map((id) => [id, bundle] as const)));
  const selected = serviceIds.filter((id) => !inBundle.has(id)).map((id) => services.get(id)!).filter(Boolean);
  // Extras offered with a service, and those for the whole visit (a drink, a head massage).
  const extraById = new Map(extras.map((extra) => [extra.id, extra]));
  const offeredWith = (serviceId: string) => extras.filter((extra) => !extra.wholeVisit && extra.serviceIds.includes(serviceId));
  const visitWide = extras.filter((extra) => extra.wholeVisit);
  // What is sent to the server: each bundle's services, then the services chosen one by one,
  // each with the extras ticked for it; the whole-visit extras ride on the first one.
  const bareLines = [
    ...chosenBundles.flatMap((bundle) => bundle.serviceIds.map((serviceId) => ({ serviceId, bundleId: bundle.id as string | null }))),
    ...selected.map((service) => ({ serviceId: service.id, bundleId: null as string | null })),
  ];
  const chosenVisitExtras = bareLines.length ? visitExtraIds.filter((id) => visitWide.some((extra) => extra.id === id)) : [];
  const lines: Line[] = bareLines.map((line, index) => ({
    ...line,
    extraIds: [
      ...(extraPicks[lineKey(line)] ?? []).filter((id) => offeredWith(line.serviceId).some((extra) => extra.id === id)),
      ...(index === 0 ? chosenVisitExtras : []),
    ],
  }));
  const extrasOf = (line: { extraIds?: string[] }) => (line.extraIds ?? []).map((id) => extraById.get(id)).filter((extra): extra is BookingExtra => Boolean(extra));
  const extrasCents = lines.reduce((total, line) => total + extrasOf(line).reduce((sum, extra) => sum + extra.priceCents, 0), 0);
  const extrasCount = lines.reduce((total, line) => total + line.extraIds.length, 0);
  const lineServices = lines.map((line) => services.get(line.serviceId)!).filter(Boolean);
  // Body areas in this visit, in menu order: different ones (Manos, Pies) are done at the same time.
  const parts = [...new Set([...lineServices].sort((a, b) => a.categoryOrder - b.categoryOrder).map((service) => service.groupKey))];
  // "Manos", "Pies", or the category name for another area (Cabello…).
  const partName = (groupKey: string) => {
    if (groupKey === "area:HANDS") return t(BODY_AREA_LABELS.HANDS);
    if (groupKey === "area:FEET") return t(BODY_AREA_LABELS.FEET);
    const service = lineServices.find((item) => item.groupKey === groupKey);
    return categories.find((category) => category.id === service?.categoryId)?.name ?? "";
  };
  const together = parts.length > 1;
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) || null;
  const heldQuote = quote && selectedPlan && sameVisit(quote, visitOf(selectedPlan)) ? quote : null;
  // 1.26: the same visit with her best discount taken off. `key` says which number, time and choice it is for.
  const discountKey = heldQuote && offerOn ? `${heldToken}|${phone.replace(/\D/g, "").length >= 10 ? phone.replace(/\D/g, "").slice(-10) : ""}` : "";
  const deal = discountKey && discounted?.key === discountKey ? discounted : null;
  const shownQuote = deal?.quote ?? heldQuote;
  const holdSeconds = heldQuote ? Math.max(0, Math.ceil((new Date(heldQuote.holdExpiresAt).getTime() - clock) / 1000)) : 0;
  // Booking needs the full number (10 digits in Mexico): say so instead of a silent disabled button.
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneIncomplete = phoneDigits.length > 0 && phoneDigits.length < 10;
  const listedTotal = chosenBundles.reduce((total, bundle) => total + bundle.priceCents, 0) + selected.reduce((total, service) => total + service.priceCents, 0) + extrasCents;
  // Each extra adds its minutes to the service it goes with (same specialist).
  const listedMinutes = visitMinutes(lines.filter((line) => services.has(line.serviceId)).map((line) => {
    const service = services.get(line.serviceId)!;
    return { ...service, durationMinutes: service.durationMinutes + extrasOf(line).reduce((sum, extra) => sum + extra.durationMinutes, 0) };
  }));
  // With the smart deposit (NAIL-501) the time decides; before one is chosen the bar shows the
  // likely case (two areas usually go together), and the held quote has the exact amount.
  const expectedDeposit = depositFor(listedTotal, settings.deposit, { minutes: listedMinutes, together: parts.length > 1 });
  // The specialist chosen does the first part (for example Manos); another one does the rest at the same time.
  const firstPart = lineServices.filter((service) => service.groupKey === parts[0]).map((service) => service.id);
  const specialists = technicians.filter((technician) => firstPart.length && firstPart.every((id) => technician.serviceIds.includes(id)));
  const chosenTechnician = specialists.some((technician) => technician.id === technicianId) ? technicianId : "";
  // With no preference she sees each time once: the shortest visit, then the one with the fewest
  // specialists (no hand-offs); the server already put the best fit for the salon's day first.
  // Also with a chosen specialist: the other part's specialist doesn't show on the card, so two
  // options at the same start looked like duplicates (found in the 27 Dec walkthrough).
  const shownPlans = useMemo(() => {
    const people = (plan: Plan) => new Set(plan.items.map((item) => item.technicianId)).size;
    const better = (plan: Plan, than: Plan) => plan.visitDurationMinutes < than.visitDurationMinutes || (plan.visitDurationMinutes === than.visitDurationMinutes && people(plan) < people(than));
    const best = new Map<string, Plan>();
    for (const plan of plans) if (!best.has(plan.startAt) || better(plan, best.get(plan.startAt)!)) best.set(plan.startAt, plan);
    return [...best.values()];
  }, [plans]);
  // Gap-free times first (spec NAIL-201): on a day under 75% full, a time that would leave a
  // gap too short for anyone waits under "Más horarios", as long as at least 3 others are left.
  const tightPlans = shownPlans.filter((plan) => !plan.leavesGap);
  const hidingGaps = !allTimes && utilization <= 0.75 && tightPlans.length >= 3 && tightPlans.length < shownPlans.length;
  const listedPlans = hidingGaps ? tightPlans : shownPlans;
  // The bar shows the usual length; a card says its own only when it is longer (a late join, one after the other).
  const shortestVisit = shownPlans.length ? Math.min(...shownPlans.map((plan) => plan.visitDurationMinutes)) : 0;

  useEffect(() => {
    managementToken.current = randomToken();
    idempotencyKey.current = crypto.randomUUID();
    // Coming back with the browser's Back button must not show an earlier, already booked visit.
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const stepRef = useRef<Step>("service");
  useEffect(() => { stepRef.current = step; }, [step]);
  const canShow = useRef<(target: Step) => Step>(() => "service");
  useEffect(() => {
    remember("service", "replace");
    const onPop = (event: PopStateEvent) => {
      if (ownBack.current) { ownBack.current = false; return; }
      if (extrasWindow.current?.open) { extrasWindow.current.close(); return; }
      if (!/^(\/en)?\/booking$/.test(window.location.pathname)) return; // leaving the page: the router handles it
      const wanted = (event.state?.bkStep as Step | undefined) || "service";
      // Forward to "Tus datos" after her time was let go (going back to services lets it go):
      // step back again so she stays where she can choose, without a duplicate history entry.
      if (canShow.current(wanted) !== wanted) { window.history.back(); return; }
      setError(""); setStep(wanted);
      stepsRef.current?.scrollIntoView({ block: "start" });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const releaseToken = useCallback((token: string, keepalive = false) => {
    if (!token) return;
    void fetch("/api/public/holds", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }), keepalive })
      .then((response) => { if (response.ok) ownTokens.current.delete(token); })
      .catch(() => undefined); // still listed, so the next choice replaces it
  }, []);
  const releaseHold = useCallback(() => {
    if (!activeToken.current) return;
    releaseToken(activeToken.current);
    activeToken.current = "";
  }, [releaseToken]);
  const clearSelection = useCallback(() => {
    setSelectedPlanId(""); setQuote(null); setHeldToken(""); setHoldingPlanId("");
  }, []);

  const requestKey = step === "service" ? "" : `${encodeLines(lines)}|${chosenTechnician}|${date}|${parts[0] ?? ""}`;
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      const version = ++requestVersion.current;
      selectionSeq.current += 1; // a hold reply still on its way is for the previous choices
      releaseHold(); clearSelection(); setPlans([]); setNextDates([]); setError(""); setAllTimes(false);
      // The "today is full" note stays for the day it moved to, and goes with the next change.
      if (jumped.current) jumped.current = false; else setNotice("");
      if (!requestKey) { setAvailability("idle"); return; }
      if (prefetched.current?.key === requestKey) {
        setPlans(prefetched.current.plans); setUtilization(prefetched.current.utilization); setNextDates([]); setAvailability("ready");
        prefetched.current = null;
        return;
      }
      prefetched.current = null;
      const [encoded, technician, day, firstGroup] = requestKey.split("|");
      setAvailability("loading");
      fetch("/api/public/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          services: encoded.split(",").map((pair) => {
            const line = decodePair(pair);
            const first = services.get(line.serviceId)?.groupKey === firstGroup;
            return { ...line, technicianId: first && technician ? technician : null };
          }),
          date: day,
          advance: !dateChosen.current,
        }),
        signal: controller.signal,
        cache: "no-store",
      }).then(async (response) => {
        const data = await responseJson<{ plans?: Plan[]; nextDates?: string[]; date?: string; advancedFrom?: string; utilization?: number } & ApiError>(response);
        if (!response.ok) throw new ServerMessage(data.error || t("No pudimos consultar los horarios en este momento."));
        if (version !== requestVersion.current) return;
        if (data.advancedFrom && data.date && data.plans?.length && !dateChosen.current) {
          // Today is full or closed: the server already sent the first day with times.
          dateChosen.current = true;
          jumped.current = true;
          const next = new Intl.DateTimeFormat(dateLocale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${data.date}T12:00:00Z`));
          setNotice(day === today ? t("Hoy ya no quedan horarios: te mostramos el {day}.", { day: next }) : t("Ese día no hay horarios: te mostramos el {day}.", { day: next }));
          prefetched.current = { key: [encoded, technician, data.date, firstGroup].join("|"), plans: data.plans, utilization: data.utilization ?? 0 };
          setDateValue(data.date);
          return;
        }
        if (!data.plans?.length && data.nextDates?.length && !dateChosen.current) {
          // Today is full or closed: open the first day with times instead of an empty list.
          dateChosen.current = true;
          jumped.current = true;
          const next = new Intl.DateTimeFormat(dateLocale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${data.nextDates[0]}T12:00:00Z`));
          setNotice(day === today ? t("Hoy ya no quedan horarios: te mostramos el {day}.", { day: next }) : t("Ese día no hay horarios: te mostramos el {day}.", { day: next }));
          setDateValue(data.nextDates[0]);
          return;
        }
        setPlans(data.plans || []); setUtilization(data.utilization ?? 0); setNextDates(data.nextDates || []); setAvailability("ready");
      }).catch((reason: unknown) => {
        if (controller.signal.aborted || version !== requestVersion.current) return;
        setAvailability("error");
        setError(reason instanceof ServerMessage ? reason.message : t("No pudimos consultar los horarios. Revisa tu conexión e intenta de nuevo."));
      });
    });
    return () => controller.abort();
  }, [requestKey, releaseHold, clearSelection, availabilityRetry, services, dateLocale, today, t]);

  // The same services and specialist for any day: what each day of the strip looks like.
  const dotsKey = requestKey ? requestKey.split("|").filter((_, index) => index !== 2).join("|") : "";
  const requestServices = useCallback((encoded: string, technician: string, firstGroup: string, withTechnician = true) => encoded.split(",").map((pair) => {
    const line = decodePair(pair);
    const first = services.get(line.serviceId)?.groupKey === firstGroup;
    return { ...line, technicianId: withTechnician && first && technician ? technician : null };
  }), [services]);
  useEffect(() => {
    if (!dotsKey) return;
    const controller = new AbortController();
    const [encoded, technician, firstGroup] = dotsKey.split("|");
    fetch("/api/public/availability/days", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ services: requestServices(encoded, technician, firstGroup), from: today, days: 21 }),
      signal: controller.signal,
      cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) return;
      const data = await response.json() as { days?: { date: string; kind: DayKind; free?: number }[] };
      setDayKinds({
        key: dotsKey,
        kinds: Object.fromEntries((data.days ?? []).map((day) => [day.date, day.kind])),
        free: Object.fromEntries((data.days ?? []).map((day) => [day.date, day.free ?? 99])),
      });
    }).catch(() => undefined); // the dots are a help: without them the strip still works
    return () => controller.abort();
  }, [dotsKey, today, requestServices]);
  // Near miss: no time with the chosen specialist this day; does anyone else have one?
  const nearMissKey = availability === "ready" && !plans.length && chosenTechnician ? requestKey : "";
  useEffect(() => {
    if (!nearMissKey) return;
    const controller = new AbortController();
    const [encoded, technician, day, firstGroup] = nearMissKey.split("|");
    fetch("/api/public/availability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ services: requestServices(encoded, technician, firstGroup, false), date: day }),
      signal: controller.signal,
      cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) return;
      const data = await response.json() as { plans?: Plan[] };
      setOtherTimes({ key: nearMissKey, count: new Set((data.plans ?? []).map((plan) => plan.startAt)).size });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [nearMissKey, requestServices]);

  // A group inside the booking form, not a form of its own (forms can't nest): its own button sends it.
  async function joinWaitlist() {
    if (waitSending || phone.replace(/\D/g, "").length < 10 || name.trim().length < 2) return;
    setWaitError(""); setWaitSending(true);
    try {
      const response = await fetch("/api/public/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), phone, date, serviceIds: lines.map((line) => line.serviceId), technicianId: chosenTechnician || null }),
      });
      const data = await responseJson<ApiError>(response);
      if (!response.ok) throw new ServerMessage(data.error || t("No pudimos apuntarte. Intenta de nuevo."));
      setWaitDone((current) => [...current, date]);
      setWaitOpen(false);
    } catch (reason) {
      setWaitError(reason instanceof ServerMessage ? reason.message : t("No pudimos apuntarte. Revisa tu conexión e intenta de nuevo."));
    } finally {
      setWaitSending(false);
    }
  }

  useEffect(() => {
    const tokens = ownTokens.current;
    return () => { for (const token of tokens) releaseToken(token, true); };
  }, [releaseToken]);

  useEffect(() => {
    if (!heldQuote) return;
    const expiresAt = new Date(heldQuote.holdExpiresAt).getTime();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= expiresAt) {
        activeToken.current = ""; clearSelection(); showStep("time");
        setError(t("El tiempo para completar la reserva terminó. Elige de nuevo tu horario."));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [heldQuote, clearSelection, t]);

  // Back and Forward only land on a step that still makes sense (no time held → no "Tus datos").
  const chosenCount = lines.length;
  useEffect(() => {
    canShow.current = (target) => {
      if (target === "details" && !heldQuote) return chosenCount ? "time" : "service";
      if (target === "time" && !chosenCount) return "service";
      return target;
    };
  }, [heldQuote, chosenCount]);

  // 1.22: she already chose in the details window: open on the days and, if she tapped a time, take it.
  const arrival = useRef(initialStep === "time" && (preselected.length > 0 || preselectedBundles.length > 0));
  const wantedStart = useRef(arrival.current ? initialStartAt ?? "" : "");
  useEffect(() => {
    if (!arrival.current) return;
    arrival.current = false;
    queueMicrotask(() => { remember("time", "push"); setStep("time"); stepsRef.current?.scrollIntoView({ block: "start" }); });
  }, []);
  useEffect(() => {
    if (availability !== "ready" || !wantedStart.current) return;
    const startAt = wantedStart.current;
    wantedStart.current = "";
    const plan = shownPlans.find((item) => item.startAt === startAt);
    queueMicrotask(() => { if (plan) void selectPlan(plan); else setNotice(t("Ese horario ya no está disponible. Elige otro.")); });
    // Only once, when the times of that day arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availability]);

  function scrollToSteps() {
    // Bring the step list to the top (the welcome above it was already read), not the page top.
    const steps = stepsRef.current;
    if (steps) steps.scrollIntoView({ behavior: "smooth", block: "start" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goTo(next: Step) {
    // Each step forward gets its own entry in the browser history, so the phone's Back gesture
    // returns to the previous step instead of leaving the booking (and losing her choices).
    remember(next, STEP_ORDER.indexOf(next) > STEP_ORDER.indexOf(stepRef.current) ? "push" : "replace");
    setError(""); setStep(next);
    scrollToSteps();
  }

  /** A step change the form makes on its own (an expired hold, a time just taken). */
  function showStep(next: Step) {
    remember(next, "replace");
    setStep(next);
  }

  function toggleService(id: string) {
    setError("");
    if (inBundle.has(id)) return;
    if (!serviceIds.includes(id) && lines.length >= MAX_SERVICES) { setError(t("Puedes reservar hasta {n} servicios en una visita.", { n: MAX_SERVICES })); return; }
    const adding = !serviceIds.includes(id);
    setServiceIds((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
    if (adding && (offeredWith(id).length || (!lines.length && visitWide.length))) setExtrasFor(id);
  }

  function toggleExtra(line: { serviceId: string; bundleId: string | null }, extraId: string) {
    const key = lineKey(line);
    setExtraPicks((current) => {
      const now = current[key] ?? [];
      return { ...current, [key]: now.includes(extraId) ? now.filter((id) => id !== extraId) : [...now, extraId] };
    });
  }

  function toggleVisitExtra(extraId: string) {
    setVisitExtraIds((current) => (current.includes(extraId) ? current.filter((id) => id !== extraId) : [...current, extraId]));
  }

  function toggleBundle(bundle: CatalogBundle) {
    setError("");
    if (bundleIds.includes(bundle.id)) { setBundleIds((current) => current.filter((id) => id !== bundle.id)); return; }
    if (chosenBundles.some((other) => other.serviceIds.some((id) => bundle.serviceIds.includes(id)))) {
      setError(t("Ese paquete repite un servicio de otro paquete que ya elegiste.")); return;
    }
    const others = lines.filter((line) => !bundle.serviceIds.includes(line.serviceId)).length;
    if (others + bundle.serviceIds.length > MAX_SERVICES) { setError(t("Puedes reservar hasta {n} servicios en una visita.", { n: MAX_SERVICES })); return; }
    // A service already chosen on its own now comes inside the bundle.
    setServiceIds((current) => current.filter((id) => !bundle.serviceIds.includes(id)));
    setBundleIds((current) => [...current, bundle.id]);
    if (bundle.serviceIds.some((id) => offeredWith(id).length) || (!lines.length && visitWide.length)) setExtrasFor(bundle.id);
  }

  async function selectPlan(plan: Plan) {
    const seq = ++selectionSeq.current;
    // Let go of what was held and show nothing as selected until the server confirms this exact visit.
    releaseHold();
    const replaces = [...ownTokens.current].slice(-10);
    const token = randomToken();
    activeToken.current = token;
    ownTokens.current.add(token);
    inFlight.current.add(token);
    clearSelection(); setHoldingPlanId(plan.id); setError("");
    try {
      const response = await fetch("/api/public/holds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, replaces, items: visitOf(plan).items }),
      });
      inFlight.current.delete(token);
      const data = await responseJson<{ quote?: Quote } & ApiError>(response);
      if (response.ok) {
        // The server removed the replaced holds; one whose own request is still travelling stays listed.
        for (const old of replaces) if (!inFlight.current.has(old)) ownTokens.current.delete(old);
      } else {
        ownTokens.current.delete(token); // refused: it never held anything
      }
      if (seq !== selectionSeq.current) {
        if (response.ok) releaseToken(token); // superseded by a newer choice: never shown, slot freed
        return;
      }
      if (!response.ok || !data.quote) {
        // Only a time the server rejected is removed from the list; a dropped connection or a busy server is not.
        if (response.status >= 400 && response.status < 500 && response.status !== 429) setPlans((current) => current.filter((item) => item.id !== plan.id));
        throw new ServerMessage(data.error || t("Ese horario ya no está disponible."));
      }
      if (!sameVisit(data.quote, visitOf(plan))) {
        releaseToken(token);
        throw new ServerMessage(t("No pudimos apartar ese horario. Elígelo de nuevo."));
      }
      setClock(nowMs()); setSelectedPlanId(plan.id); setQuote(data.quote); setHeldToken(token);
      idempotencyKey.current = crypto.randomUUID();
      goTo("details");
    } catch (reason) {
      // A dropped connection may or may not have reached the server: the token stays listed.
      inFlight.current.delete(token);
      if (seq !== selectionSeq.current) return;
      if (activeToken.current === token) activeToken.current = "";
      setError(reason instanceof ServerMessage ? reason.message : t("No pudimos apartar ese horario. Revisa tu conexión e intenta de nuevo."));
    } finally {
      if (seq === selectionSeq.current) setHoldingPlanId("");
    }
  }

  /** Asks the server for the total with her discount. null: nothing to ask, or superseded. */
  const askDiscount = useCallback(async (key: string, signal?: AbortSignal) => {
    const [holdToken, digits] = key.split("|");
    const response = await fetch("/api/public/discounts", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal, cache: "no-store",
      body: JSON.stringify({ holdToken, phone: digits, offerId: gift?.id }),
    });
    const data = await responseJson<{ quote?: Quote; refusal?: string | null } & ApiError>(response);
    if (!response.ok || !data.quote) throw Object.assign(new ServerMessage(data.error || t("No pudimos revisar tus descuentos.")), { code: data.code });
    const answer = { key, quote: data.quote, refusal: data.refusal ?? null };
    setDiscounted(answer);
    return answer;
  }, [gift?.id, t]);
  useEffect(() => {
    if (!discountKey) return;
    const controller = new AbortController();
    // The booking itself checks again, so a failed look-up here only means it is not shown yet.
    const timer = window.setTimeout(() => { askDiscount(discountKey, controller.signal).catch(() => undefined); }, discountKey.endsWith("|") ? 0 : 350);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [discountKey, askDiscount]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedPlan || !heldQuote || !heldToken) { showStep("time"); setError(t("Elige un horario antes de continuar.")); return; }
    if (phoneDigits.length < 10) {
      setError(t("Escribe tu teléfono completo, a 10 dígitos."));
      // The message under the field is where she is looking: take her there.
      const field = (event.currentTarget as HTMLFormElement).elements.namedItem("phone");
      if (field instanceof HTMLInputElement) field.focus();
      return;
    }
    setSubmitting(true); setError(""); setNotice("");
    try {
      // The total she accepts is the one with her discount: look it up now if it isn't here yet.
      const accepted = discountKey ? (deal ?? (await askDiscount(discountKey))).quote : heldQuote;
      const response = await fetch("/api/public/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, phone, email, notes,
          offerId: gift && offerOn ? gift.id : undefined,
          discount: offerOn ? "auto" : "none",
          idempotencyKey: idempotencyKey.current,
          managementToken: managementToken.current,
          holdToken: heldToken,
          expectedVisit: visitOf(selectedPlan),
          policyAccepted: true,
          acceptedQuoteVersion: accepted.version,
        }),
      });
      const data = await responseJson<{ managePath?: string } & ApiError>(response);
      if (data.code === "QUOTE_CHANGED") {
        // Nothing was booked: hold the same time again to show the new total.
        setNotice(t("El precio de tu visita cambió. Revisa el nuevo total y confirma de nuevo."));
        setSubmitting(false);
        setDiscounted(null);
        await selectPlan(selectedPlan);
        return;
      }
      if (data.code && SLOT_GONE_CODES.has(data.code)) {
        releaseHold(); clearSelection(); showStep("time"); setSubmitting(false);
        setError(data.code === "HOLD_EXPIRED" ? t("Tu horario apartado venció. Elige de nuevo; tus datos se conservan.") : t("Ese horario acaba de ocuparse. Elige otro; tus datos se conservan."));
        return;
      }
      if (!response.ok || !data.managePath) throw new Error(data.error || t("No fue posible crear la cita."));
      activeToken.current = "";
      setBooked(true);
      tick(18);
      // Replace, so Back from the confirmation never returns to this filled-in form.
      window.location.replace(lp(data.managePath));
    } catch (reason) {
      if (reason instanceof ServerMessage && SLOT_GONE_CODES.has((reason as { code?: string }).code ?? "")) { releaseHold(); clearSelection(); showStep("time"); }
      setError(userMessage(reason, t("No fue posible crear la cita."))); setSubmitting(false);
    }
  }

  if (!categories.length) {
    return <div className="bk-empty"><h2>{t("Las reservas abren muy pronto")}</h2><p>{t("Estamos preparando nuestro menú de servicios.")}</p></div>;
  }

  const showingBundles = categoryId === BUNDLES_TAB && bundles.length > 0;
  const category = categories.find((item) => item.id === categoryId) || categories[0];
  const tabs = [...categories.map((item) => ({ id: item.id, name: item.name, chosen: categoryServices(item).filter((service) => serviceIds.includes(service.id) && !inBundle.has(service.id)).length })),
    ...(bundles.length ? [{ id: BUNDLES_TAB, name: t("Paquetes"), chosen: bundleIds.length }] : [])];
  const activeTab = showingBundles ? BUNDLES_TAB : category.id;
  const extraLabel = (extra: BookingExtra) => [extra.priceCents ? `+${money(extra.priceCents)}` : t("Sin costo"), extra.durationMinutes ? `+${minutes(extra.durationMinutes)}` : ""].filter(Boolean).join(", ");
  // Checkboxes, Uber Eats style: right under a chosen service, what can go with it.
  const extraChoices = (line: { serviceId: string; bundleId: string | null; extraIds: string[] }, legend: string) => {
    const offered = offeredWith(line.serviceId);
    if (!offered.length) return null;
    return (
      <fieldset className="bk-extras" key={lineKey(line)}>
        <legend>{legend}</legend>
        {offered.map((extra) => (
          <label className="bk-extra" key={extra.id}>
            <input type="checkbox" checked={line.extraIds.includes(extra.id)} onChange={() => toggleExtra(line, extra.id)} data-extra={extra.id} />
            <span className="bk-extra-text"><span>{extra.name}</span>{extra.description && extra.description.trim().toLowerCase() !== extra.name.trim().toLowerCase() ? <small>{extra.description}</small> : null}</span>
            <span className="bk-extra-cost">{extraLabel(extra)}</span>
          </label>
        ))}
      </fieldset>
    );
  };
  const visitChoices = () => (
    <fieldset className="bk-extras" key="visit">
      <legend>{t("Para toda tu visita")}</legend>
      {visitWide.map((extra) => (
        <label className="bk-extra" key={extra.id}>
          <input type="checkbox" checked={chosenVisitExtras.includes(extra.id)} disabled={!lines.length} onChange={() => toggleVisitExtra(extra.id)} data-extra={extra.id} />
          <span className="bk-extra-text"><span>{extra.name}</span>{extra.description && extra.description.trim().toLowerCase() !== extra.name.trim().toLowerCase() ? <small>{extra.description}</small> : null}</span>
          <span className="bk-extra-cost">{extraLabel(extra)}</span>
        </label>
      ))}
    </fieldset>
  );
  // 1.15.2: GS, 27 Dec 21:30 — a separate "Extras" tab was easy to miss. The extras show right
  // under each chosen service (the whole-visit ones under the first), and again at the top of the
  // time step, so every client sees the ones for her services before choosing a time.
  const firstLine = lines[0];
  const isFirst = (line: { serviceId: string; bundleId: string | null }) => Boolean(firstLine) && lineKey(firstLine) === lineKey(line);
  const popular = new Set(popularIds);
  const menuIndex = new Map([...services.keys()].map((id, index) => [id, index]));
  // Selling more, from real menu data: the bundle that saves the most for what she chose…
  const offer = step === "service" ? bestBundleOffer(selected.map((service) => service.id), bundleIds, bundles, services) : null;
  // …and a category not in the visit yet with something another specialist can do meanwhile.
  const fitsAlongside = (service: CatalogService) => lines.length > 0 && !parts.includes(service.groupKey) && extraMinutes(lineServices, service) === 0;
  const sideCategory = lines.length ? categories.find((item) => !parts.includes(item.id) && categoryServices(item).some((service) => !inBundle.has(service.id) && fitsAlongside(service))) : undefined;
  const savedCents = chosenBundles.reduce((total, bundle) => total + Math.max(0, bundle.regularPriceCents - bundle.priceCents), 0);
  const nameList = (ids: string[]) => ids.map((id) => services.get(id)?.name).filter(Boolean).join(t(" y "));
  function openCategory(id: string) {
    setCategoryId(id);
    panelRef.current?.scrollIntoView({ block: "start" });
  }
  // Under what she chose: one line with its extras, which opens the window again.
  const extrasLine = (id: string, own: typeof lines) => {
    const whole = visitWide.length > 0 && own.some(isFirst);
    if (!whole && !own.some((line) => offeredWith(line.serviceId).length)) return null;
    const names = own.flatMap((line) => extrasOf(line)).filter((extra) => whole || !extra.wholeVisit).map((extra) => extra.name);
    return (
      <button type="button" className={`bk-extras-line ${names.length ? "has" : ""}`} onClick={() => setExtrasFor(id)} data-testid="extras-line">
        {names.length ? <><span>{names.map((name) => `+ ${name}`).join(", ")}</span><u>{t("Cambiar")}</u></> : <u>{t("+ Agregar extras")}</u>}
      </button>
    );
  };
  const extrasLines = extrasFor ? lines.filter((line) => line.bundleId === extrasFor || (!line.bundleId && line.serviceId === extrasFor)) : [];
  const extrasName = extrasFor ? services.get(extrasFor)?.name ?? bundleById.get(extrasFor)?.name ?? "" : "";
  const extrasChosen = extrasLines.flatMap((line) => extrasOf(line)).length;
  const topBundles = chosenBundles.filter((bundle) => onTop.includes(bundle.id));
  const topServices = selected.filter((service) => onTop.includes(service.id));
  const hasTop = topBundles.length + topServices.length > 0;
  const notOnTop = (item: { id: string }) => !topServices.some((service) => service.id === item.id) && !topBundles.some((bundle) => bundle.id === item.id);
  const serviceRow = (service: CatalogService) => {
    const chosen = serviceIds.includes(service.id) && !inBundle.has(service.id);
    const bundled = inBundle.get(service.id);
    const cover = service.photos[0];
    return (
      <li className={`bk-item ${chosen || bundled ? "chosen" : ""} ${openInfo.includes(service.id) ? "info-open" : ""}`} key={service.id}>
        {cover ? (
          <button type="button" className="bk-thumb" onClick={() => setLightbox({ photos: service.photos, label: service.name, index: 0 })} aria-label={service.photos.length === 1 ? t("Ver la foto de {name}", { name: service.name }) : t("Ver las {n} fotos de {name}", { n: service.photos.length, name: service.name })}>
            <img src={cover.url} alt="" width={cover.width} height={cover.height} loading="lazy" />
            {service.photos.length > 1 ? <span>{service.photos.length}</span> : null}
          </button>
        ) : <span className="bk-thumb empty" aria-hidden="true"><ServiceArt name={service.name} index={menuIndex.get(service.id) ?? 0} /></span>}
        <button type="button" className="bk-pick" aria-pressed={chosen || Boolean(bundled)} disabled={Boolean(bundled)} onClick={() => toggleService(service.id)} data-service={service.id}>
          <span className="bk-pick-text">
            <strong>{service.name}</strong>
            {shortDescription(service.description) ? <small>{shortDescription(service.description)}</small> : null}
            {openInfo.includes(service.id) && splitDescription(service.description).includes.length ? <small className="bk-includes">{splitDescription(service.description).includes.join(" · ")}</small> : null}
            <span className="bk-facts"><span>{minutes(service.durationMinutes)}</span><b>{money(service.priceCents)}</b></span>
            {popular.has(service.id) || (!chosen && !bundled && fitsAlongside(service)) ? (
              <span className="bk-tags">
                {popular.has(service.id) ? <em className="bk-tag">{t("Lo más pedido")}</em> : null}
                {!chosen && !bundled && fitsAlongside(service) ? <em className="bk-tag fits">{t("Sin tiempo extra")}</em> : null}
              </span>
            ) : null}
            {bundled ? <small className="bk-deposit-note">{t("Incluido en tu paquete {name}", { name: bundled.name })}</small> : null}
          </span>
          <span className="bk-check" aria-hidden="true">{chosen || bundled ? "✓" : "+"}</span>
        </button>
        {service.description && ((shortDescription(service.description) ?? "").length > 70 || splitDescription(service.description).includes.length) ? (
          <button type="button" className="text-button bk-info" aria-expanded={openInfo.includes(service.id)} onClick={() => toggleInfo(service.id)}>
            {openInfo.includes(service.id) ? t("Ocultar detalles") : t("Ver detalles")}<span className="sr-only">: {service.name}</span>
          </button>
        ) : null}
        {chosen ? extrasLine(service.id, lines.filter((line) => line.serviceId === service.id && !line.bundleId)) : null}
      </li>
    );
  };
  const bundleRow = (bundle: CatalogBundle) => {
    const chosen = bundleIds.includes(bundle.id);
    const cover = bundle.photos[0];
    const names = bundle.serviceIds.map((id) => services.get(id)?.name).filter(Boolean).join(" + ");
    const saving = bundle.regularPriceCents - bundle.priceCents;
    return (
      <li className={`bk-item ${chosen ? "chosen" : ""} ${openInfo.includes(bundle.id) ? "info-open" : ""}`} key={bundle.id}>
        {cover ? (
          <button type="button" className="bk-thumb" onClick={() => setLightbox({ photos: bundle.photos, label: bundle.name, index: 0 })} aria-label={t("Ver fotos de {name}", { name: bundle.name })}>
            <img src={cover.url} alt="" width={cover.width} height={cover.height} loading="lazy" />
            {bundle.photos.length > 1 ? <span>{bundle.photos.length}</span> : null}
          </button>
        ) : <span className="bk-thumb empty" aria-hidden="true"><ServiceArt name={bundle.name} index={bundles.indexOf(bundle)} pack /></span>}
        <button type="button" className="bk-pick" aria-pressed={chosen} onClick={() => toggleBundle(bundle)} data-bundle={bundle.id}>
          <span className="bk-pick-text">
            <strong>{bundle.name}</strong>
            <small>{shortDescription(bundle.description) || names}</small>
            {bundle.description ? <small className="bk-includes">{t("Incluye {names}", { names })}</small> : null}
            <span className="bk-facts"><span>{minutes(bundle.durationMinutes)}</span><b>{money(bundle.priceCents)}</b>{saving > 0 ? <s>{money(bundle.regularPriceCents)}</s> : null}</span>
          </span>
          <span className="bk-check" aria-hidden="true">{chosen ? "✓" : "+"}</span>
        </button>
        {(bundle.description || names).length > 70 ? (
          <button type="button" className="text-button bk-info" aria-expanded={openInfo.includes(bundle.id)} onClick={() => toggleInfo(bundle.id)}>
            {openInfo.includes(bundle.id) ? t("Ocultar detalles") : t("Ver detalles")}<span className="sr-only">: {bundle.name}</span>
          </button>
        ) : null}
        {chosen ? extrasLine(bundle.id, lines.filter((line) => line.bundleId === bundle.id)) : null}
      </li>
    );
  };
  const days = Array.from({ length: 21 }, (_, index) => addDays(today, index)).filter((day) => day <= maxDate);
  const periods = [[t("Mañana"), 0, 12, t("Horarios de la mañana")], [t("Tarde"), 12, 17, t("Horarios de la tarde")], [t("Noche"), 17, 24, t("Horarios de la noche")]] as const;
  const hourOf = (plan: Plan) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date(plan.startAt)));
  const stepIndex = { service: 0, time: 1, details: 2 }[step];
  const minutes = (total: number) => (total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ""}`);

  return (
    <form className="bk" onSubmit={submit}>
      <ol className="bk-steps numbered" aria-label={t("Pasos de tu reserva")} ref={stepsRef}>
        {[t("Servicio"), lang === "en" ? "Time" : "Horario", t("Tus datos")].map((label, index) => (
          <li key={label} aria-current={index === stepIndex ? "step" : undefined} className={index < stepIndex ? "done" : ""}>
            {index < stepIndex ? <button type="button" onClick={() => goTo((["service", "time", "details"] as const)[index])}>{label}</button> : <span>{label}</span>}
          </li>
        ))}
      </ol>

      {gift && step !== "details" ? (
        <div className="bk-gift" data-testid="booking-offer">
          <Icon name="gift" />
          <p><strong>{gift.value ? `${gift.value} ` : ""}{gift.title}</strong><span>{gift.detail ? `${gift.detail}. ` : ""}{gift.priced ? t("Se resta solo en tu total, antes de confirmar.") : t("Se anota en tu cita y te lo damos en el estudio.")}</span></p>
        </div>
      ) : null}

      {error ? <p className="alert error" role="alert">{error}{availability === "error" ? <> <button type="button" className="text-button" onClick={() => setAvailabilityRetry((value) => value + 1)}>{t("Reintentar")}</button></> : null}</p> : null}
      {notice && step === "time" ? <p className="notice notice-warm" role="status">{notice}</p> : null}

      <div className="bk-layout">
        <div className="bk-main">
          {step === "service" ? (
            <section className="bk-panel">
              {hasTop ? (
                <div className="bk-yours" data-testid="already-chosen">
                  <h2>{t("Ya elegiste")}</h2>
                  <ul className="bk-list">{topBundles.map(bundleRow)}{topServices.map(serviceRow)}</ul>
                </div>
              ) : null}
              <h2 className={`bk-title ${hasTop ? "bk-title-more" : "bk-title-service"}`} ref={panelRef}>{hasTop ? t("¿Quieres agregar algo más?") : t("¿Qué te consentimos hoy?")}</h2>
              {tabs.length > 1 ? (
                <div className="bk-cats" role="tablist" aria-label={t("Categorías")}>
                  <GlidePill active={activeTab} />
                  {tabs.map((item) => (
                    <button type="button" role="tab" key={item.id} aria-selected={item.id === activeTab} onClick={() => setCategoryId(item.id)}>
                      {item.name}{item.chosen ? <span className="bk-count" aria-label={item.chosen === 1 ? t("1 elegido") : t("{n} elegidos", { n: item.chosen })}>{item.chosen}</span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
              {showingBundles ? (
                <div className="bk-sub">
                  <p className="bk-quiet">{t("Servicios juntos a un precio especial. Manos y pies se hacen al mismo tiempo, con dos especialistas.")}</p>
                  <ul className="bk-list">{bundles.filter(notOnTop).map(bundleRow)}</ul>
                </div>
              ) : (
                <>
                  {/* Groups first; services without a subcategory last, under their own heading. */}
                  {category.subcategories.filter((sub) => sub.services.some(notOnTop)).map((sub) => (
                    <div className="bk-sub" key={sub.id}>
                      <h3>{sub.name}</h3>
                      <ul className="bk-list">{sub.services.filter(notOnTop).map(serviceRow)}</ul>
                    </div>
                  ))}
                  {category.services.some(notOnTop) ? (
                    <div className="bk-sub">
                      {category.subcategories.length ? <h3>{t("Más servicios")}</h3> : null}
                      <ul className="bk-list">{category.services.filter(notOnTop).map(serviceRow)}</ul>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {step === "time" ? (
            <section className="bk-panel">
              <h2 className="bk-title bk-title-time">{t("¿Cuándo te esperamos?")}</h2>
              {specialists.length && (pickWho || chosenTechnician) ? (
                <fieldset className="bk-field">
                  <legend>{together ? t("Con quién ({part})", { part: partName(parts[0]) }) : t("Con quién")}</legend>
                  {together ? <p className="bk-quiet">{t("{parts} lo hace otra especialista al mismo tiempo.", { parts: parts.slice(1).map(partName).join(t(" y ")) })}</p> : null}
                  <div className="bk-chips bk-chips-row bk-who-chips">
                    {[{ id: "", name: t("Sin preferencia") }, ...specialists].map((technician) => (
                      <button type="button" key={technician.id || "any"} aria-pressed={chosenTechnician === technician.id} onClick={() => setTechnicianId(technician.id)}>{technician.name}</button>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <fieldset className="bk-field">
                <legend>{t("Qué día")}</legend>
                <div className="bk-days">
                  <GlidePill active={date} />
                  {days.map((day) => {
                    const kind = dayKinds.key === dotsKey ? dayKinds.kinds[day] : undefined;
                    const full = kind ? FULL_LABELS[kind] : undefined;
                    // 1.19: a nearly full day says how many times are left (real count, 1 to 3).
                    const left = kind && !full ? dayKinds.free[day] : undefined;
                    const few = left !== undefined && left >= 1 && left <= 3 ? left : null;
                    return (
                      <button type="button" key={day} aria-pressed={date === day} onClick={() => setDate(day)} className={full ? "day-full" : few ? "day-few" : undefined} data-kind={kind}>
                        <small>{dayLabel(day, { weekday: "short" }).replace(".", "")}</small>
                        {/* The spoken name starts with the visible text ("sáb 26"), so voice control finds it, then adds the month. */}
                        <strong>{dayLabel(day, { day: "numeric" })}</strong><span className="sr-only">{lang === "en" ? " " : " de "}{dayLabel(day, { month: "long" })}</span>
                        {/* A dot means there are times; a full day says so in words. */}
                        {full ? <em className="bk-day-full">{t(full)}</em> : few ? <em className="bk-day-few">{few === 1 ? t("queda 1") : t("quedan {n}", { n: few })}</em> : <i className={`bk-dot ${kind ? "dot-open" : "dot-unknown"}`} aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {/* Any other day: the phone's own date picker, behind one button at the end of the row. */}
                  <label className={`bk-day-more ${days.includes(date) ? "" : "chosen"}`}>
                    <small>{days.includes(date) ? t("Más") : dayLabel(date, { weekday: "short" }).replace(".", "")}</small>
                    <strong>{days.includes(date) ? t("fechas") : `${dayLabel(date, { day: "numeric" })} ${dayLabel(date, { month: "short" }).replace(".", "")}`}</strong>
                    <input type="date" aria-label={t("Otra fecha")} min={today} max={maxDate} value={date}
                      onClick={(event) => { try { event.currentTarget.showPicker?.(); } catch { /* the browser opens its own picker */ } }}
                      onChange={(event) => event.target.value && setDate(event.target.value)} />
                  </label>
                </div>
              </fieldset>
              {specialists.length > 1 && !pickWho && !chosenTechnician ? (
                <p className="bk-who-line"><button type="button" className="text-button" onClick={() => setPickWho(true)}>{t("¿Prefieres a alguien?")}</button></p>
              ) : null}
              <div className="bk-field" aria-live="polite">
                <p className="bk-legend">{dayLabel(date, { weekday: "long", day: "numeric", month: "long" })}</p>
                {/* Said once, instead of "Ahorras 1 h" on every time. */}
                {together && availability === "ready" && listedPlans.some((plan) => plan.mode !== "sequential") ? (
                  <p className="bk-quiet bk-together-note">{t("{parts} a la vez, con dos especialistas.", { parts: parts.map(partName).join(t(" y ")) })}</p>
                ) : null}
                {/* Real count of the times on screen: a short list is worth saying. */}
                {availability === "ready" && shownPlans.length > 0 && shownPlans.length <= 4 ? (
                  <p className="bk-scarce">{shownPlans.length === 1 ? t("Solo queda 1 horario este día") : t("Solo quedan {n} horarios este día", { n: shownPlans.length })}</p>
                ) : null}
                {availability === "loading" ? <><p className="sr-only">{t("Buscando horarios…")}</p><div className="time-grid skeleton" aria-hidden="true">{Array.from({ length: 9 }, (_, index) => <span key={index} />)}</div></> : null}
                {(() => {
                  // NAIL-901 near miss: this day only fits one after the other; another day both at once.
                  if (availability !== "ready" || parts.length < 2 || dayKinds.key !== dotsKey || dayKinds.kinds[date] !== "sequential") return null;
                  const duoDay = days.find((day) => day > date && dayKinds.kinds[day] === "duo");
                  if (!duoDay) return null;
                  return (
                    <p className="bk-near-miss" role="note">
                      {t("Este día van uno después de otro. A la vez, hay lugar el")}{" "}
                      <button type="button" className="text-button" onClick={() => setDate(duoDay)}>{dayLabel(duoDay, { weekday: "long", day: "numeric", month: "short" })}</button>.
                    </p>
                  );
                })()}
                {availability === "ready" && !plans.length ? (
                  <div className="bk-none">
                    <p>{chosenTechnician ? t("No quedan horarios este día con {name}.", { name: specialists.find((item) => item.id === chosenTechnician)?.name ?? "" }) : t("No quedan horarios este día.")}</p>
                    {chosenTechnician && otherTimes.key === requestKey && otherTimes.count > 0 ? (
                      <p className="bk-near-miss">
                        {otherTimes.count === 1 ? t("Con otra especialista sí hay 1 horario este día.") : t("Con otra especialista sí hay {n} horarios este día.", { n: otherTimes.count })}{" "}
                        <button type="button" className="text-button" onClick={() => setTechnicianId("")}>{t("Ver sin preferencia")}</button>
                      </p>
                    ) : null}
                    {nextDates.length ? (
                      <>
                        <p className="bk-quiet">{t("Próximos días con horario:")}</p>
                        <div className="bk-chips">{nextDates.map((day) => <button type="button" key={day} onClick={() => setDate(day)}>{dayLabel(day, { weekday: "long", day: "numeric", month: "short" })}</button>)}</div>
                      </>
                    ) : <p className="bk-quiet">{t("Prueba otra fecha o escríbenos y te buscamos un espacio.")}</p>}
                  </div>
                ) : null}
                {periods.map(([label, from, to, groupLabel]) => {
                  const group = listedPlans.filter((plan) => hourOf(plan) >= from && hourOf(plan) < to);
                  if (!group.length) return null;
                  return (
                    <div className="bk-period" key={label}>
                      <h3>{label}</h3>
                      <div className="time-grid handoff" role="group" aria-label={groupLabel}>
                        {group.map((plan) => (
                          <button type="button" key={plan.id} className={`visit-plan-option ${selectedPlanId === plan.id ? "selected" : ""}`} aria-pressed={selectedPlanId === plan.id} aria-busy={holdingPlanId === plan.id}
                            data-start={plan.startAt} data-technicians={plan.items.map((item) => item.technicianId).join(",")} onClick={() => selectPlan(plan)} disabled={holdingPlanId === plan.id}>
                            <strong>{timeOf(plan.startAt)}</strong>
                            <small>{holdingPlanId === plan.id ? t("Apartando…") : t("hasta {time}", { time: timeOf(plan.endAt) })}</small>
                            {plan.visitDurationMinutes > shortestVisit ? <em className="plan-length">{minutes(plan.visitDurationMinutes)}</em> : null}
                            {plan.mode === "sequential" ? <em className="plan-sequence">{t("Uno después de otro")}</em> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
                {hidingGaps ? (
                  <button type="button" className="text-button more-times" onClick={() => setAllTimes(true)}>{shownPlans.length - tightPlans.length === 1 ? t("Ver 1 horario más") : t("Ver {n} horarios más", { n: shownPlans.length - tightPlans.length })}</button>
                ) : null}
                {/* NAIL-503: if a time opens this day, the studio writes to her on WhatsApp. */}
                {availability === "ready" && lines.length ? (
                  waitDone.includes(date) ? (
                    <p className="bk-wait-done" role="status">{t("Listo: si se libera un horario el {day}, te escribimos por WhatsApp.", { day: dayLabel(date, { weekday: "long", day: "numeric" }) })}</p>
                  ) : waitOpen ? (
                    <div className="bk-wait" role="group" aria-label={t("Avisarme si se libera un horario")}
                      onKeyDown={(event) => { if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") { event.preventDefault(); void joinWaitlist(); } }}>
                      <p><strong>{t("Te avisamos si se libera un horario")}</strong> {t("el {day}.", { day: dayLabel(date, { weekday: "long", day: "numeric", month: "long" }) })}</p>
                      <label>{t("Nombre")}<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" minLength={2} maxLength={120} /></label>
                      <label>WhatsApp<input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" /></label>
                      {waitError ? <p className="form-error" role="alert">{waitError}</p> : null}
                      <div className="bk-wait-actions">
                        <button type="button" className="button small" onClick={() => void joinWaitlist()} disabled={waitSending || phone.replace(/\D/g, "").length < 10 || name.trim().length < 2}>{waitSending ? t("Guardando…") : t("Avísame")}</button>
                        <button type="button" className="text-button" onClick={() => setWaitOpen(false)}>{t("Ahora no")}</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="text-button bk-wait-open" onClick={() => setWaitOpen(true)}>
                      {plans.length ? t("¿No está tu hora? Avísame si se libera") : t("Avísame si se libera un horario este día")}
                    </button>
                  )
                ) : null}
              </div>
              {heldQuote ? <p className="hold-banner" role="status">{t("Apartamos este horario para ti por {time} min.", { time: `${Math.floor(holdSeconds / 60)}:${String(holdSeconds % 60).padStart(2, "0")}` })}</p> : null}
            </section>
          ) : null}

          {step === "details" && selectedPlan && heldQuote ? (
            <section className="bk-panel bk-details">
              <h2 className="bk-title bk-title-details">{t("Tus datos")}</h2>
              <section className="bk-review price-summary" aria-label={t("Resumen de tu visita")}>
                <div className="bk-review-head">
                  <p className="summary-when" data-testid="summary-when" data-start={heldQuote.items[0]?.startAt}>{longDay(selectedPlan.startAt)}<span>{timeOf(selectedPlan.startAt)} – {timeOf(selectedPlan.endAt)}</span></p>
                  <button type="button" className="text-button" onClick={() => goTo("time")}>{t("Cambiar horario")}</button>
                </div>
                <dl>
                  {chosenBundles.map((bundle) => (
                    <div key={bundle.id}>
                      <dt>{t("Paquete {name}", { name: bundle.name })}
                        <small>{selectedPlan.items.filter((item) => item.bundleId === bundle.id).map((item) => item.serviceName).join(" + ")}</small>
                      </dt>
                      <dd>{money(bundle.priceCents)}</dd>
                    </div>
                  ))}
                  {selectedPlan.items.filter((item) => !item.bundleId).map((item) => (
                    <div key={item.position}><dt>{item.serviceName}</dt><dd>{money(item.priceCents - extrasOf(item).reduce((sum, extra) => sum + extra.priceCents, 0))}</dd></div>
                  ))}
                  {selectedPlan.items.flatMap((item) => extrasOf(item).map((extra) => (
                    <div key={`${item.position}-${extra.id}`} className="bk-review-extra" data-testid="summary-extra"><dt>+ {extra.name}<small>{extra.wholeVisit ? t("para tu visita") : t("con {name}", { name: item.serviceName })}{extra.durationMinutes ? `, ${minutes(extra.durationMinutes)}` : ""}</small></dt><dd>{extra.priceCents ? money(extra.priceCents) : t("Sin costo")}</dd></div>
                  )))}
                  {shownQuote!.discount ? (
                    <div className="bk-discount" data-testid="summary-discount">
                      <dt>{lang === "en" ? shownQuote!.discount.labelEn : shownQuote!.discount.label}<small><button type="button" className="text-button" onClick={() => setOfferOn(false)}>{t("Guardarlo para otra cita")}</button></small></dt>
                      <dd>−{money(shownQuote!.discount.cents)}</dd>
                    </div>
                  ) : null}
                  <div className="total"><dt>{t("Total")}<small>{t("lo pagas en el salón")}</small></dt><dd data-testid="final-total">{shownQuote!.discount ? <s>{money(heldQuote.totalCents)}</s> : null}<RollNumber value={money(shownQuote!.totalCents)} /></dd></div>
                  {shownQuote!.depositCents > 0 ? (
                    <div className="due-now"><dt>{t("Anticipo para confirmar")}</dt><dd data-testid="deposit-due"><RollNumber value={money(shownQuote!.depositCents)} /></dd></div>
                  ) : null}
                </dl>
                {!offerOn ? <p className="bk-quiet bk-deal-note">{t("Reservas sin descuento.")} <button type="button" className="text-button" onClick={() => setOfferOn(true)}>{t("Usar mi descuento")}</button></p> : null}
                {offerOn && gift?.priced && deal?.refusal && REFUSALS[deal.refusal] ? <p className="bk-quiet bk-deal-note" role="status" data-testid="offer-refusal">{t(REFUSALS[deal.refusal], { offer: `${gift.value} ${gift.title}` })}</p> : null}
                <p className="bk-quiet">{shownQuote!.depositCents > 0
                  ? t("Se confirma al recibir el anticipo; tienes {n} min para enviarlo.", { n: settings.paymentHoldMinutes })
                  : t("Se confirma al reservar.")}</p>
              </section>
              <div className="field-grid">
                <label>{t("Nombre completo")}<input name="name" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} autoComplete="name" /></label>
                <label>{t("Teléfono")}<input name="phone" aria-label={t("Teléfono")} value={phone} onChange={(event) => setPhone(event.target.value)} required minLength={10} maxLength={30} inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" aria-invalid={phoneIncomplete || undefined} aria-describedby="phone-hint" />
                  {phoneIncomplete
                    ? <small className="field-error" id="phone-hint" data-testid="phone-hint">{t("Escribe tu teléfono completo, a 10 dígitos (ej. 33 1234 5678).")}</small>
                    : <small className="field-hint" id="phone-hint">{t("Te escribiremos por WhatsApp a este número.")}</small>}</label>
              </div>
              <details className="bk-more" open={Boolean(email || notes)}>
                <summary>{t("Agregar correo o una nota para el salón (opcional)")}</summary>
                <div className="field-grid">
                  <label>{t("Correo")}<input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
                  <label>{t("Nota para el salón")}<textarea name="notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} placeholder={t("Diseño, color, retiro previo o lo que debamos saber")} /></label>
                </div>
              </details>
              {/* 1.17.1: no checkbox to tick; the button itself accepts the policy, written right under it. */}
              {/* 1.29: the button itself shows the progress, and a check once the visit is saved. */}
              <button className={`button large full to-progress ${booked ? "done" : submitting ? "busy" : ""}`} disabled={submitting} aria-live="polite">{booked ? <><Icon name="check" />{t("¡Listo!")}</> : submitting ? t("Reservando…") : t("Reservar mi cita")}</button>
              <p className="hold-banner" role="timer">{t("Tu horario sigue apartado por {time} min.", { time: `${Math.floor(holdSeconds / 60)}:${String(holdSeconds % 60).padStart(2, "0")}` })}</p>
              <p className="bk-policy-line">{t("Al reservar aceptas la política del estudio: cancelas en línea {window}.", { window: cancellationWindow(settings.cancellationCutoffHours, lang) })} {changePolicy(lang)}</p>
            </section>
          ) : null}
        </div>

        {step !== "details" ? (
          <aside className={`bk-bar ${lines.length ? "" : "is-empty"} ${step === "time" ? "on-time" : ""}`} aria-label={t("Tu visita")}>
            <h2 className="bk-bar-title">{t("Tu visita")}</h2>
            {lines.length ? (
              <ul className="bk-bar-list">
                {chosenBundles.map((bundle) => <li key={bundle.id}><span>{t("Paquete {name}", { name: bundle.name })}</span><span>{money(bundle.priceCents)}</span></li>)}
                {selected.map((service) => <li key={service.id}><span>{service.name}</span><span>{money(service.priceCents)}</span></li>)}
                {lines.flatMap((line) => extrasOf(line).map((extra) => (
                  <li key={`${lineKey(line)}-${extra.id}`} className="bk-bar-extra" data-testid="bar-extra"><span>+ {extra.name}</span><span>{extra.priceCents ? money(extra.priceCents) : t("Sin costo")}</span></li>
                )))}
              </ul>
            ) : <p className="bk-bar-hint">{t("Elige uno o más servicios. Manos y pies se pueden hacer al mismo tiempo.")}</p>}
            <div className="bk-bar-text">
              <strong>{[...chosenBundles.map((bundle) => t("Paquete {name}", { name: bundle.name })), ...selected.map((service) => service.name)].join(" + ")}{extrasCount ? ` + ${extrasCount === 1 ? "1 extra" : `${extrasCount} extras`}` : ""}</strong>
              <span data-testid="visit-length">{minutes(listedMinutes)}{together ? t(", al mismo tiempo") : ""}</span>
              <span className="bk-bar-total" data-testid="bar-total"><RollNumber value={money(listedTotal)} /></span>
            </div>
            {together && lines.length ? <p className="bk-bar-note">{t("{parts} al mismo tiempo, con dos especialistas.", { parts: parts.map(partName).join(t(" y ")) })}</p> : null}
            {expectedDeposit > 0 && lines.length ? <p className="bk-bar-note">{t("Anticipo para confirmar: {amount}", { amount: money(expectedDeposit) })}</p> : null}
            {savedCents > 0 ? <p className="bk-bar-note bk-saving">{t("Ahorras {amount} con tu paquete.", { amount: money(savedCents) })}</p> : null}
            {/* One suggestion at a time, always here: the bundle that saves her money, else the other zona. */}
            {step === "service" && offer ? (
              <button type="button" className="bk-nudge" onClick={() => { setOnTop((current) => [...current, offer.bundle.id]); toggleBundle(bundleById.get(offer.bundle.id)!); }}>
                {offer.kind === "switch"
                  ? t("Ahorra {amount}: cambia al paquete {name}", { amount: money(offer.savingCents), name: offer.bundle.name })
                  : t("+ {names} por solo {extra} (ahorras {saving})", { names: nameList(offer.missingIds), extra: money(offer.extraCents), saving: money(offer.savingCents) })}
              </button>
            ) : step === "service" && sideCategory ? (
              <button type="button" className="bk-nudge" onClick={() => openCategory(sideCategory.id)}>{t("+ Agrega {name} sin alargar tu visita", { name: lang === "en" ? sideCategory.name : sideCategory.name.toLowerCase() })}</button>
            ) : null}
            {step === "service" ? (
              <div className="bk-bar-actions">
                <button type="button" className="button" disabled={!lines.length} onClick={() => goTo("time")}>{t("Elegir horario")}</button>
              </div>
            ) : (
              <div className="bk-bar-actions">
                <button type="button" className="text-button" onClick={() => goTo("service")}>{t("Cambiar")}</button>
                {/* Tapping a time already moves on; until then the button says what to do. */}
                <button type="button" className="button" disabled={!heldQuote} onClick={() => goTo("details")}>{heldQuote ? t("Continuar") : t("Elige un horario")}</button>
              </div>
            )}
          </aside>
        ) : null}
      </div>

      <dialog ref={extrasWindow} className="bk-sheet" aria-labelledby="extras-title" onClose={extrasClosed} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        {extrasFor ? (
          <div className="bk-sheet-box">
            <h2 id="extras-title" ref={extrasTitle} tabIndex={-1}>{t("¿Agregas un extra?")}</h2>
            <p className="bk-sheet-for">{extrasName}</p>
            {extrasLines.map((line) => extraChoices(line, extrasLines.length > 1 ? t("Agrega a {name}", { name: services.get(line.serviceId)?.name ?? t("este servicio") }) : t("Agrega a tu {name}", { name: services.get(line.serviceId)?.name ?? "" })))}
            {visitWide.length && extrasLines.some(isFirst) ? visitChoices() : null}
            <div className="bk-sheet-foot">
              <p aria-live="polite"><strong><RollNumber value={money(listedTotal)} /></strong><span>{minutes(listedMinutes)}</span></p>
              <button type="button" className="button" onClick={() => extrasWindow.current?.close()}>{extrasChosen ? t("Listo") : t("Seguir sin extras")}</button>
            </div>
          </div>
        ) : null}
      </dialog>
      {lightbox ? <PhotoLightbox photos={lightbox.photos} start={lightbox.index} label={lightbox.label} onClose={() => setLightbox(null)} /> : null}
    </form>
  );
}
