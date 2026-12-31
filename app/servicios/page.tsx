import { ServiceArt } from "@/components/NailArt";
import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import ServiceDialog from "@/components/ServiceDialog";
import { bookingExtras } from "@/lib/booking/extras";
import { db } from "@/lib/db";
import { shortDescription } from "@/lib/description";
import { detailRules, serviceDetails } from "@/lib/service-details";
import { brand } from "@/lib/brand";
import { depositLine } from "@/lib/deposit-copy";
import { formatMoney } from "@/lib/format-money";
import { categoryServices, publicCatalog, publicGallery } from "@/lib/public-catalog";
import { breadcrumbJsonLd, menuHighlights, openingHours, salonJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";
import { localizeCatalog, localizeExtras, menuEnglish } from "@/lib/menu-english";
import { localePath, pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const [catalog, settings, lang] = await Promise.all([publicCatalog(), getSalonSettings(), currentLang()]);
  const title = tr(lang, "Servicios y precios de uñas en Zapopan y Guadalajara");
  // Named from the real menu, so it never promises a service the salon no longer offers.
  const highlights = menuHighlights(catalog.categories.flatMap(categoryServices), catalog.bundles.length ? "paquetes de manos y pies" : undefined);
  const description = lang === "en"
    ? "Russian manicure, gel polish, acrylic nails and spa pedicures in Zapopan, Guadalajara. The price and time of every service, and online booking in 2 minutes."
    : `${highlights.charAt(0).toUpperCase()}${highlights.slice(1)} en Zapopan, Guadalajara. Precio y duración de cada servicio, y reserva en línea en 2 minutos.`;
  return {
    title,
    description,
    alternates: pageAlternates(lang, "/servicios"),
    // Setting the card here drops the site-wide picture, so it is named again.
    openGraph: { title: `${title} · ${settings.name}`, description, url: localePath(lang, "/servicios"), images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
  };
}

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} h`;
}

/** The whole menu on one page: every service with its price and time, and the bundles. */
export default async function ServicesPage() {
  const lang = await currentLang();
  const t = (es: string, vars?: Record<string, string | number>) => tr(lang, es, vars);
  const lp = (path: string) => localePath(lang, path);
  const [rawCatalog, settings, gallery, hours, english, rawExtras] = await Promise.all([publicCatalog(), getSalonSettings(), publicGallery().catch(() => []), openingHours().catch(() => []), lang === "en" ? menuEnglish() : Promise.resolve(new Map()), bookingExtras(db).catch(() => [])]);
  const catalog = localizeCatalog(rawCatalog, lang, english);
  const money = (cents: number) => formatMoney(cents, settings.locale, settings.currency);
  // Addresses come from the Spanish names, the same in both languages.
  const slugs = serviceSlugs(rawCatalog.categories);
  const services = catalog.categories.flatMap(categoryServices);
  const byId = new Map(services.map((service) => [service.id, service]));
  const deposit = depositLine(settings, settings.locale, settings.currency, lang);
  const base = siteUrl() ?? "";
  const details = serviceDetails(catalog, localizeExtras(rawExtras, lang, english), lang);
  return (
    <main>
      <StructuredData data={salonJsonLd({ settings, description: brand.hero.lede, services, bundles: catalog.bundles, photos: gallery, hours, serviceUrl: (service) => `${base}${lp(`/servicios/${slugs.get(service.id)}`)}` })} />
      <StructuredData data={breadcrumbJsonLd([[t("Inicio"), lp("/")], [t("Servicios y precios"), lp("/servicios")]])} />
      <section className="page-hero compact-hero">
        <div className="container">
          <nav className="crumbs" aria-label={t("Ruta")}><Link href={lp("/")}>{t("Inicio")}</Link><span aria-hidden="true">/</span><span aria-current="page">{t("Servicios")}</span></nav>
          <h1>{t("Servicios y precios")}</h1>
          <p>{t("Precio y duración de cada servicio en Guadalajara. Toca un servicio para ver qué incluye, o «Reservar» para ver los horarios libres.")}</p>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
        </div>
      </section>
      <div className="container menu-page sv-page">
        {!services.length ? <p className="muted">{t("Estamos preparando nuestro menú. Escríbenos y te ayudamos a reservar.")}</p> : null}
        {catalog.categories.map((category) => (
          <section className="sv-group" key={category.id} aria-labelledby={`cat-${category.id}`}>
            <h2 id={`cat-${category.id}`}>{category.name}</h2>
            <ul>
              {categoryServices(category).map((service) => (
                <li key={service.id} className="has-photo">
                  {service.photos[0] ? <img src={service.photos[0].url} alt="" loading="lazy" width={service.photos[0].width} height={service.photos[0].height} /> : <ServiceArt name={service.name} />}
                  <div className="sv-line">
                    <h3><Link href={lp(`/servicios/${slugs.get(service.id)}`)} data-service-details={service.id}>{service.name}</Link></h3>
                    <span className="hm-menu-dots" aria-hidden="true" />
                    <strong>{money(service.priceCents)}</strong>
                  </div>
                  {shortDescription(service.description) ? <p>{shortDescription(service.description)}</p> : null}
                  <div className="sv-meta">
                    <span>{duration(service.durationMinutes)}</span>
                    <Link className="sv-more" href={lp(`/servicios/${slugs.get(service.id)}`)} data-service-details={service.id} aria-label={t("Ver detalles de {name}", { name: service.name })}>{t("Ver detalles")}</Link>
                    <Link className="sv-book" href={`${lp("/booking")}?service=${encodeURIComponent(service.id)}`} aria-label={t("Reservar {name}", { name: service.name })}>{t("Reservar")}</Link>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {catalog.bundles.length ? (
          <section className="sv-group" aria-labelledby="paquetes">
            <h2 id="paquetes">{t("Paquetes")}</h2>
            <p className="hm-note">{t("Manos y pies al mismo tiempo, con dos especialistas: tu visita dura lo que el servicio más largo.")}</p>
            <ul>
              {catalog.bundles.map((bundle) => (
                <li key={bundle.id} className="has-photo">
                  {bundle.photos[0] ? <img src={bundle.photos[0].url} alt="" loading="lazy" width={bundle.photos[0].width} height={bundle.photos[0].height} /> : <ServiceArt name={bundle.name} pack />}
                  <div className="sv-line">
                    <h3><button type="button" className="sm-open" data-service-details={bundle.id}>{bundle.name}</button></h3>
                    <span className="hm-menu-dots" aria-hidden="true" />
                    <strong>{money(bundle.priceCents)}</strong>
                  </div>
                  <p>{shortDescription(bundle.description) || bundle.serviceIds.map((id) => byId.get(id)?.name).filter(Boolean).join(" + ")}</p>
                  <div className="sv-meta">
                    <span>{duration(bundle.durationMinutes)}{bundle.regularPriceCents > bundle.priceCents ? <> · {t("por separado")} <s>{money(bundle.regularPriceCents)}</s>, {t("ahorras {amount}", { amount: money(bundle.regularPriceCents - bundle.priceCents) })}</> : null}</span>
                    <button type="button" className="sv-more sm-open" data-service-details={bundle.id} aria-label={t("Ver detalles de {name}", { name: bundle.name })}>{t("Ver detalles")}</button>
                    <Link className="sv-book" href={`${lp("/booking")}?paquete=${encodeURIComponent(bundle.id)}`} aria-label={t("Reservar {name}", { name: bundle.name })}>{t("Reservar")}</Link>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <ServiceDialog services={details} rules={detailRules(settings, lang, lp("/booking"))} />
        <div className="hm-actions"><Link className="button large" href={lp("/booking")}>{t("Reservar cita")}</Link></div>
      </div>
    </main>
  );
}
