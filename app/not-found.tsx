import Link from "next/link";

export default function NotFound() {
  return <main className="container section"><div className="empty-state tall"><h1>Esta página no existe</h1><p>Quizá el enlace cambió. Desde aquí puedes volver al inicio o reservar.</p><div className="action-row"><Link className="button" href="/">Ir al inicio</Link><Link className="button secondary" href="/booking">Reservar cita</Link></div></div></main>;
}
