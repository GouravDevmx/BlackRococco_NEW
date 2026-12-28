import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import ReviewForm from "@/components/ReviewForm";
import { formatMoney } from "@/lib/format-money";
import { brand, faqItems, googlePlaceId, googleReviewsUrl, googleWriteReviewUrl } from "@/lib/brand";
import { depositLine } from "@/lib/deposit-copy";
import { displayPhone, telHref, whatsappLink } from "@/lib/contact";
import { categoryServices, publicCatalog, publicGallery } from "@/lib/public-catalog";
import { openings, popularServiceId, popularServiceIds, saturdayOpenings } from "@/lib/booking/availability-service";
import { shortCount } from "@/lib/announcement";
import { hoursSummary, mapsUrl, openingHours, realAddress, salonJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";
import { photoUrl } from "@/lib/photo-storage";
import { publishedReviews } from "@/lib/reviews";
import { guides } from "@/lib/guides";
import { Icon } from "@/components/Icons";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { alternates: { canonical: "/" } };

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// The homepage is the brand's first impression: if something is briefly unavailable we still
// render the story and the booking path, never an error.
async function safe<T>(query: Promise<T>, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (error) {
    console.error("HOME_QUERY_FAILED", error instanceof Error ? error.message : error);
    return fallback;
  }
}

/** True when `date` (YYYY-MM-DD) is tomorrow in the salon's time zone. */
function isTomorrow(date: string, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000)) === date;
}

