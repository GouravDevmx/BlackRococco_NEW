import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import StructuredData from "@/components/StructuredData";
import { formatMoney } from "@/lib/format-money";
import { guideBySlug, guides, servicesForGuide } from "@/lib/guides";
import { categoryServices, publicCatalog } from "@/lib/public-catalog";
import { breadcrumbJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = guideBySlug((await params).slug);
  if (!guide) return { title: "Guía no encontrada", robots: { index: false } };
  return {
    title: guide.title,
    description: guide.description,
    alternates: { canonical: `/guias/${guide.slug}` },
    openGraph: { title: guide.title, description: guide.description, type: "article", url: `/guias/${guide.slug}`, images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: guide.title, description: guide.description },
  };
}

/** 1.19: one guide, with the matching services on the menu and a way to book. */
export default async function GuidePage({ params }: Props) {
  const guide = guideBySlug((await params).slug);
  if (!guide) notFound();
  const [catalog, settings] = await Promise.all([publicCatalog().catch(() => ({ categories: [], technicians: [], bundles: [] })), getSalonSettings().catch(() => null)]);
  const services = catalog.categories.flatMap(categoryServices);
  const slugs = serviceSlugs(catalog.categories);
  const related = servicesForGuide(guide, services);
  const others = guides.filter((item) => item.slug !== guide.slug);
  const money = (cents: number) => formatMoney(cents, settings?.locale || "es-MX", settings?.currency || "MXN");
  const base = siteUrl() ?? "";
  const salonName = settings?.name || "Black Rococó";
  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: guide.title,
    description: guide.description,
    datePublished: guide.published,
    dateModified: guide.updated,
    inLanguage: "es-MX",
    ...(base ? { mainEntityOfPage: `${base}/guias/${guide.slug}`, image: `${base}/opengraph-image` } : {}),
    author: { "@type": "Organization", name: salonName, ...(base ? { url: base } : {}) },
    publisher: { "@type": "Organization", name: salonName, ...(base ? { url: base } : {}) },
  };
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: guide.faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
  return (
    <main>
      <StructuredData data={article} />
      <StructuredData data={faq} />
      <StructuredData data={breadcrumbJsonLd([["Inicio", "/"], ["Guías", "/guias"], [guide.title, `/guias/${guide.slug}`]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label="Ruta"><Link href="/">Inicio</Link><span aria-hidden="true">/</span><Link href="/guias">Guías</Link></nav>
          <h1>{guide.title}</h1>
          <p>{guide.intro}</p>
        </div>
      </section>
      <article className="container gd-article">
        {guide.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph.slice(0, 32)}>{paragraph}</p>)}
            {section.list ? <ul>{section.list.map((item) => <li key={item}>{item}</li>)}</ul> : null}
          </section>
        ))}
        <section>
          <h2>Preguntas frecuentes</h2>
          <div className="hm-faq">
            {guide.faq.map((item) => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>)}
          </div>
        </section>
        {related.length ? (
          <section className="gd-related" aria-labelledby="gd-related-title">
            <h2 id="gd-related-title">En nuestro menú</h2>
            <ul>
              {related.map((service) => (
                <li key={service.id}>
                  {slugs.get(service.id) ? <Link href={`/servicios/${slugs.get(service.id)}`}>{service.name}</Link> : <span>{service.name}</span>}
                  <span className="hm-menu-dots" aria-hidden="true" />
                  <strong>{money(service.priceCents)}</strong>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="hm-actions"><Link className="button large" href="/booking">Reservar cita</Link></div>
        <nav className="gd-more" aria-label="Más guías">
          <h2>Más guías</h2>
          <ul>{others.map((item) => <li key={item.slug}><Link href={`/guias/${item.slug}`}>{item.title}</Link></li>)}</ul>
        </nav>
      </article>
    </main>
  );
}
