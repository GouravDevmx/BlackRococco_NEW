import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import GalleryGrid from "@/components/GalleryGrid";
import StructuredData from "@/components/StructuredData";
import { brand } from "@/lib/brand";
import { categoryServices, publicCatalog } from "@/lib/public-catalog";
import { depositLine } from "@/lib/deposit-copy";
import { formatMoney } from "@/lib/format-money";
import { breadcrumbJsonLd, findServiceBySlug, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ slug: string }> };

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} minutos`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} ${minutes === 60 ? "hora" : "horas"}`;
}
function names(list: string[]) {
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} y ${list[list.length - 1]}` : list[0] ?? "";
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const [{ categories }, settings] = await Promise.all([publicCatalog(), getSalonSettings()]);
  const found = findServiceBySlug(categories, slug);
  if (!found) return { title: "Servicio no encontrado", robots: { index: false } };
  const { service } = found;
  const price = formatMoney(service.priceCents, settings.locale, settings.currency);
  return {
    title: `${service.name} en Guadalajara`,
    description: `${service.description ? `${service.description.replace(/\.?$/, ".")} ` : ""}${duration(service.durationMinutes)}, ${price}. Reserva en línea en ${settings.name}, estudio de uñas en Guadalajara.`,
    alternates: { canonical: `/servicios/${slug}` },
    ...(service.photos[0] ? { openGraph: { images: [{ url: service.photos[0].url, width: service.photos[0].width, height: service.photos[0].height }] } } : {}),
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
  const team = catalog.technicians.filter((technician) => service.technicianIds.includes(technician.id)).map((technician) => technician.name);
  const related = categoryServices(category).filter((item) => item.id !== service.id).slice(0, 4);
  const otherParts = catalog.categories.filter((item) => item.id !== category.id);
  const bundles = catalog.bundles.filter((bundle) => bundle.serviceIds.includes(service.id));
  const deposit = depositLine(settings, settings.locale, settings.currency);
  const base = siteUrl() ?? "";
  const serviceSchema = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.name,
    serviceType: category.name,
    ...(service.description ? { description: service.description } : {}),
    ...(service.photos.length ? { image: service.photos.map((photo) => photo.url) } : {}),
    areaServed: { "@type": "City", name: "Guadalajara" },
    provider: { "@type": "NailSalon", name: settings.name, ...(base ? { "@id": `${base}/#salon`, url: base } : {}) },
    offers: { "@type": "Offer", price: (service.priceCents / 100).toFixed(2), priceCurrency: settings.currency, availability: "https://schema.org/InStock", ...(base ? { url: `${base}/booking?service=${service.id}` } : {}) },
  };
  return (
    <main>
      <StructuredData data={serviceSchema} />
      <StructuredData data={breadcrumbJsonLd([["Inicio", "/"], ["Servicios y precios", "/servicios"], [service.name, `/servicios/${slug}`]])} />
      <section className="page-hero compact-hero">
        <div className="container">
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
            {team.length ? <div><dt>Lo hace</dt><dd>{names(team)}</dd></div> : null}
          </dl>
          <div className="svc-actions">
            <Link className="button large" href={`/booking?service=${encodeURIComponent(service.id)}`}>Reservar {service.name.toLowerCase()}</Link>
            <Link className="text-button" href="/servicios">Ver todos los servicios</Link>
          </div>
          {deposit ? <p className="menu-note">{deposit}</p> : null}
        </div>
      </section>
      <div className="container svc-page">
        {service.photos.length ? (
          <section aria-labelledby="fotos">
            <h2 id="fotos">Fotos de {service.name.toLowerCase()}</h2>
            <GalleryGrid photos={service.photos} salonName={settings.name} />
          </section>
        ) : null}
        {otherParts.length ? (
          <section className="svc-together" aria-labelledby="juntos">
            <h2 id="juntos">Agrégalo con {names(otherParts.map((item) => item.name.toLowerCase()))}</h2>
            <p>Si eliges servicios de manos y pies en la misma visita, dos especialistas trabajan al mismo tiempo: tu cita dura lo que el servicio más largo, no la suma.</p>
            <ul className="svc-links">
              {otherParts.flatMap(categoryServices).slice(0, 6).map((item) => (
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
        <div className="lux-center"><Link className="button large" href={`/booking?service=${encodeURIComponent(service.id)}`}>Reservar mi cita</Link></div>
      </div>
    </main>
  );
}
