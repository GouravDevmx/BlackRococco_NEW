import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import { brand } from "@/lib/brand";
import { depositLine } from "@/lib/deposit-copy";
import { formatMoney } from "@/lib/format-money";
import { categoryServices, publicCatalog, publicGallery } from "@/lib/public-catalog";
import { breadcrumbJsonLd, menuHighlights, openingHours, salonJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const [catalog, settings] = await Promise.all([publicCatalog(), getSalonSettings()]);
  const title = "Servicios y precios de uñas en Guadalajara";
  // Named from the real menu, so it never promises a service the salon no longer offers.
  const highlights = menuHighlights(catalog.categories.flatMap(categoryServices), catalog.bundles.length ? "paquetes de manos y pies" : undefined);
  const description = `${highlights.charAt(0).toUpperCase()}${highlights.slice(1)} en Guadalajara. Precio y duración de cada servicio, y reserva en línea en 2 minutos.`;
  return {
    title,
    description,
    alternates: { canonical: "/servicios" },
    // Setting the card here drops the site-wide picture, so it is named again.
    openGraph: { title: `${title} · ${settings.name}`, description, url: "/servicios", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
  };
}

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} h`;
}

/** The whole menu on one page: every service with its price and time, and the bundles. */
export default async function ServicesPage() {
  const [catalog, settings, gallery, hours] = await Promise.all([publicCatalog(), getSalonSettings(), publicGallery().catch(() => []), openingHours().catch(() => [])]);
  const money = (cents: number) => formatMoney(cents, settings.locale, settings.currency);
  const slugs = serviceSlugs(catalog.categories);
  const services = catalog.categories.flatMap(categoryServices);
  const byId = new Map(services.map((service) => [service.id, service]));
  const deposit = depositLine(settings, settings.locale, settings.currency);
  const base = siteUrl() ?? "";
  return (
    <main>
      <StructuredData data={salonJsonLd({ settings, description: brand.hero.lede, services, bundles: catalog.bundles, photos: gallery, hours, serviceUrl: (service) => `${base}/servicios/${slugs.get(service.id)}` })} />
      <StructuredData data={breadcrumbJsonLd([["Inicio", "/"], ["Servicios y precios", "/servicios"]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label="Ruta"><Link href="/">Inicio</Link><span aria-hidden="true">/</span><span aria-current="page">Servicios</span></nav>
          <h1>Servicios y precios</h1>
          <p>Precio y duración de cada servicio en Guadalajara. Toca «Reservar» para ver los horarios libres.</p>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
        </div>
      </section>
      <div className="container menu-page sv-page">
        {!services.length ? <p className="muted">Estamos preparando nuestro menú. Escríbenos y te ayudamos a reservar.</p> : null}
        {catalog.categories.map((category) => (
          <section className="sv-group" key={category.id} aria-labelledby={`cat-${category.id}`}>
            <h2 id={`cat-${category.id}`}>{category.name}</h2>
            <ul>
              {categoryServices(category).map((service) => (
                <li key={service.id} className={service.photos[0] ? "has-photo" : ""}>
                  {service.photos[0] ? <img src={service.photos[0].url} alt="" loading="lazy" width={service.photos[0].width} height={service.photos[0].height} /> : null}
                  <div className="sv-line">
                    <h3><Link href={`/servicios/${slugs.get(service.id)}`}>{service.name}</Link></h3>
                    <span className="hm-menu-dots" aria-hidden="true" />
                    <strong>{money(service.priceCents)}</strong>
                  </div>
                  {service.description ? <p>{service.description}</p> : null}
                  <div className="sv-meta">
                    <span>{duration(service.durationMinutes)}</span>
                    <Link className="sv-book" href={`/booking?service=${encodeURIComponent(service.id)}`} aria-label={`Reservar ${service.name}`}>Reservar</Link>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {catalog.bundles.length ? (
          <section className="sv-group" aria-labelledby="paquetes">
            <h2 id="paquetes">Paquetes</h2>
            <p className="hm-note">Manos y pies al mismo tiempo, con dos especialistas: tu visita dura lo que el servicio más largo.</p>
            <ul>
              {catalog.bundles.map((bundle) => (
                <li key={bundle.id} className={bundle.photos[0] ? "has-photo" : ""}>
                  {bundle.photos[0] ? <img src={bundle.photos[0].url} alt="" loading="lazy" width={bundle.photos[0].width} height={bundle.photos[0].height} /> : null}
                  <div className="sv-line">
                    <h3>{bundle.name}</h3>
                    <span className="hm-menu-dots" aria-hidden="true" />
                    <strong>{money(bundle.priceCents)}</strong>
                  </div>
                  <p>{bundle.description || bundle.serviceIds.map((id) => byId.get(id)?.name).filter(Boolean).join(" + ")}</p>
                  <div className="sv-meta">
                    <span>{duration(bundle.durationMinutes)}{bundle.regularPriceCents > bundle.priceCents ? <> · por separado <s>{money(bundle.regularPriceCents)}</s>, ahorras {money(bundle.regularPriceCents - bundle.priceCents)}</> : null}</span>
                    <Link className="sv-book" href={`/booking?paquete=${encodeURIComponent(bundle.id)}`} aria-label={`Reservar ${bundle.name}`}>Reservar</Link>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="hm-actions"><Link className="button large" href="/booking">Reservar cita</Link></div>
      </div>
    </main>
  );
}
