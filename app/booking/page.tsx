import type { Metadata } from "next";
import BookingForm from "@/components/BookingForm";
import { popularServiceIds } from "@/lib/booking/availability-service";
import { contactChannel } from "@/lib/contact";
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
  const [{ categories, technicians, bundles }, settings, query, popular] = await Promise.all([
    publicCatalog(),
    getSalonSettings(),
    searchParams,
    popularServiceIds().catch(() => [] as string[]),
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
          <p>Elige tu servicio, el día y la hora. Ves el total exacto antes de confirmar.</p>
          {help.kind !== "none" ? (
            <p className="booking-help">¿Dudas? <a href={help.href} target={help.kind === "whatsapp" ? "_blank" : undefined} rel="noreferrer">{help.kind === "whatsapp" ? "Escríbenos por WhatsApp" : "Llámanos"}</a></p>
          ) : null}
        </div>
      </section>
      <div className="container booking-shell">
        <BookingForm
          categories={categories}
          bundles={bundles}
          technicians={technicians}
          settings={{
            timezone: settings.timezone,
            locale: settings.locale,
            currency: settings.currency,
            cancellationCutoffHours: settings.cancellationCutoffHours,
            paymentHoldMinutes: settings.paymentHoldMinutes,
            deposit: { depositMode: settings.depositMode, depositPercent: settings.depositPercent, depositFixedCents: settings.depositFixedCents },
          }}
          today={today}
          maxDate={maxDate}
          initialServiceIds={query.service ? [query.service] : []}
          initialBundleIds={query.paquete ? [query.paquete] : []}
          initialDate={initialDate}
          popularIds={popular}
        />
      </div>
    </main>
  );
}
