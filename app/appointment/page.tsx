import type { Metadata } from "next";

import AppointmentLookup from "@/components/AppointmentLookup";
import { pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const lang = await currentLang();
  return { title: tr(lang, "Mi cita"), alternates: pageAlternates(lang, "/appointment") };
}

export default async function AppointmentPage({ searchParams }: { searchParams: Promise<{ reference?: string }> }) {
  const [{ reference }, lang] = await Promise.all([searchParams, currentLang()]);
  const initialReference = typeof reference === "string" ? reference.slice(0, 40) : "";
  return (
    <main>
      <section className="page-hero compact-hero">
        <div className="container narrow">
          <h1>{tr(lang, "Consulta tu cita")}</h1>
          <p>{tr(lang, "Con tu código de reserva y tu teléfono ves los detalles, el anticipo, tu calendario o la opción de cancelar.")}</p>
        </div>
      </section>
      <div className="container section"><AppointmentLookup initialReference={initialReference} /></div>
    </main>
  );
}
