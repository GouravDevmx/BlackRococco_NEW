import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import { formatMoney } from "@/lib/format-money";
import { brand, faqItems, googleReviewsUrl } from "@/lib/brand";
import { depositLine } from "@/lib/deposit-copy";
import { whatsappLink } from "@/lib/contact";
import { categoryServices, publicCatalog, publicGallery } from "@/lib/public-catalog";
import { openings, popularServiceId } from "@/lib/booking/availability-service";
import { CornerFlourish, Ornament } from "@/components/Ornament";
import { hoursSummary, mapsUrl, openingHours, realAddress, salonJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { addLocalDays, localToday } from "@/lib/timezone";
import { getSalonSettings } from "@/lib/settings";
import { Icon, type IconName } from "@/components/Icons";
import { HeroNailArt, ServiceSwatch } from "@/components/NailArt";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { alternates: { canonical: "/" } };

function money(cents: number, locale: string, currency: string) {
  return formatMoney(cents, locale, currency);
}

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// The homepage is the brand's first impression: if the catalogue is briefly
// unavailable we still render the story and the booking path, never an error.
async function safe<T>(query: Promise<T>, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (error) {
    console.error("HOME_QUERY_FAILED", error instanceof Error ? error.message : error);
    return fallback;
  }
}

export default async function HomePage() {
  const [catalog, settings, gallery, hours] = await Promise.all([
    safe(publicCatalog(), { categories: [], technicians: [], bundles: [] }),
    getSalonSettings().catch(() => null),
    safe(publicGallery(), []),
    safe(openingHours(), []),
  ]);
  const services = catalog.categories.flatMap(categoryServices);
  // A real, bookable next time for the service clients book most: reassurance at first glance.
  const popular = await safe(popularServiceId(services[0]?.id ?? null), services[0]?.id ?? null);
  const featured = services.find((service) => service.id === popular) ?? services[0] ?? null;
  const open = featured ? await safe(openings(featured.id), null) : null;
  const nextOpen = open?.next ?? null;

  const locale = settings?.locale || "es-MX";
  const currency = settings?.currency || "MXN";
  const salonName = settings?.name || brand.name;
  // Real work only: gallery photos first, then the photos of each service.
  const photos = [...gallery.map((photo) => ({ ...photo, label: salonName })), ...services.flatMap((service) => service.photos.map((photo) => ({ ...photo, label: service.name })))];
  const waLink = whatsappLink(settings?.whatsapp);
  const instagram = settings?.instagram;
  const reviewsUrl = googleReviewsUrl();
  const faq = faqItems(settings?.cancellationCutoffHours ?? null, settings ? depositLine(settings, settings.locale, settings.currency) : undefined, catalog.technicians.length >= 2);
  const timezone = settings?.timezone || "America/Mexico_City";
  const today = localToday(timezone);
  const nextDate = nextOpen ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nextOpen.startAt)) : "";
  const nextTime = nextOpen ? new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(nextOpen.startAt)) : "";
  const nextDay = nextDate === today ? "hoy" : nextDate === addLocalDays(today, 1) ? "mañana" : nextOpen ? new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: "long", day: "numeric" }).format(new Date(nextOpen.startAt)) : "";
  const nextLabel = `${nextDay}, ${nextTime}`;
  // Real availability, never invented: how many free start times are left today or tomorrow.
  const few = (count: number) => count <= 4;
  const liveNote = !featured || !open
    ? null
    : open.today > 0
      ? `${featured.name}: ${few(open.today) ? `solo quedan ${open.today}` : `${open.today}`} horario${open.today === 1 ? "" : "s"} hoy`
      : open.tomorrow > 0
        ? `Hoy ya no hay horarios · mañana ${few(open.tomorrow) ? "solo " : ""}quedan ${open.tomorrow}`
        : null;
  const schedule = hoursSummary(hours);
  const realStreet = realAddress(settings);
  const [heroImage, whyImage] = photos;
  const portfolio = gallery.slice(0, 6);
  const fromPrice = services.length ? Math.min(...services.map((service) => service.priceCents)) : null;

  const slugs = serviceSlugs(catalog.categories);
  const base = siteUrl() ?? "";
  const salonSchema = salonJsonLd({
    settings,
    description: brand.hero.lede,
    services,
    bundles: catalog.bundles,
    photos: gallery.length ? gallery : services.flatMap((service) => service.photos),
    hours,
    serviceUrl: (service) => (slugs.has(service.id) ? `${base}/servicios/${slugs.get(service.id)}` : null),
  });
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };

  return (
    <main>
      <StructuredData data={salonSchema} />
      <StructuredData data={faqSchema} />

      {/* 1 · Hero: what it is, why it's worth it, how to book — all on the first screen */}
      <section className="hx-hero">
        <div className="container hx-hero-grid">
          <div className="hx-hero-copy">
            <span className={`hx-badge ${liveNote ? "live" : ""}`}><i aria-hidden="true" />{liveNote ?? brand.hero.badge}</span>
            <span className="eyebrow">{brand.hero.eyebrow}</span>
            <Ornament className="hx-ornament" />
            <h1>
              {brand.hero.titleStart} <em>{brand.hero.titleAccent}</em>
            </h1>
            <p className="lux-lede">{brand.hero.lede}</p>
            <div className="action-row">
              <a className="button large" href="/booking">
                {brand.hero.primaryCta}
                <Icon name="arrow" className="button-icon" />
              </a>
              <a className="button secondary large" href="#servicios">{brand.hero.secondaryCta}</a>
            </div>
            {fromPrice !== null ? (
              <p className="hx-price-note">
                Servicios desde <strong>{money(fromPrice, locale, currency)}</strong> · precio final antes de confirmar
              </p>
            ) : null}
            {featured && nextOpen ? (
              <p className="hx-next">
                <Icon name="clock" />
                <span>Próximo horario para {featured.name.toLowerCase()}: <a href={`/booking?service=${encodeURIComponent(featured.id)}&date=${nextDate}`}>{nextLabel}</a></span>
              </p>
            ) : null}
          </div>
          <div className="hx-arch hx-arch-framed">
            <span className="hx-frame" aria-hidden="true">
              <CornerFlourish className="tl" /><CornerFlourish className="tr" /><CornerFlourish className="bl" /><CornerFlourish className="br" />
            </span>
            {heroImage ? <img src={heroImage.url} alt={heroImage.label} fetchPriority="high" /> : <HeroNailArt />}
            <div className="hx-arch-card">
              <Icon name="sparkle" />
              <div>
                <strong>Manicura rusa en seco</strong>
                <span>Cutícula limpia · esmaltado ultrafino</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2 · Trust: concrete promises, right under the hero */}
      <section className="hx-trust" aria-label="Nuestro compromiso">
        <ul className="container">
          {brand.trust.map((item) => (
            <li key={item.title}>
              <span className="hx-trust-icon"><Icon name={item.icon as IconName} /></span>
              <div>
                <strong>{item.title}</strong>
                <span>{item.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 3 · Menu with prices */}
      <section className="lux-section" id="servicios">
        <div className="container">
          <header className="hx-heading reveal">
            <div>
              <span className="eyebrow">{brand.services.eyebrow}</span>
              <Ornament />
              <h2>{brand.services.title}</h2>
            </div>
            <p>{brand.services.lede}</p>
          </header>
          {catalog.categories.map((category, _index, all) => {
            const items = categoryServices(category);
            // Round 7: every category uses the same columns, so a short list (Pies) has cards the
            // same size as a long one (Manos): four when the longest list has exactly four, else three.
            const longest = Math.max(...all.map((group) => categoryServices(group).length));
            return (
              <div className="hx-menu-group" key={category.id}>
                <h3 className="hx-menu-title">{category.name}</h3>
                <div className={`hx-services cols-${longest === 4 ? 4 : 3}`}>
                  {items.map((service, index) => (
                    <a className="hx-service reveal" key={service.id} href={`/booking?service=${encodeURIComponent(service.id)}`}>
                      <div className="hx-service-media">
                        {service.photos[0] ? <img src={service.photos[0].url} alt={service.name} loading="lazy" /> : <ServiceSwatch index={index} label={service.name} />}
                      </div>
                      <div className="hx-service-body">
                        <div className="hx-service-title">
                          <h4>{service.name}</h4>
                          <strong>{money(service.priceCents, locale, currency)}</strong>
                        </div>
                        <p>{service.description || brand.services.fallbackDescription}</p>
                        <div className="hx-service-meta">
                          <span><Icon name="clock" />{duration(service.durationMinutes)}</span>
                          <span className="hx-service-cta">Reservar</span>
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            );
          })}
          {catalog.bundles.length ? (
            <div className="hx-menu-group hx-bundles">
              <h3 className="hx-menu-title">Paquetes</h3>
              <p className="hx-bundles-lede">Manos y pies al mismo tiempo, con dos especialistas: tu visita dura lo que el servicio más largo.</p>
              <ul className="hx-bundle-list">
                {catalog.bundles.map((bundle) => (
                  <li key={bundle.id}>
                    <a href={`/booking?paquete=${encodeURIComponent(bundle.id)}`}>
                      {bundle.regularPriceCents > bundle.priceCents ? <span className="hx-bundle-save">Ahorras {money(bundle.regularPriceCents - bundle.priceCents, locale, currency)}</span> : null}
                      <span className="hx-bundle-name">{bundle.name}</span>
                      <span className="hx-bundle-meta">{duration(bundle.durationMinutes)}{bundle.regularPriceCents > bundle.priceCents ? <> · <s>{money(bundle.regularPriceCents, locale, currency)}</s></> : null}</span>
                      <strong>{money(bundle.priceCents, locale, currency)}</strong>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="lux-center hx-menu-actions"><a className="button large" href="/booking">{brand.services.cta}</a><Link className="button secondary large" href="/servicios">Ver precios y detalles</Link></div>
        </div>
      </section>

      {/* 4 · How booking works: removes doubt before the click */}
      <section className="lux-section hx-steps-section">
        <div className="container">
          <header className="hx-heading center reveal">
            <span className="eyebrow">{brand.steps.eyebrow}</span>
            <Ornament />
            <h2>{brand.steps.title}</h2>
          </header>
          <ol className="hx-steps reveal">
            {brand.steps.items.map((step, index) => (
              <li key={step.title}>
                <b>{index + 1}</b>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
          <div className="lux-center"><a className="button large" href="/booking">Ver horarios disponibles</a></div>
        </div>
      </section>

      {/* 5 · Why us */}
      <section className="lux-section lux-dark">
        <div className="container lux-split">
          <div className="reveal">
            <span className="eyebrow">{brand.why.eyebrow}</span>
            <h2>
              {brand.why.titleStart} <em>{brand.why.titleAccent}</em>
            </h2>
            <ul className="hx-pillars">
              {brand.why.pillars.map((pillar, index) => (
                <li key={pillar.title}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <h3>{pillar.title}</h3>
                    <p>{pillar.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="hx-arch dark reveal">
            {whyImage ? <img src={whyImage.url} alt={whyImage.label} loading="lazy" /> : <HeroNailArt className="muted-art" />}
          </div>
        </div>
      </section>

      {/* 6 · Portfolio — real work only */}
      {portfolio.length ? (
        <section className="lux-section" id="portafolio">
          <div className="container">
            <header className="hx-heading reveal">
              <div>
                <span className="eyebrow">{brand.portfolio.eyebrow}</span>
                <h2>{brand.portfolio.title}</h2>
              </div>
              <p>{brand.portfolio.lede}</p>
            </header>
            <div className="lux-portfolio">
              {portfolio.map((item, index) => (
                <a key={item.url} className="reveal" href="/galeria">
                  <img src={item.url} alt={`Trabajo de ${salonName} ${index + 1}`} loading="lazy" />
                </a>
              ))}
            </div>
            <p className="hx-more"><a className="button secondary" href="/galeria">Ver la galería completa</a></p>
          </div>
        </section>
      ) : null}

      {/* 7 · Reviews: shown only with real reviews or a real Google profile */}
      {brand.reviews.items.length || reviewsUrl ? (
        <section className="lux-section lux-ivory">
          <div className="container">
            <header className="hx-heading center reveal">
              <span className="eyebrow">{brand.reviews.eyebrow}</span>
              <h2>{brand.reviews.title}</h2>
            </header>
            {brand.reviews.items.length ? (
              <div className="hx-reviews">
                {brand.reviews.items.map((review) => (
                  <figure className="hx-review reveal" key={`${review.name}-${review.text.slice(0, 12)}`}>
                    <div className="hx-stars" aria-hidden="true">{[0, 1, 2, 3, 4].map((star) => <Icon key={star} name="star" />)}</div>
                    <blockquote>“{review.text}”</blockquote>
                    <figcaption>
                      <strong>{review.name}</strong>
                      {review.service || review.source ? <span>{[review.service, review.source].filter(Boolean).join(" · ")}</span> : null}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : null}
            {reviewsUrl ? <div className="lux-center"><a className="button secondary" href={reviewsUrl} target="_blank" rel="noreferrer">{brand.reviews.googleCta}</a></div> : null}
          </div>
        </section>
      ) : null}

      {/* 8 · The experience */}
      <section className="lux-section lux-ivory">
        <div className="container">
          <header className="hx-heading center reveal">
            <span className="eyebrow">{brand.ritual.eyebrow}</span>
            <h2>
              {brand.ritual.titleStart} <em>{brand.ritual.titleAccent}</em>
            </h2>
            <p>{brand.ritual.lede}</p>
          </header>
          <ol className="lux-ritual reveal">
            {brand.ritual.steps.map((step, index) => (
              <li key={step.title}>
                <b>{String(index + 1).padStart(2, "0")}</b>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 9 · FAQ and policies: answers the last doubts before booking */}
      <section className="lux-section" id="preguntas">
        <div className="container hx-faq-grid">
          <header className="reveal">
            <span className="eyebrow">{brand.faq.eyebrow}</span>
            <h2>{brand.faq.title}</h2>
            <p className="muted">¿Otra duda? Escríbenos y te respondemos en el mismo día.</p>
            {waLink ? (
              <a className="button secondary" href={waLink} target="_blank" rel="noreferrer">
                <Icon name="chat" className="button-icon lead" />
                WhatsApp
              </a>
            ) : null}
          </header>
          <div className="hx-faq reveal">
            {faq.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 10 · Final call to action */}
      <section className="hx-final">
        <div className="container hx-final-inner reveal">
          <span className="eyebrow">{brand.finalCta.eyebrow}</span>
          <Ornament />
          <h2>
            {brand.finalCta.titleStart} <em>{brand.finalCta.titleAccent}</em>
          </h2>
          <p className="lux-lede">{brand.finalCta.lede}</p>
          <div className="action-row">
            <a className="button light large" href="/booking">{brand.finalCta.primary}</a>
            {waLink ? <a className="button on-dark large" href={waLink} target="_blank" rel="noreferrer">{brand.finalCta.whatsapp}</a> : null}
          </div>
          <ul className="hx-final-facts">
            <li><Icon name="pin" />{realStreet ? <a href={mapsUrl(realStreet, salonName)} target="_blank" rel="noreferrer">{realStreet}, Guadalajara · Cómo llegar</a> : "Guadalajara, Jalisco"}</li>
            <li><Icon name="clock" />{schedule.length ? `${schedule.join(" · ")} · solo con cita` : "Atención solo con cita"}</li>
            {instagram ? <li><Icon name="heart" /><a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></li> : null}
          </ul>
        </div>
      </section>
    </main>
  );
}
