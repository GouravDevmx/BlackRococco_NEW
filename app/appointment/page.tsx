import type { Metadata } from "next";

import AppointmentLookup from "@/components/AppointmentLookup";

export const metadata: Metadata = { title: "Mi cita" };

export default async function AppointmentPage({ searchParams }: { searchParams: Promise<{ reference?: string }> }) {
  const { reference } = await searchParams;
  const initialReference = typeof reference === "string" ? reference.slice(0, 40) : "";
  return (
    <main>
      <section className="page-hero compact-hero">
        <div className="container narrow">
          <h1>Consulta tu cita</h1>
          <p>Con tu código de reserva y tu teléfono ves los detalles, el anticipo, tu calendario o la opción de cancelar.</p>
        </div>
      </section>
      <div className="container section"><AppointmentLookup initialReference={initialReference} /></div>
    </main>
  );
}
