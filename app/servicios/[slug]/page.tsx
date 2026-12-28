import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import GalleryGrid from "@/components/GalleryGrid";
import { ServiceSwatch } from "@/components/NailArt";
import StructuredData from "@/components/StructuredData";
import { guidesForService } from "@/lib/guides";
import { brand } from "@/lib/brand";
import { categoryServices, publicCatalog } from "@/lib/public-catalog";
import { depositLine } from "@/lib/deposit-copy";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText } from "@/lib/policy-copy";
import { asSentence, breadcrumbJsonLd, findServiceBySlug, serviceTitle, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ slug: string }> };

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} minutos`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} ${minutes === 60 ? "hora" : "horas"}`;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const [{ categories }, settings] = await Promise.all([publicCatalog(), getSalonSettings()]);
  const found = findServiceBySlug(categories, slug);
  if (!found) return { title: "Servicio no encontrado", robots: { index: false } };
  const { service } = found;
  const price = formatMoney(service.priceCents, settings.locale, settings.currency);
  const title = `${serviceTitle(service.name, service.groupKey)} en Guadalajara`;
  const description = `${service.description ? `${asSentence(service.description)} ` : ""}${duration(service.durationMinutes)}, ${price}. Reserva en línea en ${settings.name}, estudio de uñas en Guadalajara.`;
  return {
    title,
    description,
    alternates: { canonical: `/servicios/${slug}` },
    // Shared on WhatsApp or social networks, the card names this service, not the home page.
    openGraph: {
      title: `${title} · ${settings.name}`,
      description,
      url: `/servicios/${slug}`,
      images: service.photos[0] ? [{ url: service.photos[0].url, width: service.photos[0].width, height: service.photos[0].height }] : [{ url: "/opengraph-image", width: 1200, height: 630 }],
    },
  };
}

