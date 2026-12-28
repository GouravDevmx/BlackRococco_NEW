import type { Metadata } from "next";

import AppointmentManager from "@/components/AppointmentManager";

export const metadata: Metadata = { title: "Tu reserva" };

export default function ManageAppointmentPage() {
  return (
    <main>
      {/* 1.16: a slim heading, so the visit summary starts on the first screen. */}
      <section className="page-hero compact-hero slim-hero">
        <div className="container narrow">
          <h1>Te esperamos</h1>
        </div>
      </section>
      <div className="container section manage-section"><AppointmentManager /></div>
    </main>
  );
}
