import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import { guideText, guides } from "@/lib/guides";
import { breadcrumbJsonLd } from "@/lib/seo";
import { localePath, pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const lang = await currentLang();
  return {
    title: tr(lang, "Guías de uñas: manicura rusa, gelish y cuidados"),
    description: tr(lang, "Respuestas claras antes de tu cita: qué es la manicura rusa, gelish o acrílico, y cómo hacer que tu manicura dure más."),
    alternates: pageAlternates(lang, "/guias"),
  };
}

/** 1.19: the guides, for clients who are still deciding and for search engines. 1.20: in both languages. */
export default async function GuidesPage() {
  const lang = await currentLang();
  const t = (es: string) => tr(lang, es);
  const lp = (path: string) => localePath(lang, path);
  return (
    <main>
      <StructuredData data={breadcrumbJsonLd([[t("Inicio"), lp("/")], [t("Guías"), lp("/guias")]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label={t("Ruta")}><Link href={lp("/")}>{t("Inicio")}</Link><span aria-hidden="true">/</span><span aria-current="page">{t("Guías")}</span></nav>
          <h1>{t("Guías")}</h1>
          <p>{t("Lo que más nos preguntan antes de una cita, respondido en pocos minutos de lectura.")}</p>
        </div>
      </section>
      <div className="container gd-list">
        <ul>
          {guides.map((guide) => {
            const text = guideText(guide, lang);
            return (
              <li key={guide.slug}>
                <h2><Link href={lp(`/guias/${guide.slug}`)}>{text.title}</Link></h2>
                <p>{text.description}</p>
              </li>
            );
          })}
        </ul>
        <div className="hm-actions"><Link className="button" href={lp("/booking")}>{t("Reservar cita")}</Link><Link className="hm-link" href={lp("/servicios")}>{t("Ver servicios y precios")}</Link></div>
      </div>
    </main>
  );
}