/** One service: what it is, how long it takes, its price, photos, who does it, and one tap to book. */
export default async function ServicePage({ params }: Params) {
  const { slug } = await params;
  const [catalog, settings] = await Promise.all([publicCatalog(), getSalonSettings()]);
  const found = findServiceBySlug(catalog.categories, slug);
  if (!found) notFound();
  const { service, category, subcategory, slugs } = found;
  const money = (cents: number) => formatMoney(cents, settings.locale, settings.currency);
  const related = categoryServices(category).filter((item) => item.id !== service.id).slice(0, 4);
  // Services done at the same time as this one: another body area (pies for a manos service, and the reverse).
  const alongside = catalog.categories.flatMap(categoryServices).filter((item) => item.groupKey !== service.groupKey);
  const feet = service.groupKey === "area:FEET";
  const bundles = catalog.bundles.filter((bundle) => bundle.serviceIds.includes(service.id));
  const deposit = depositLine(settings, settings.locale, settings.currency);
  const base = siteUrl() ?? "";
  const serviceSchema = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.name,
    serviceType: feet ? "Pedicura" : service.groupKey === "area:HANDS" ? "Manicura y uñas" : category.name,
    ...(service.description ? { description: service.description } : {}),
    ...(service.photos.length ? { image: service.photos.map((photo) => photo.url) } : {}),
    areaServed: { "@type": "City", name: "Guadalajara" },
    provider: { "@type": "NailSalon", name: settings.name, ...(base ? { "@id": `${base}/#salon`, url: base } : {}) },
    offers: { "@type": "Offer", price: (service.priceCents / 100).toFixed(2), priceCurrency: settings.currency, availability: "https://schema.org/InStock", ...(base ? { url: `${base}/booking?service=${service.id}` } : {}) },
  };
  // Questions people ask before booking, answered only with this salon's real data.
  const faq: [string, string][] = [
    [`¿Cuánto cuesta ${service.name.toLowerCase()} en ${settings.name}?`, `${money(service.priceCents)} y dura ${duration(service.durationMinutes)}.${deposit ? ` ${deposit}` : ""}`],
    ["¿Necesito cita?", "Sí, atendemos solo con cita. Reservas en línea en menos de dos minutos: eliges el servicio, el día y la hora, y ves el total antes de confirmar."],
    ...(settings.cancellationCutoffHours != null ? [["¿Puedo cancelar?", cancellationPolicyText(settings.cancellationCutoffHours)] as [string, string]] : []),
    ...(alongside.length ? [[feet ? "¿Puedo hacerme también las manos?" : "¿Puedo hacerme también los pies?", "Sí, en la misma visita. Dos especialistas trabajan al mismo tiempo, así que tu cita dura lo que el servicio más largo, no la suma."] as [string, string]] : []),
  ];
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })),
  };
  return (
    <main>
      <StructuredData data={serviceSchema} />
      <StructuredData data={faqSchema} />
      <StructuredData data={breadcrumbJsonLd([["Inicio", "/"], ["Servicios y precios", "/servicios"], [service.name, `/servicios/${slug}`]])} />
      <section className="page-hero compact-hero">
        <div className="container svc-hero-grid">
          <div>
          <nav className="crumbs" aria-label="Ruta">
            <Link href="/">Inicio</Link><span aria-hidden="true">/</span>
            <Link href="/servicios">Servicios</Link><span aria-hidden="true">/</span>
            <span aria-current="page">{service.name}</span>
          </nav>
          <h1>{service.name}</h1>
          <p>{service.description || brand.services.fallbackDescription} En nuestro estudio de Guadalajara, con cita.</p>
          <dl className="svc-facts">
            <div><dt>Precio</dt><dd>{money(service.priceCents)}</dd></div>
            <div><dt>Duración</dt><dd>{duration(service.durationMinutes)}</dd></div>
            <div><dt>Categoría</dt><dd>{subcategory ? `${category.name} · ${subcategory.name}` : category.name}</dd></div>
          </dl>
          <div className="svc-actions">
            <Link className="button large" href={`/booking?service=${encodeURIComponent(service.id)}`}>Ver horarios y reservar</Link>
            <Link className="text-button" href="/servicios">Ver todos los servicios</Link>
          </div>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
          </div>
          {/* Round 7: the service's first photo, or the same nail illustration as its menu card,
              fills the right side of the hero on wide screens. */}
          <figure className="svc-hero-art" aria-hidden="true">
            {service.photos[0]
              ? <img src={service.photos[0].url} alt="" width={service.photos[0].width} height={service.photos[0].height} />
              : <ServiceSwatch index={Math.max(0, categoryServices(category).findIndex((item) => item.id === service.id))} label="" />}
          </figure>
        </div>
      </section>
      <div className="container svc-page">
        {service.photos.length ? (
          <section aria-labelledby="fotos">
            <h2 id="fotos">Fotos de {service.name.toLowerCase()}</h2>
            <GalleryGrid photos={service.photos} salonName={settings.name} />
          </section>
        ) : null}
        {alongside.length ? (
          <section className="svc-together" aria-labelledby="juntos">
            <h2 id="juntos">{feet ? "Agrega manos en la misma visita" : "Agrega pies en la misma visita"}</h2>
            <p>Dos especialistas trabajan al mismo tiempo: tu cita dura lo que el servicio más largo, no la suma.</p>
            <ul className="svc-links">
              {alongside.slice(0, 6).map((item) => (
                <li key={item.id}><Link href={`/servicios/${slugs.get(item.id)}`}>{item.name}</Link> <span>{money(item.priceCents)}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {bundles.length ? (
          <section aria-labelledby="paquetes">
            <h2 id="paquetes">Paquetes con {service.name.toLowerCase()}</h2>
            <ul className="svc-links">
              {bundles.map((bundle) => (
                <li key={bundle.id}><Link href={`/booking?paquete=${encodeURIComponent(bundle.id)}`}>{bundle.name}</Link> <span>{money(bundle.priceCents)}{bundle.regularPriceCents > bundle.priceCents ? ` (por separado ${money(bundle.regularPriceCents)})` : ""}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {related.length ? (
          <section aria-labelledby="relacionados">
            <h2 id="relacionados">Más servicios de {category.name.toLowerCase()}</h2>
            <ul className="svc-links">
              {related.map((item) => (
                <li key={item.id}><Link href={`/servicios/${slugs.get(item.id)}`}>{item.name}</Link> <span>{money(item.priceCents)}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="svc-faq" aria-labelledby="preguntas">
          <h2 id="preguntas">Preguntas frecuentes</h2>
          <div className="hm-faq">
            {faq.map(([question, answer]) => (
              <details key={question}><summary>{question}</summary><p>{answer}</p></details>
            ))}
          </div>
        </section>
        {guidesForService(service.name).length ? (
          <nav className="gd-more" aria-label="Lee también">
            <h2>Lee también</h2>
            <ul>{guidesForService(service.name).map((guide) => <li key={guide.slug}><Link href={`/guias/${guide.slug}`}>{guide.title}</Link></li>)}</ul>
          </nav>
        ) : null}
        <div className="hm-actions"><Link className="button large" href={`/booking?service=${encodeURIComponent(service.id)}`}>Reservar cita</Link></div>
      </div>
    </main>
  );
}
