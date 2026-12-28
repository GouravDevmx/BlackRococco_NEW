import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import { guides } from "@/lib/guides";
import { breadcrumbJsonLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Guías de uñas: manicura rusa, gelish y cuidados",
  description: "Respuestas claras antes de tu cita: qué es la manicura rusa, gelish o acrílico, y cómo hacer que tu manicura dure más.",
  alternates: { canonical: "/guias" },
};

/** 1.19: the guides, for clients who are still deciding and for search engines. */
export default function GuidesPage() {
  return (
    <main>
      <StructuredData data={breadcrumbJsonLd([["Inicio", "/"], ["Guías", "/guias"]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label="Ruta"><Link href="/">Inicio</Link><span aria-hidden="true">/</span><span aria-current="page">Guías</span></nav>
          <h1>Guías</h1>
          <p>Lo que más nos preguntan antes de una cita, respondido en pocos minutos de lectura.</p>
        </div>
      </section>
      <div className="container gd-list">
        <ul>
          {guides.map((guide) => (
            <li key={guide.slug}>
              <h2><Link href={`/guias/${guide.slug}`}>{guide.title}</Link></h2>
              <p>{guide.description}</p>
            </li>
          ))}
        </ul>
        <div className="hm-actions"><Link className="button" href="/booking">Reservar cita</Link><Link className="hm-link" href="/servicios">Ver servicios y precios</Link></div>
      </div>
    </main>
  );
}
