import type { Metadata } from "next";

import AppointmentManager from "@/components/AppointmentManager";
import { tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: tr(await currentLang(), "Tu reserva"), robots: { index: false } };
}

export default async function ManageAppointmentPage() {
  const lang = await currentLang();
  return (
    <main>
      {/* 1.16: a slim heading, so the visit summary starts on the first screen. */}
      <section className="page-hero compact-hero slim-hero">
        <div className="container narrow">
          <h1>{tr(lang, "Te esperamos")}</h1>
        </div>
      </section>
      <div className="container section manage-section"><AppointmentManager /></div>
    </main>
  );
}