function Stars({ value, label }: { value: number; label?: string }) {
  const full = Math.round(value);
  return (
    <span className="hm-stars" role="img" aria-label={label ?? `${value} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((star) => <Icon key={star} name="star" className={star <= full ? "icon on" : "icon"} />)}
    </span>
  );
}

/**
 * 1.18 (GS, 28 Dec): a calmer, photo-led home page. One screen to say what the studio is and
 * book; the menu as a short price list; real photos, the story and reviews; then how to get there.
 * Photos and the main text come from Admin › Página de inicio.
 */
export default async function HomePage() {
  const [catalog, settings, gallery, hours, reviews] = await Promise.all([
    safe(publicCatalog(), { categories: [], technicians: [], bundles: [] }),
    getSalonSettings().catch(() => null),
    safe(publicGallery(), []),
    safe(openingHours(), []),
    safe(publishedReviews(), { reviews: [], count: 0, average: null }),
  ]);
  const services = catalog.categories.flatMap(categoryServices);
  const popular = await safe(popularServiceId(services[0]?.id ?? null), services[0]?.id ?? null);
  const featured = services.find((service) => service.id === popular) ?? services[0] ?? null;
  const [open, saturday, popularIds] = await Promise.all([
    featured ? safe(openings(featured.id), null) : Promise.resolve(null),
    featured ? safe(saturdayOpenings(featured.id), null) : Promise.resolve(null),
    safe(popularServiceIds(2, 3), [] as string[]),
  ]);
  const popularSet = new Set(popularIds);

  const locale = settings?.locale || "es-MX";
  const currency = settings?.currency || "MXN";
  const money = (cents: number) => formatMoney(cents, locale, currency);
  const salonName = settings?.name || brand.name;
  const timezone = settings?.timezone || "America/Mexico_City";
  const copy = brand.home;

  // Real availability, never invented: free start times left today (or tomorrow).
  const liveNote = !featured || !open
    ? null
    : open.today > 0
      ? `Hoy quedan ${open.today} horario${open.today === 1 ? "" : "s"} para ${featured.name.toLowerCase()}`
      : open.tomorrow > 0
        ? `Mañana hay ${open.tomorrow} horario${open.tomorrow === 1 ? "" : "s"} para ${featured.name.toLowerCase()}`
        : null;
  const nextOpen = open?.next ?? null;
  // 1.19: the coming Saturday, when it is nearly full (real count; not when "mañana" already said it).
  const tomorrowIsSaturday = saturday ? isTomorrow(saturday.date, timezone) : false;
  const saturdayLabel = saturday ? new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" }).format(new Date(`${saturday.date}T12:00:00Z`)).replace(".", "") : "";
  const saturdayNote = !saturday || !saturday.working || saturday.free > 6 || tomorrowIsSaturday || !featured
    ? null
    : saturday.free === 0
      ? `El ${saturdayLabel} ya está lleno`
      : `${saturdayLabel.charAt(0).toUpperCase()}${saturdayLabel.slice(1)}: ${saturday.free === 1 ? "queda 1 horario" : `quedan ${saturday.free} horarios`}`;
  const nextDate = nextOpen ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nextOpen.startAt)) : "";

  const heroPhoto = settings?.heroPhotoPath ? { url: photoUrl(settings.heroPhotoPath), width: settings.heroPhotoWidth, height: settings.heroPhotoHeight } : null;
  const aboutPhoto = settings?.aboutPhotoPath
    ? { url: photoUrl(settings.aboutPhotoPath) }
    : gallery[heroPhoto ? 0 : 1] ?? null;
  const work = gallery.slice(0, 8);

  const googleUrl = googleReviewsUrl(settings);
  const placeId = googlePlaceId(googleUrl);
  const googleRating = settings?.googleRating ?? null;
  const googleCount = settings?.googleReviewCount ?? null;
  const reviewsOpen = settings?.reviewsOpen ?? true;

  const waLink = whatsappLink(settings?.whatsapp);
  const groupsLink = whatsappLink(settings?.whatsapp, copy.groupsMessage);
  const instagram = settings?.instagram;
  const phone = displayPhone(settings?.phone);
  const tel = telHref(settings?.phone);
  const street = realAddress(settings);
  const schedule = hoursSummary(hours);
  const faq = faqItems(settings?.cancellationCutoffHours ?? null, settings ? depositLine(settings, settings.locale, settings.currency) : undefined, catalog.technicians.length >= 2);

  const slugs = serviceSlugs(catalog.categories);
  const base = siteUrl() ?? "";
  const salonSchema = salonJsonLd({
    settings,
    description: settings?.heroSubtitle || copy.heroSubtitle,
    services,
    bundles: catalog.bundles,
    photos: [
      ...(heroPhoto?.width && heroPhoto.height ? [{ url: heroPhoto.url, width: heroPhoto.width, height: heroPhoto.height }] : []),
      ...(gallery.length ? gallery : services.flatMap((service) => service.photos)),
    ],
    hours,
    serviceUrl: (service) => (slugs.has(service.id) ? `${base}/servicios/${slugs.get(service.id)}` : null),
  });
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };

  return (
    <main className="hm">
      <StructuredData data={salonSchema} />
      <StructuredData data={faqSchema} />

      {/* The first screen: a real photo, what the studio is, and the booking button. */}
      <section className={`hm-hero ${heroPhoto ? "has-photo" : "no-photo"}`}>
        {heroPhoto ? (
          <div className="hm-hero-media">
            <img src={heroPhoto.url} alt={`${salonName}, estudio de uñas en Guadalajara`} fetchPriority="high" width={heroPhoto.width ?? undefined} height={heroPhoto.height ?? undefined} />
          </div>
        ) : null}
        <div className="hm-hero-copy">
          <h1>{settings?.heroTitle || copy.heroTitle}</h1>
          <p className="hm-hero-sub">{settings?.heroSubtitle || copy.heroSubtitle}</p>
          <div className="hm-hero-actions">
            <a className="button large" href="/booking">Reservar cita</a>
            <a className="hm-link-light" href="#servicios">Ver precios</a>
          </div>
          {googleRating && googleUrl ? (
            <a className="hm-rating" href={googleUrl} target="_blank" rel="noreferrer">
              <Stars value={googleRating} label={`${googleRating.toLocaleString(locale)} de 5 estrellas en Google`} />
              <span><strong>{googleRating.toLocaleString(locale, { minimumFractionDigits: 1 })}</strong>{googleCount ? ` · ${googleCount} reseñas en Google` : " en Google"}</span>
            </a>
          ) : null}
          {instagram && settings?.instagramFollowers ? (
            <a className="hm-rating hm-ig" href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">
              <span><strong>{shortCount(settings.instagramFollowers)}</strong> seguidoras en Instagram</span>
            </a>
          ) : null}
          {liveNote ? (
            <p className="hm-live"><i aria-hidden="true" />{nextOpen ? <a href={`/booking?service=${encodeURIComponent(featured!.id)}&date=${nextDate}`}>{liveNote}</a> : liveNote}</p>
          ) : null}
          {saturdayNote ? (
            <p className={`hm-live ${saturday?.free ? "few" : "full"}`}><i aria-hidden="true" />{saturday?.free ? <a href={`/booking?service=${encodeURIComponent(featured!.id)}&date=${saturday.date}`}>{saturdayNote}</a> : saturdayNote}</p>
          ) : null}
        </div>
      </section>

      <ul className="hm-facts container" aria-label="Lo que puedes esperar">
        {copy.facts.map((fact) => <li key={fact}><Icon name="check" />{fact}</li>)}
      </ul>

      {/* The menu as a short price list: name, price and time; one tap opens its free times. */}
      <section className="hm-section" id="servicios" aria-labelledby="carta-title">
        <div className="container">
          <h2 id="carta-title">{copy.menuTitle}</h2>
          <p className="hm-note">{copy.menuNote}</p>
          <div className="hm-menus">
          {catalog.categories.map((category) => {
            const items = categoryServices(category);
            if (!items.length) return null;
            return (
              <div className="hm-menu hm-menu-cat" key={category.id}>
                <h3>{category.name}</h3>
                <ul>
                  {items.map((service) => (
                    <li key={service.id}>
                      <a href={`/booking?service=${encodeURIComponent(service.id)}`}>
                        <span className="hm-menu-name">{service.name}{popularSet.has(service.id) ? <em className="hm-popular">Lo más pedido</em> : null}</span>
                        <span className="hm-menu-dots" aria-hidden="true" />
                        <span className="hm-menu-price">{money(service.priceCents)}</span>
                        <span className="hm-menu-time">{duration(service.durationMinutes)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {catalog.bundles.length ? (
            <div className="hm-menu hm-menu-bundles">
              <h3>Paquetes <small>manos y pies al mismo tiempo</small></h3>
              <ul>
                {catalog.bundles.map((bundle) => (
                  <li key={bundle.id}>
                    <a href={`/booking?paquete=${encodeURIComponent(bundle.id)}`}>
                      <span className="hm-menu-name">{bundle.name}</span>
                      <span className="hm-menu-dots" aria-hidden="true" />
                      <span className="hm-menu-price">{money(bundle.priceCents)}</span>
                      <span className="hm-menu-time">
                        {duration(bundle.durationMinutes)}
                        {bundle.regularPriceCents > bundle.priceCents ? <> · ahorras {money(bundle.regularPriceCents - bundle.priceCents)}</> : null}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          </div>
          <div className="hm-actions">
            <a className="button" href="/booking">Ver horarios libres</a>
            <Link className="hm-link" href="/servicios">Qué incluye cada servicio</Link>
          </div>
        </div>
      </section>

      {/* Real work only: shown once the studio uploads photos to Galería. */}
      {work.length ? (
        <section className="hm-section hm-work" aria-labelledby="work-title">
          <div className="container">
            <div className="hm-head">
              <h2 id="work-title">{copy.workTitle}</h2>
              <Link className="hm-link" href="/galeria">Ver galería</Link>
            </div>
            <div className="hm-work-strip">
              {work.map((photo, index) => (
                <a key={photo.url} href="/galeria"><img src={photo.url} alt={`Trabajo de ${salonName} ${index + 1}`} loading="lazy" width={photo.width} height={photo.height} /></a>
              ))}
            </div>
            {instagram ? <p className="hm-note">Más diseños en Instagram: <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></p> : null}
          </div>
        </section>
      ) : null}

      {/* The studio's own words (editable), with the practices clients ask about. */}
      <section className={`hm-section hm-about ${aboutPhoto ? "has-photo" : ""}`} aria-labelledby="about-title">
        <div className="container hm-about-grid">
          {aboutPhoto ? <div className="hm-about-media"><img src={aboutPhoto.url} alt={`El estudio ${salonName}`} loading="lazy" /></div> : null}
          <div className="hm-about-copy">
            <h2 id="about-title">{settings?.aboutTitle || copy.aboutTitle}</h2>
            {(settings?.aboutText || copy.aboutText).split(/\n{2,}/).map((paragraph) => <p key={paragraph.slice(0, 24)}>{paragraph}</p>)}
            <ul className="hm-points">
              {copy.aboutPoints.slice(0, catalog.technicians.length >= 2 ? 3 : 2).map((point) => <li key={point}><Icon name="check" />{point}</li>)}
            </ul>
          </div>
        </div>
      </section>

      {/* Reviews: published by the salon from Admin › Reseñas, plus the Google rating. */}
      <section className="hm-section hm-reviews" id="resenas" aria-labelledby="reviews-title">
        <div className="container">
          <div className="hm-head">
            <h2 id="reviews-title">{copy.reviewsTitle}</h2>
            {googleUrl ? <a className="hm-link" href={googleUrl} target="_blank" rel="noreferrer">Leer en Google</a> : null}
          </div>
          {googleRating || reviews.count ? (
            <p className="hm-review-summary">
              {googleRating ? <><Stars value={googleRating} label={`${googleRating} de 5 estrellas en Google`} /> <strong>{googleRating.toLocaleString(locale, { minimumFractionDigits: 1 })}</strong> en Google{googleCount ? ` (${googleCount})` : ""}</> : null}
              {googleRating && reviews.count ? <span className="hm-sep" aria-hidden="true" /> : null}
              {reviews.count ? <><strong>{reviews.average?.toLocaleString(locale, { minimumFractionDigits: 1 })}</strong> en este sitio ({reviews.count})</> : null}
            </p>
          ) : null}
          {reviews.reviews.length ? (
            <ul className="hm-review-list">
              {reviews.reviews.map((review) => (
                <li key={review.id}>
                  <Stars value={review.rating} />
                  <blockquote>{review.text}</blockquote>
                  <p className="hm-review-by">
                    <strong>{review.name}</strong>
                    {review.serviceName ? ` · ${review.serviceName}` : ""}
                    {review.verified ? <span className="hm-verified"><Icon name="check" />Clienta verificada</span> : null}
                  </p>
                  {review.reply ? <p className="hm-reply"><strong>Respuesta del estudio:</strong> {review.reply}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {reviewsOpen ? <ReviewForm services={services.map((service) => service.name)} googleWriteUrl={googleUrl ? googleWriteReviewUrl(googleUrl) : null} /> : null}
        </div>
      </section>

      {groupsLink ? (
        <section className="hm-section hm-groups" aria-labelledby="groups-title">
          <div className="container hm-groups-inner">
            <div>
              <h2 id="groups-title">{copy.groupsTitle}</h2>
              <p>{copy.groupsText}</p>
            </div>
            <a className="button light" href={groupsLink} target="_blank" rel="noreferrer">{copy.groupsCta}</a>
          </div>
        </section>
      ) : null}

      <section className="hm-section" id="preguntas" aria-labelledby="faq-title">
        <div className="container hm-faq-grid">
          <div>
            <h2 id="faq-title">{brand.faq.title}</h2>
            {waLink ? <p className="hm-note">¿Otra duda? <a href={waLink} target="_blank" rel="noreferrer">Escríbenos por WhatsApp</a>; te respondemos el mismo día.</p> : null}
            <ul className="hm-guides" aria-label="Guías">
              {guides.map((guide) => <li key={guide.slug}><Link href={`/guias/${guide.slug}`}>{guide.title}</Link></li>)}
            </ul>
          </div>
          <div className="hm-faq">
            {faq.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="hm-section hm-visit" aria-labelledby="visit-title">
        <div className="container hm-visit-grid">
          <div>
            <h2 id="visit-title">{copy.visitTitle}</h2>
            <dl className="hm-visit-list">
              <div>
                <dt><Icon name="pin" />Dirección</dt>
                <dd>{street ? <>{street}<br /><a href={mapsUrl(street, salonName, placeId)} target="_blank" rel="noreferrer">Cómo llegar</a></> : "Guadalajara, Jalisco"}</dd>
              </div>
              <div>
                <dt><Icon name="clock" />Horario</dt>
                <dd>{schedule.length ? schedule.map((line) => <span key={line}>{line}</span>) : "Solo con cita"}{schedule.length ? <span className="hm-muted">Solo con cita</span> : null}</dd>
              </div>
              {phone || waLink || instagram ? (
                <div>
                  <dt><Icon name="chat" />Contacto</dt>
                  <dd>
                    {phone && tel ? <a href={tel}>{phone}</a> : null}
                    {waLink ? <a href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
                    {instagram ? <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a> : null}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>
          <div className="hm-visit-book">
            <p>Elige servicio, día y hora en línea. Ves el precio final antes de reservar.</p>
            <a className="button large" href="/booking">Reservar cita</a>
          </div>
        </div>
      </section>
    </main>
  );
}
