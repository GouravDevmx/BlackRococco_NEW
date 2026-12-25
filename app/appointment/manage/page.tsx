import type { Metadata } from "next";

import AppointmentManager from "@/components/AppointmentManager";

export const metadata: Metadata = { title: "Tu reserva" };

export default function ManageAppointmentPage() {
  return (
    <main>
      <section className="page-hero compact-hero">
        <div className="container narrow">
          <span className="eyebrow">Tu reserva</span>
          <h1>Te esperamos.</h1>
        </div>
      </section>
      <div className="container section"><AppointmentManager /></div>
    </main>
  );
}
