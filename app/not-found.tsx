import Link from "next/link";

export default function NotFound() {
  return <main className="container section"><div className="empty-state tall"><span className="eyebrow">404</span><h1>Esta página no existe</h1><p>Quizá el enlace cambió. Te llevamos de vuelta.</p><div className="action-row"><Link className="button" href="/">Ir al inicio</Link><Link className="button secondary" href="/booking">Reservar</Link></div></div></main>;
}
