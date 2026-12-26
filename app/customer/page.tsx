import type { Metadata } from "next";
import CustomerPortal from "@/components/CustomerPortal";
import { customerAccountsReady } from "@/lib/customer-auth";

export const metadata: Metadata = { title: "Mi cuenta" };
export const dynamic = "force-dynamic";

export default function CustomerAccountPage() {
  return (
    <main className="account-page">
      <div className="container account-shell">
        {customerAccountsReady() ? <CustomerPortal /> : (
          <div className="empty-state">
            <h1>Mi cuenta llega muy pronto</h1>
            <p>Mientras tanto, reserva sin cuenta y consulta o cancela tu cita en “Mi cita” con tu referencia y tu teléfono.</p>
            <div className="action-row"><a className="button" href="/booking">Reservar</a><a className="button secondary" href="/appointment">Mi cita</a></div>
          </div>
        )}
      </div>
    </main>
  );
}
