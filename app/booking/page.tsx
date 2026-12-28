import type { Metadata } from "next";
import BookingForm from "@/components/BookingForm";
import { popularServiceIds } from "@/lib/booking/availability-service";
import { bookingExtras } from "@/lib/booking/extras";
import { db } from "@/lib/db";
import { contactChannel } from "@/lib/contact";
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
  const help = contactChannel({ whatsapp: settings.whatsapp, phone: settings.phone, message: `Hola, tengo una duda antes de reservar en ${settings.name}.` });

  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container">
          <h1>Reserva tu cita</h1>
          <p>Elige tu servicio, el día y la hora. Toma menos de dos minutos.</p>
          {/* Promises taken from the salon's real rules. */}
          <ul className="booking-promises" aria-label="Así reservas">
            <li>Precio exacto antes de confirmar</li>
            <li>{settings.cancellationCutoffHours > 0 ? `Cancela en línea hasta ${settings.cancellationCutoffHours} h antes` : "Cancela en línea"}</li>
            {settings.depositMode === "PERCENT" && settings.depositPercent > 0 ? <li>{settings.depositSmart ? `Anticipo del ${settings.depositPercent}% solo en citas largas o con dos especialistas` : `Anticipo del ${settings.depositPercent}%, se descuenta del total`}</li> : null}
            {settings.depositMode === "FIXED" && settings.depositFixedCents > 0 ? <li>{settings.depositSmart ? `Anticipo de ${formatMoney(settings.depositFixedCents, settings.locale, settings.currency)} solo en citas largas o con dos especialistas` : `Anticipo de ${formatMoney(settings.depositFixedCents, settings.locale, settings.currency)}, se descuenta del total`}</li> : null}
            <li>Atención solo con cita</li>
          </ul>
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
