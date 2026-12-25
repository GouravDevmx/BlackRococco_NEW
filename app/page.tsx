import { configuredAppUrl } from "@/lib/app-url";
import { formatMoney } from "@/lib/format-money";
import { brand, faqItems, googleReviewsUrl, salonInstagram } from "@/lib/brand";
import { whatsappLink } from "@/lib/contact";
import { db } from "@/lib/db";
import { getSalonSettings } from "@/lib/settings";
import { Icon, type IconName } from "@/components/Icons";
import { HeroNailArt, ServiceSwatch } from "@/components/NailArt";

export const dynamic = "force-dynamic";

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

/** Search engines read this to show the salon, its services and FAQ in results. */
function StructuredData({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

export default async function HomePage() {
  const [services, gallery, settings, catalogue] = await Promise.all([
    safe(
      db.service.findMany({
        where: { active: true },
        orderBy: [{ sortOrder: "asc" }, { category: "asc" }, { name: "asc" }],
        take: 6,
      }),
      [],
    ),
    safe(
      db.galleryItem.findMany({
        where: { active: true },
        orderBy: [{ featured: "desc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
        take: 7,
        include: { service: { select: { name: true } } },
      }),
      [],
    ),
    getSalonSettings().catch(() => null),
    // "Desde" covers the whole public catalogue (every active service the booking page offers),
    // not only the six featured cards. Null when the query fails or the catalogue is empty.
    safe(db.service.aggregate({ where: { active: true }, _min: { priceCents: true } }), null),
  ]);

  const locale = settings?.locale || "es-MX";
  const currency = settings?.currency || "MXN";
  const salonName = settings?.name || brand.name;
  const waLink = whatsappLink(settings?.whatsapp);
  const instagram = salonInstagram();
  const reviewsUrl = googleReviewsUrl();
  const faq = faqItems(settings?.cancellationCutoffHours ?? null);
  const [heroImage, ...rest] = gallery;
  const whyImage = rest[0];
  const portfolio = gallery.slice(heroImage ? 1 : 0, (heroImage ? 1 : 0) + 6);
  const fromPrice = catalogue?._min.priceCents ?? null;
  const address = settings?.address && !/pendiente/i.test(settings.address) ? settings.address : null;
  const appUrl = configuredAppUrl() ?? "";

  const salonSchema = {
    "@context": "https://schema.org",
    "@type": "NailSalon",
    name: salonName,
    description: brand.hero.lede,
    ...(appUrl ? { url: appUrl } : {}),
    ...(settings?.phone ? { telephone: settings.phone } : {}),
    ...(address ? { address: { "@type": "PostalAddress", streetAddress: address, addressLocality: "Guadalajara", addressRegion: "Jalisco", addressCountry: "MX" } } : { areaServed: "Guadalajara, Jalisco" }),
    ...(instagram ? { sameAs: [`https://instagram.com/${instagram}`] } : {}),
    ...(services.length
      ? {
          hasOfferCatalog: {
            "@type": "OfferCatalog",
            name: "Servicios",
            itemListElement: services.map((service) => ({
              "@type": "Offer",
              price: (service.priceCents / 100).toFixed(2),
              priceCurrency: currency,
              itemOffered: { "@type": "Service", name: service.name },
            })),
          },
        }
      : {}),
  };
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };

  return (
    <main className="home">
      <StructuredData data={salonSchema} />
      <StructuredData data={faqSchema} />

      {/* 1 · Hero: what it is, why it's worth it, how to book — all on the first screen */}
      <section className="hx-hero">
        <div className="container hx-hero-grid">
          <div className="hx-hero-copy">
            <span className="hx-badge"><i aria-hidden="true" />{brand.hero.badge}</span>
            <span className="eyebrow">{brand.hero.eyebrow}</span>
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
          </div>
          <div className="hx-arch">
            {heroImage ? <img src={heroImage.imageUrl} alt={heroImage.title} fetchPriority="high" /> : <HeroNailArt />}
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
              <h2>{brand.services.title}</h2>
            </div>
            <p>{brand.services.lede}</p>
          </header>
          {services.length ? (
            <div className={`hx-services count-${Math.min(services.length, 6)}`}>
              {services.map((service, index) => (
                <a className="hx-service reveal" key={service.id} href={`/booking?service=${encodeURIComponent(service.id)}`}>
                  <div className="hx-service-media">
                    {service.imageUrl ? <img src={service.imageUrl} alt={service.name} loading="lazy" /> : <ServiceSwatch index={index} label={service.name} />}
                    <span className="hx-chip">{service.category}</span>
                  </div>
                  <div className="hx-service-body">
                    <div className="hx-service-title">
                      <h3>{service.name}</h3>
                      <strong>{money(service.priceCents, locale, currency)}</strong>
                    </div>
                    <p>{service.description || brand.services.fallbackDescription}</p>
                    <div className="hx-service-meta">
                      <span><Icon name="clock" />{duration(service.durationMinutes)}</span>
                      <span className="hx-service-cta">Reservar <Icon name="arrow" /></span>
                    </div>
                  </div>
                </a>
              ))}
            </div>
          ) : null}
          <div className="lux-center"><a className="button large" href="/booking">{brand.services.cta}</a></div>
        </div>
      </section>

      {/* 4 · How booking works: removes doubt before the click */}
      <section className="lux-section hx-steps-section">
        <div className="container">
          <header className="hx-heading center reveal">
            <span className="eyebrow">{brand.steps.eyebrow}</span>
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
            {whyImage ? <img src={whyImage.imageUrl} alt={whyImage.title} loading="lazy" /> : <HeroNailArt className="muted-art" />}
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
              {portfolio.map((item) => (
                <a key={item.id} className="reveal" href="/gallery">
                  <figure style={{ margin: 0, height: "100%" }}>
                    <img src={item.thumbnailUrl || item.imageUrl} alt={item.title} loading="lazy" />
                    <figcaption>
                      <strong>{item.title}</strong>
                      {item.service?.name ? <small>{item.service.name}</small> : null}
                    </figcaption>
                  </figure>
                </a>
              ))}
            </div>
            <div className="lux-center"><a className="button secondary" href="/gallery">{brand.portfolio.cta}</a></div>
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
          <h2>
            {brand.finalCta.titleStart} <em>{brand.finalCta.titleAccent}</em>
          </h2>
          <p className="lux-lede">{brand.finalCta.lede}</p>
          <div className="action-row">
            <a className="button light large" href="/booking">{brand.finalCta.primary}</a>
            {waLink ? <a className="button on-dark large" href={waLink} target="_blank" rel="noreferrer">{brand.finalCta.whatsapp}</a> : null}
          </div>
          <ul className="hx-final-facts">
            <li><Icon name="pin" />{address || "Guadalajara, Jalisco"}</li>
            <li><Icon name="clock" />Atención solo con cita</li>
            {instagram ? <li><Icon name="heart" /><a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></li> : null}
          </ul>
        </div>
      </section>
    </main>
  );
}
