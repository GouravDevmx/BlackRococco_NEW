"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="container section"><div className="empty-state tall"><h1>Algo no cargó como esperábamos</h1><p>Inténtalo de nuevo en un momento. Si persiste, escríbenos y con gusto te ayudamos.</p><button className="button" type="button" onClick={reset}>Reintentar</button></div></main>;
}
