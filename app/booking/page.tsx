import { contactChannel } from "@/lib/contact";
import BookingForm from "@/components/BookingForm";
import { Icon } from "@/components/Icons";
import { cancellationWindow } from "@/lib/policy-copy";
import { db } from "@/lib/db";
import { getSalonSettings } from "@/lib/settings";
import { addLocalDays, isValidLocalDate, localToday } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<{ service?: string; services?: string; date?: string; layout?: string; plan?: string; coupon?: string; waitlist?: string }>;
}) {
  const [serviceRows, technicianRows, settings, query] = await Promise.all([
    db.service.findMany({
      where: { active: true },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        description: true,
        imageUrl: true,
        priceCents: true,
        durationMinutes: true,
        depositCents: true,
        technicians: { select: { technicianId: true } },
      },
    }),
    db.technician.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, bio: true, services: { select: { serviceId: true } } },
    }),
    getSalonSettings(),
    searchParams,
  ]);
  const services = serviceRows.map(({ technicians, ...service }) => ({ ...service, technicianIds: technicians.map((item) => item.technicianId) }));
  const technicians = technicianRows.map(({ services: relations, ...technician }) => ({ ...technician, serviceIds: relations.map((item) => item.serviceId) }));
  const today = localToday(settings.timezone);
  const help = contactChannel({ whatsapp: settings.whatsapp, phone: settings.phone, message: "Hola, tengo una duda antes de reservar en Black Rococó." });
  const maxDate = addLocalDays(today, settings.bookingHorizonDays);
  const requestedIds = (query.services || query.service || "").split(",").map((value) => value.trim()).filter(Boolean);
  const initialDate = query.date && isValidLocalDate(query.date) && query.date >= today && query.date <= maxDate ? query.date : undefined;

  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container narrow">
          <span className="eyebrow">Reserva en línea</span>
          <h1>Tu cita, <em>a tu medida.</em></h1>
          <p>Elige servicio, especialista y horario. Apartamos tu lugar mientras completas los datos.</p>
          <ul className="booking-assurance" aria-label="Al reservar">
            <li><Icon name="tag" />Ves el total exacto antes de confirmar</li>
            <li><Icon name="calendar" />Cancela en línea {cancellationWindow(settings.cancellationCutoffHours)}</li>
            <li><Icon name="lock" />Tus datos solo para tu cita</li>
          </ul>
          {help.kind !== "none" ? <p className="booking-help">¿Dudas antes de reservar? <a href={help.href} target={help.kind === "whatsapp" ? "_blank" : undefined} rel="noreferrer">{help.kind === "whatsapp" ? "Escríbenos por WhatsApp" : "Llámanos"}</a></p> : null}
        </div>
      </section>
      <div className="container booking-shell">
        <BookingForm
          services={services}
          technicians={technicians}
          settings={{
            timezone: settings.timezone,
            locale: settings.locale,
            currency: settings.currency,
            cancellationCutoffHours: settings.cancellationCutoffHours,
            paymentHoldMinutes: settings.paymentHoldMinutes,
            loyaltyMinimumRedeemPoints: settings.loyaltyMinimumRedeemPoints,
            loyaltyRedemptionCents: settings.loyaltyRedemptionCents,
          }}
          today={today}
          maxDate={maxDate}
          initialServiceIds={requestedIds}
          initialDate={initialDate}
          initialLayout={query.layout?.toUpperCase() === "PARALLEL" ? "PARALLEL" : "SEQUENTIAL"}
          initialPlanId={query.plan}
          initialCouponId={query.coupon}
          waitlistAccessToken={query.waitlist}
        />
      </div>
    </main>
  );
}
