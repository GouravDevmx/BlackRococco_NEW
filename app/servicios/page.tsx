import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import { Icon } from "@/components/Icons";
import { ServiceSwatch } from "@/components/NailArt";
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
          <p>{`${menuHighlights(services).charAt(0).toUpperCase()}${menuHighlights(services).slice(1)}`} en Guadalajara. Precio y duración a la vista, y si eliges manos y pies se hacen al mismo tiempo con dos especialistas.</p>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
        </div>
      </section>
      <div className="container menu-page">
        {!services.length ? <p className="muted">Estamos preparando nuestro menú. Escríbenos y te ayudamos a reservar.</p> : null}
        {catalog.categories.map((category) => (
          <section className="hx-menu-group" key={category.id} aria-labelledby={`cat-${category.id}`}>
            <h2 className="hx-menu-title" id={`cat-${category.id}`}>{category.name}</h2>
            <div className={`hx-services count-${Math.min(categoryServices(category).length, 6)}`}>
              {categoryServices(category).map((service, index) => (
                <article className="hx-service" key={service.id}>
                  <div className="hx-service-media" aria-hidden="true">
                    {service.photos[0] ? <img src={service.photos[0].url} alt="" loading="lazy" width={service.photos[0].width} height={service.photos[0].height} /> : <ServiceSwatch index={index} label={service.name} />}
                  </div>
                  <div className="hx-service-body">
                    <div className="hx-service-title">
                      <h3><Link href={`/servicios/${slugs.get(service.id)}`}>{service.name}</Link></h3>
                      <strong>{money(service.priceCents)}</strong>
                    </div>
                    <p>{service.description || brand.services.fallbackDescription}</p>
                    <div className="hx-service-meta">
                      <span><Icon name="clock" />{duration(service.durationMinutes)}</span>
                      <Link className="hx-service-cta" href={`/booking?service=${encodeURIComponent(service.id)}`}>Reservar</Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
        {catalog.bundles.length ? (
          <section className="hx-menu-group" aria-labelledby="paquetes">
            <h2 className="hx-menu-title" id="paquetes">Paquetes</h2>
            <p className="muted">Servicios juntos a un precio especial. Manos y pies se hacen al mismo tiempo, así tu visita dura lo que el servicio más largo.</p>
            <div className={`hx-services count-${Math.min(catalog.bundles.length, 6)}`}>
              {catalog.bundles.map((bundle, index) => (
                <article className="hx-service" key={bundle.id}>
                  <div className="hx-service-media" aria-hidden="true">
                    {bundle.photos[0] ? <img src={bundle.photos[0].url} alt="" loading="lazy" width={bundle.photos[0].width} height={bundle.photos[0].height} /> : <ServiceSwatch index={index + 2} label={bundle.name} />}
                  </div>
                  <div className="hx-service-body">
                    <div className="hx-service-title">
                      <h3>{bundle.name}</h3>
                      <strong>{money(bundle.priceCents)}</strong>
                    </div>
                    <p>{bundle.description || bundle.serviceIds.map((id) => byId.get(id)?.name).filter(Boolean).join(" + ")}</p>
                    {bundle.regularPriceCents > bundle.priceCents ? <p className="menu-saving">Por separado {money(bundle.regularPriceCents)}: ahorras {money(bundle.regularPriceCents - bundle.priceCents)}</p> : null}
                    <div className="hx-service-meta">
                      <span><Icon name="clock" />{duration(bundle.durationMinutes)}</span>
                      <Link className="hx-service-cta" href={`/booking?paquete=${encodeURIComponent(bundle.id)}`}>Reservar</Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}
        <div className="lux-center"><Link className="button large" href="/booking">Reservar mi cita</Link></div>
      </div>
    </main>
  );
}
