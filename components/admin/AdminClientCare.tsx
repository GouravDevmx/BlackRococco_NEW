import type { AdminAppointment } from "./types";
import { money } from "./api";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * What the team should know before starting: allergies, birthday, her anticipo (1.17) and
 * how she likes her nails and her drink (1.17, optional, kept in Clientes).
 */
export default function AdminClientCare({ appointment, locale = "es-MX", currency = "MXN" }: { appointment: AdminAppointment; locale?: string; currency?: string }) {
  const { customer } = appointment;
  const birthday = customer.birthMonth && customer.birthDay ? `${customer.birthDay} de ${MONTHS[customer.birthMonth - 1]}` : null;
  const style = [customer.nailShape, customer.nailLength].filter(Boolean).join(", ");
  const rows: [string, string][] = [
    ...(customer.favoriteDrink ? [["Bebida", customer.favoriteDrink] as [string, string]] : []),
    ...(style ? [["Uñas", style] as [string, string]] : []),
    ...(customer.favoriteColors ? [["Colores", customer.favoriteColors] as [string, string]] : []),
    ...(birthday ? [["Cumpleaños", birthday] as [string, string]] : []),
  ];
  return (
    <section className="client-care" aria-label="Datos de la clienta">
      <p className={`anticipo-chip ${customer.anticipoPaid ? "on" : ""}`} data-testid="anticipo-chip">
        {customer.anticipoPaid
          ? `Anticipo pagado${customer.anticipoCents ? ` · ${money(customer.anticipoCents, locale, currency)}` : ""}`
          : "Sin anticipo"}
      </p>
      {customer.allergies ? (
        <div className="client-care-alert">
          <strong>Alergias o cuidados</strong>
          <p>{customer.allergies}</p>
        </div>
      ) : null}
      {rows.length ? <div className="client-care-row">{rows.map(([label, value]) => <span key={label}><b>{label}</b>{value}</span>)}</div> : null}
      {customer.styleNotes ? <p className="client-care-note">{customer.styleNotes}</p> : null}
    </section>
  );
}
