import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import GalleryGrid from "@/components/GalleryGrid";
import { ServiceArt } from "@/components/NailArt";
import StructuredData from "@/components/StructuredData";
import { guideText, guidesForService } from "@/lib/guides";
import { brand } from "@/lib/brand";
import { categoryServices, publicCatalog } from "@/lib/public-catalog";
import { depositLine } from "@/lib/deposit-copy";
import { shortDescription, splitDescription } from "@/lib/description";
import { Icon } from "@/components/Icons";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText } from "@/lib/policy-copy";
import { asSentence, breadcrumbJsonLd, findServiceBySlug, serviceTitle, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";
import { localizeCatalog, menuEnglish } from "@/lib/menu-english";
import { localePath, pageAlternates, tr, type Lang } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ slug: string }> };

function duration(minutes: number, lang: Lang = "es") {
  if (minutes < 60) return lang === "en" ? `${minutes} minutes` : `${minutes} minutos`;
  if (minutes % 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  const hours = Math.floor(minutes / 60);
  return lang === "en" ? `${hours} ${hours === 1 ? "hour" : "hours"}` : `${hours} ${minutes === 60 ? "hora" : "horas"}`;
}

/** The menu (English names on English pages) and the service at this address (found by its Spanish slug). */
async function load(slug: string, lang: Lang) {
  const [raw, settings, english] = await Promise.all([publicCatalog(), getSalonSettings(), lang === "en" ? menuEnglish() : Promise.resolve(new Map())]);
  const found = findServiceBySlug(raw.categories, slug);
  if (!found) return { settings, found: null, catalog: raw };
  const catalog = localizeCatalog(raw, lang, english);
  const category = catalog.categories.find((item) => item.id === found.category.id)!;
  const service = categoryServices(category).find((item) => item.id === found.service.id)!;
  const subcategory = found.subcategory ? category.subcategories.find((item) => item.id === found.subcategory!.id) ?? null : null;
  return { settings, catalog, found: { service, category, subcategory, slugs: found.slugs, spanishName: found.service.name } };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const lang = await currentLang();
  const { settings, found } = await load(slug, lang);
  if (!found) return { title: tr(lang, "Servicio no encontrado"), robots: { index: false } };
  const { service } = found;
  const price = formatMoney(service.priceCents, settings.locale, settings.currency);
  const title = lang === "en" ? `${service.name} in Zapopan, Guadalajara` : `${serviceTitle(service.name, service.groupKey)} en Zapopan, Guadalajara`;
  const description = lang === "en"
    ? `${shortDescription(service.description) ? `${asSentence(shortDescription(service.description)!)} ` : ""}${duration(service.durationMinutes, lang)}, ${price}. Book online at ${settings.name}, a nail studio in Zapopan, Guadalajara.`
    : `${shortDescription(service.description) ? `${asSentence(shortDescription(service.description)!)} ` : ""}${duration(service.durationMinutes)}, ${price}. Reserva en línea en ${settings.name}, estudio de uñas en Zapopan, Guadalajara.`;
  return {
    title,
    description,
    alternates: pageAlternates(lang, `/servicios/${slug}`),
    // Shared on WhatsApp or social networks, the card names this service, not the home page.
    openGraph: {
      title: `${title} · ${settings.name}`,
      description,
      url: localePath(lang, `/servicios/${slug}`),
      images: service.photos[0] ? [{ url: service.photos[0].url, width: service.photos[0].width, height: service.photos[0].height }] : [{ url: "/opengraph-image", width: 1200, height: 630 }],
    },
  };
}

/** One service: what it is, how long it takes, its price, photos, who does it, and one tap to book. */
export default async function ServicePage({ params }: Params) {
  const { slug } = await params;
  const lang = await currentLang();
  const t = (es: string, vars?: Record<string, string | number>) => tr(lang, es, vars);
  const lp = (path: string) => localePath(lang, path);
  const { settings, catalog, found } = await load(slug, lang);
  if (!found) notFound();
  const { service, category, subcategory, slugs, spanishName } = found;
  const lower = (name: string) => (lang === "en" ? name : name.toLowerCase());
  const money = (cents: number) => formatMoney(cents, settings.locale, settings.currency);
  const related = categoryServices(category).filter((item) => item.id !== service.id).slice(0, 4);
  // Services done at the same time as this one: another body area (pies for a manos service, and the reverse).
  const alongside = catalog.categories.flatMap(categoryServices).filter((item) => item.groupKey !== service.groupKey);
  const feet = service.groupKey === "area:FEET";
  const bundles = catalog.bundles.filter((bundle) => bundle.serviceIds.includes(service.id));
  const about = splitDescription(service.description);
  const deposit = depositLine(settings, settings.locale, settings.currency, lang);
  const base = siteUrl() ?? "";
  const serviceSchema = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.name,
    serviceType: feet ? t("Pedicura") : service.groupKey === "area:HANDS" ? t("Manicura y uñas") : category.name,
    ...(service.description ? { description: service.description } : {}),
    ...(service.photos.length ? { image: service.photos.map((photo) => photo.url) } : {}),
    areaServed: { "@type": "City", name: "Guadalajara" },
    provider: { "@type": "NailSalon", name: settings.name, ...(base ? { "@id": `${base}/#salon`, url: base } : {}) },
    offers: { "@type": "Offer", price: (service.priceCents / 100).toFixed(2), priceCurrency: settings.currency, availability: "https://schema.org/InStock", ...(base ? { url: `${base}/booking?service=${service.id}` } : {}) },
  };
  // Questions people ask before booking, answered only with this salon's real data.
  const faq: [string, string][] = [
    [t("¿Cuánto cuesta {service} en {salon}?", { service: lower(service.name), salon: settings.name }), `${t("{price} y dura {time}.", { price: money(service.priceCents), time: duration(service.durationMinutes, lang) })}${deposit ? ` ${deposit}` : ""}`],
    [t("¿Necesito cita?"), t("Sí, atendemos solo con cita. Reservas en línea en menos de dos minutos: eliges el servicio, el día y la hora, y ves el total antes de confirmar.")],
    ...(settings.cancellationCutoffHours != null ? [[t("¿Puedo cancelar?"), cancellationPolicyText(settings.cancellationCutoffHours, lang)] as [string, string]] : []),
    ...(alongside.length ? [[feet ? t("¿Puedo hacerme también las manos?") : t("¿Puedo hacerme también los pies?"), t("Sí, en la misma visita. Dos especialistas trabajan al mismo tiempo, así que tu cita dura lo que el servicio más largo, no la suma.")] as [string, string]] : []),
  ];
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: lang === "en" ? "en" : "es-MX",
    mainEntity: faq.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })),
  };
  return (
    <main>
      <StructuredData data={serviceSchema} />
      <StructuredData data={faqSchema} />
      <StructuredData data={breadcrumbJsonLd([[t("Inicio"), lp("/")], [t("Servicios y precios"), lp("/servicios")], [service.name, lp(`/servicios/${slug}`)]])} />
      <section className="page-hero compact-hero">
        <div className="container svc-hero-grid">
          <div>
          <nav className="crumbs" aria-label={t("Ruta")}>
            <Link href={lp("/")}>{t("Inicio")}</Link><span aria-hidden="true">/</span>
            <Link href={lp("/servicios")}>{t("Servicios")}</Link><span aria-hidden="true">/</span>
            <span aria-current="page">{service.name}</span>
          </nav>
          <h1>{service.name}</h1>
          <p>{about.summary || t(brand.services.fallbackDescription)} {t("En nuestro estudio de Guadalajara, con cita.")}</p>
          <dl className="svc-facts">
            <div><dt>{t("Precio")}</dt><dd>{money(service.priceCents)}</dd></div>
            <div><dt>{t("Duración")}</dt><dd>{duration(service.durationMinutes, lang)}</dd></div>
            <div><dt>{t("Categoría")}</dt><dd>{subcategory ? `${category.name} · ${subcategory.name}` : category.name}</dd></div>
          </dl>
          <div className="svc-actions">
            <Link className="button large" href={`${lp("/booking")}?service=${encodeURIComponent(service.id)}`}>{t("Ver horarios y reservar")}</Link>
            <Link className="text-button" href={lp("/servicios")}>{t("Ver todos los servicios")}</Link>
          </div>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
          </div>
          {/* Round 7: the service's first photo, or the same nail illustration as its menu card,
              fills the right side of the hero on wide screens (a band under the text on phones, 1.25). */}
          <figure className="svc-hero-art" aria-hidden="true">
            {service.photos[0]
              ? <img src={service.photos[0].url} alt="" width={service.photos[0].width} height={service.photos[0].height} />
              : <ServiceArt name={service.name} index={Math.max(0, categoryServices(category).findIndex((item) => item.id === service.id))} eager />}
          </figure>
        </div>
      </section>
      <div className="container svc-page">
        {about.includes.length || about.notes.length ? (
          <section aria-labelledby="incluye">
            <h2 id="incluye">{t("Qué incluye")}</h2>
            {about.includes.length ? <ul className="sd-list">{about.includes.map((line) => <li key={line}><Icon name="check" />{line}</li>)}</ul> : null}
            {about.notes.map((note) => <p key={note}>{note}</p>)}
          </section>
        ) : null}
        {service.photos.length ? (
          <section aria-labelledby="fotos">
            <h2 id="fotos">{t("Fotos de {service}", { service: lower(service.name) })}</h2>
            <GalleryGrid photos={service.photos} salonName={settings.name} />
          </section>
        ) : null}
        {alongside.length ? (
          <section className="svc-together" aria-labelledby="juntos">
            <h2 id="juntos">{feet ? t("Agrega manos en la misma visita") : t("Agrega pies en la misma visita")}</h2>
            <p>{t("Dos especialistas trabajan al mismo tiempo: tu cita dura lo que el servicio más largo, no la suma.")}</p>
            <ul className="svc-links">
              {alongside.slice(0, 6).map((item) => (
                <li key={item.id}><Link href={lp(`/servicios/${slugs.get(item.id)}`)}>{item.name}</Link> <span>{money(item.priceCents)}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {bundles.length ? (
          <section aria-labelledby="paquetes">
            <h2 id="paquetes">{t("Paquetes con {service}", { service: lower(service.name) })}</h2>
            <ul className="svc-links">
              {bundles.map((bundle) => (
                <li key={bundle.id}><Link href={`${lp("/booking")}?paquete=${encodeURIComponent(bundle.id)}`}>{bundle.name}</Link> <span>{money(bundle.priceCents)}{bundle.regularPriceCents > bundle.priceCents ? ` (${t("por separado")} ${money(bundle.regularPriceCents)})` : ""}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {related.length ? (
          <section aria-labelledby="relacionados">
            <h2 id="relacionados">{t("Más servicios de {category}", { category: lower(category.name) })}</h2>
            <ul className="svc-links">
              {related.map((item) => (
                <li key={item.id}><Link href={lp(`/servicios/${slugs.get(item.id)}`)}>{item.name}</Link> <span>{money(item.priceCents)}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="svc-faq" aria-labelledby="preguntas">
          <h2 id="preguntas">{t("Preguntas frecuentes")}</h2>
          <div className="hm-faq">
            {faq.map(([question, answer]) => (
              <details key={question}><summary>{question}</summary><p>{answer}</p></details>
            ))}
          </div>
        </section>
        {guidesForService(spanishName).length ? (
          <nav className="gd-more" aria-label={t("Lee también")}>
            <h2>{t("Lee también")}</h2>
            <ul>{guidesForService(spanishName).map((guide) => <li key={guide.slug}><Link href={lp(`/guias/${guide.slug}`)}>{guideText(guide, lang).title}</Link></li>)}</ul>
          </nav>
        ) : null}
        <div className="hm-actions"><Link className="button large" href={`${lp("/booking")}?service=${encodeURIComponent(service.id)}`}>{t("Reservar cita")}</Link></div>
      </div>
    </main>
  );
}
