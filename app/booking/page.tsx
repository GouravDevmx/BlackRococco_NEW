import type { Metadata } from "next";
import BookingForm from "@/components/BookingForm";
import { popularServiceIds } from "@/lib/booking/availability-service";
import { bookingExtras } from "@/lib/booking/extras";
import { db } from "@/lib/db";
import { contactChannel } from "@/lib/contact";
import { cancellationWindow } from "@/lib/policy-copy";
import { formatMoney } from "@/lib/format-money";
import { publicCatalog } from "@/lib/public-catalog";
import { getSalonSettings } from "@/lib/settings";
import { addLocalDays, isValidLocalDate, localToday } from "@/lib/timezone";
import { homeContent } from "@/lib/home-content";
import { liveOffers, offerRule, offerText } from "@/lib/offers";
import { localizeCatalog, localizeExtras, menuEnglish } from "@/lib/menu-english";
import { pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const lang = await currentLang();
  return {
    title: tr(lang, "Reserva tu cita de uñas en línea"),
    description: tr(lang, "Elige manicura, gelish, pedicura o un paquete, ve los horarios libres y el precio exacto, y reserva en 2 minutos. Estudio de uñas en Zapopan, Guadalajara."),
    alternates: pageAlternates(lang, "/booking"),
  };
}

export default async function BookingPage({ searchParams }: { searchParams: Promise<{ service?: string; paquete?: string; date?: string; extras?: string; paso?: string; hora?: string; oferta?: string }> }) {
  const lang = await currentLang();
  const t = (es: string, vars?: Record<string, string | number>) => tr(lang, es, vars);
  const [rawCatalog, settings, query, popular, rawExtras, english] = await Promise.all([
    publicCatalog(),
    getSalonSettings(),
    searchParams,
    popularServiceIds().catch(() => [] as string[]),
    // 1.15: extras live only on this page, never on the home page.
    bookingExtras(db).catch(() => []),
    lang === "en" ? menuEnglish() : Promise.resolve(new Map()),
  ]);
  const { categories, technicians, bundles } = localizeCatalog(rawCatalog, lang, english);
  const extras = localizeExtras(rawExtras, lang, english);
  // 1.25: the offer she tapped, while it is running. 1.26: its discount comes off by itself.
  const offer = query.oferta ? liveOffers(homeContent(settings.homeContent).offers, settings.timezone).find((item) => item.id === query.oferta) : undefined;
  const today = localToday(settings.timezone);
  const maxDate = addLocalDays(today, settings.bookingHorizonDays);
  const initialDate = query.date && isValidLocalDate(query.date) && query.date >= today && query.date <= maxDate ? query.date : undefined;
  // The same cancellation words as the booking summary and the visit page ("hasta 2 días antes").
  const cancelWindow = settings.cancellationCutoffHours > 0 ? cancellationWindow(settings.cancellationCutoffHours, lang).replace(lang === "en" ? " your appointment" : " de tu cita", "") : "";
  const amount = settings.depositMode === "PERCENT" && settings.depositPercent > 0
    ? `${settings.depositPercent}%`
    : settings.depositMode === "FIXED" && settings.depositFixedCents > 0 ? formatMoney(settings.depositFixedCents, settings.locale, settings.currency) : "";
  const deposit = amount ? (lang === "en" ? amount : settings.depositMode === "PERCENT" ? `del ${amount}` : `de ${amount}`) : "";
  const promises = [
    t("Precio exacto antes de confirmar"),
    cancelWindow ? t("Cancela en línea {window}", { window: cancelWindow }) : t("Cancela en línea"),
    ...(deposit ? [settings.depositSmart ? t("Anticipo {amount} solo en citas largas o con dos especialistas", { amount: deposit }) : t("Anticipo {amount} para confirmar tu cita", { amount: deposit })] : []),
    t("Atención solo con cita"),
  ];
  const short = [...(deposit ? [t("Anticipo {amount}", { amount: deposit })] : [t("Precio exacto")]), ...(cancelWindow ? [t("cancela {window}", { window: cancelWindow })] : [])];
  const help = contactChannel({ whatsapp: settings.whatsapp, phone: settings.phone, message: lang === "en" ? `Hi, I have a question before booking at ${settings.name}.` : `Hola, tengo una duda antes de reservar en ${settings.name}.` });

  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container">
          <h1>{t("Reserva tu cita")}</h1>
          <p className="booking-lead">{t("Elige tu servicio, el día y la hora. Toma menos de dos minutos.")}</p>
          {/* Promises taken from the salon's real rules. On phones they shrink to one line (1.17.1). */}
          <ul className="booking-promises" aria-label={t("Así reservas")}>
            {promises.map((promise) => <li key={promise}>{promise}</li>)}
          </ul>
          <p className="booking-promises-line">{short.join(" · ")}</p>
          {help.kind !== "none" ? (
            <p className="booking-help">{t("¿Dudas?")} <a href={help.href} target={help.kind === "whatsapp" ? "_blank" : undefined} rel="noreferrer">{help.kind === "whatsapp" ? t("Escríbenos por WhatsApp") : t("Llámanos")}</a></p>
          ) : null}
        </div>
      </section>
      <div className="container booking-shell">
        <BookingForm
          categories={categories}
          bundles={bundles}
          extras={extras}
          technicians={technicians}
          settings={{
            timezone: settings.timezone,
            locale: settings.locale,
            currency: settings.currency,
            cancellationCutoffHours: settings.cancellationCutoffHours,
            paymentHoldMinutes: settings.paymentHoldMinutes,
            deposit: { depositMode: settings.depositMode, depositPercent: settings.depositPercent, depositFixedCents: settings.depositFixedCents, depositSmart: settings.depositSmart, depositSmartMinutes: settings.depositSmartMinutes },
          }}
          today={today}
          maxDate={maxDate}
          initialServiceIds={query.service ? query.service.split(",").map((id) => id.trim()).filter(Boolean).slice(0, 6) : []}
          initialBundleIds={query.paquete ? [query.paquete] : []}
          initialDate={initialDate}
          initialExtraIds={query.extras ? query.extras.split(",").slice(0, 12) : []}
          initialStep={query.paso === "horario" ? "time" : "service"}
          initialStartAt={initialDate && query.hora && !Number.isNaN(Date.parse(query.hora)) ? query.hora : undefined}
          popularIds={popular}
          offer={offer ? { ...offerText(offer, lang), priced: Boolean(offerRule(offer)) } : null}
        />
      </div>
    </main>
  );
}
