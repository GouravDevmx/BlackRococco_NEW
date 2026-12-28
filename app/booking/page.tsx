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

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Reserva tu cita de uñas en línea",
  description: "Elige manicura, gelish, pedicura o un paquete, ve los horarios libres y el precio exacto, y reserva en 2 minutos. Estudio de uñas en Guadalajara.",
  alternates: { canonical: "/booking" },
};

export default async function BookingPage({ searchParams }: { searchParams: Promise<{ service?: string; paquete?: string; date?: string }> }) {
  const [{ categories, technicians, bundles }, settings, query, popular, extras] = await Promise.all([
    publicCatalog(),
    getSalonSettings(),
    searchParams,
    popularServiceIds().catch(() => [] as string[]),
    // 1.15: extras live only on this page, never on the home page.
    bookingExtras(db).catch(() => []),
  ]);
  const today = localToday(settings.timezone);
  const maxDate = addLocalDays(today, settings.bookingHorizonDays);
  const initialDate = query.date && isValidLocalDate(query.date) && query.date >= today && query.date <= maxDate ? query.date : undefined;
  // The same cancellation words as the booking summary and the visit page ("hasta 2 días antes").
  const cancelWindow = settings.cancellationCutoffHours > 0 ? cancellationWindow(settings.cancellationCutoffHours).replace(" de tu cita", "") : "";
  const deposit = settings.depositMode === "PERCENT" && settings.depositPercent > 0
    ? `del ${settings.depositPercent}%`
    : settings.depositMode === "FIXED" && settings.depositFixedCents > 0 ? `de ${formatMoney(settings.depositFixedCents, settings.locale, settings.currency)}` : "";
  const promises = [
    "Precio exacto antes de confirmar",
    cancelWindow ? `Cancela en línea ${cancelWindow}` : "Cancela en línea",
    ...(deposit ? [settings.depositSmart ? `Anticipo ${deposit} solo en citas largas o con dos especialistas` : `Anticipo ${deposit} para confirmar tu cita`] : []),
    "Atención solo con cita",
  ];
  const short = [...(deposit ? [`Anticipo ${deposit}`] : ["Precio exacto"]), ...(cancelWindow ? [`cancela ${cancelWindow}`] : [])];
  const help = contactChannel({ whatsapp: settings.whatsapp, phone: settings.phone, message: `Hola, tengo una duda antes de reservar en ${settings.name}.` });

  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container">
          <h1>Reserva tu cita</h1>
          <p className="booking-lead">Elige tu servicio, el día y la hora. Toma menos de dos minutos.</p>
          {/* Promises taken from the salon's real rules. On phones they shrink to one line (1.17.1). */}
          <ul className="booking-promises" aria-label="Así reservas">
            {promises.map((promise) => <li key={promise}>{promise}</li>)}
          </ul>
          <p className="booking-promises-line">{short.join(" · ")}</p>
          {help.kind !== "none" ? (
            <p className="booking-help">¿Dudas? <a href={help.href} target={help.kind === "whatsapp" ? "_blank" : undefined} rel="noreferrer">{help.kind === "whatsapp" ? "Escríbenos por WhatsApp" : "Llámanos"}</a></p>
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
          popularIds={popular}
        />
      </div>
    </main>
  );
}
