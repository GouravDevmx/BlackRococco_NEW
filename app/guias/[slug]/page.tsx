import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import StructuredData from "@/components/StructuredData";
import { formatMoney } from "@/lib/format-money";
import { guideBySlug, guideText, guides, servicesForGuide } from "@/lib/guides";
import { categoryServices, publicCatalog } from "@/lib/public-catalog";
import { breadcrumbJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";
import { localizeCatalog, menuEnglish } from "@/lib/menu-english";
import { localePath, pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [guide, lang] = await Promise.all([params.then(({ slug }) => guideBySlug(slug)), currentLang()]);
  if (!guide) return { title: tr(lang, "Guía no encontrada"), robots: { index: false } };
  const text = guideText(guide, lang);
  const url = localePath(lang, `/guias/${guide.slug}`);
  return {
    title: text.title,
    description: text.description,
    alternates: pageAlternates(lang, `/guias/${guide.slug}`),
    openGraph: { title: text.title, description: text.description, type: "article", url, images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: text.title, description: text.description },
  };
}

/** 1.19: one guide, with the matching services on the menu and a way to book. 1.20: in both languages. */
export default async function GuidePage({ params }: Props) {
  const guide = guideBySlug((await params).slug);
  if (!guide) notFound();
  const lang = await currentLang();
  const t = (es: string) => tr(lang, es);
  const lp = (path: string) => localePath(lang, path);
  const text = guideText(guide, lang);
  const [raw, settings, english] = await Promise.all([
    publicCatalog().catch(() => ({ categories: [], technicians: [], bundles: [] })),
    getSalonSettings().catch(() => null),
    lang === "en" ? menuEnglish() : Promise.resolve(new Map()),
  ]);
  // Matching services by their Spanish names, shown with their names in the page's language.
  const slugs = serviceSlugs(raw.categories);
  const matched = new Set(servicesForGuide(guide, raw.categories.flatMap(categoryServices)).map((service) => service.id));
  const related = localizeCatalog(raw, lang, english).categories.flatMap(categoryServices).filter((service) => matched.has(service.id));
  const others = guides.filter((item) => item.slug !== guide.slug);
  const money = (cents: number) => formatMoney(cents, settings?.locale || "es-MX", settings?.currency || "MXN");
  const base = siteUrl() ?? "";
  const salonName = settings?.name || "Black Rococó";
  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: text.title,
    description: text.description,
    datePublished: guide.published,
    dateModified: guide.updated,
    inLanguage: lang === "en" ? "en" : "es-MX",
    ...(base ? { mainEntityOfPage: `${base}${lp(`/guias/${guide.slug}`)}`, image: `${base}/opengraph-image` } : {}),
    author: { "@type": "Organization", name: salonName, ...(base ? { url: base } : {}) },
    publisher: { "@type": "Organization", name: salonName, ...(base ? { url: base } : {}) },
  };
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: lang === "en" ? "en" : "es-MX",
    mainEntity: text.faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
  return (
    <main>
      <StructuredData data={article} />
      <StructuredData data={faq} />
      <StructuredData data={breadcrumbJsonLd([[t("Inicio"), lp("/")], [t("Guías"), lp("/guias")], [text.title, lp(`/guias/${guide.slug}`)]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label={t("Ruta")}><Link href={lp("/")}>{t("Inicio")}</Link><span aria-hidden="true">/</span><Link href={lp("/guias")}>{t("Guías")}</Link></nav>
          <h1>{text.title}</h1>
          <p>{text.intro}</p>
        </div>
      </section>
      <article className="container gd-article">
        {text.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph.slice(0, 32)}>{paragraph}</p>)}
            {section.list ? <ul>{section.list.map((item) => <li key={item}>{item}</li>)}</ul> : null}
          </section>
        ))}
        <section>
          <h2>{t("Preguntas frecuentes")}</h2>
          <div className="hm-faq">
            {text.faq.map((item) => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>)}
          </div>
        </section>
        {related.length ? (
          <section className="gd-related" aria-labelledby="gd-related-title">
            <h2 id="gd-related-title">{t("En nuestro menú")}</h2>
            <ul>
              {related.map((service) => (
                <li key={service.id}>
                  {slugs.get(service.id) ? <Link href={lp(`/servicios/${slugs.get(service.id)}`)}>{service.name}</Link> : <span>{service.name}</span>}
                  <span className="hm-menu-dots" aria-hidden="true" />
                  <strong>{money(service.priceCents)}</strong>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="hm-actions"><Link className="button large" href={lp("/booking")}>{t("Reservar cita")}</Link></div>
        <nav className="gd-more" aria-label={t("Más guías")}>
          <h2>{t("Más guías")}</h2>
          <ul>{others.map((item) => <li key={item.slug}><Link href={lp(`/guias/${item.slug}`)}>{guideText(item, lang).title}</Link></li>)}</ul>
        </nav>
      </article>
    </main>
  );
}
