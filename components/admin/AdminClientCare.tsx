import type { AdminAppointment } from "./types";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** What the specialist should know before starting: allergies and birthday. */
export default function AdminClientCare({ appointment }: { appointment: AdminAppointment }) {
  const { customer } = appointment;
  const birthday = customer.birthMonth && customer.birthDay ? `${customer.birthDay} de ${MONTHS[customer.birthMonth - 1]}` : null;
  if (!customer.allergies && !birthday) return null;
  return (
    <section className="client-care" aria-label="Datos de la clienta">
      {customer.allergies ? (
        <div className="client-care-alert">
          <strong>Alergias o cuidados</strong>
          <p>{customer.allergies}</p>
        </div>
      ) : null}
      {birthday ? <div className="client-care-row"><span><b>Cumpleaños</b>{birthday}</span></div> : null}
    </section>
  );
}
