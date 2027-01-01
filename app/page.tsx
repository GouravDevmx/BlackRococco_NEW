import type { Metadata } from "next";
import Link from "next/link";
import StructuredData from "@/components/StructuredData";
import ReviewForm from "@/components/ReviewForm";
import ServiceMenu, { type MenuTab } from "@/components/ServiceMenu";
import FocusPhoto from "@/components/FocusPhoto";
import { packageLook } from "@/components/NailArt";
import HeroNail, { HeroBrand } from "@/components/HeroNail";
import ServiceDialog from "@/components/ServiceDialog";
import { bookingExtras } from "@/lib/booking/extras";
import { db } from "@/lib/db";
import { shortDescription } from "@/lib/description";
import { detailRules, serviceDetails } from "@/lib/service-details";
import { formatMoney } from "@/lib/format-money";
import { brand, faqItems, googlePlaceId, googleReviewsUrl, googleWriteReviewUrl } from "@/lib/brand";
import { depositLine } from "@/lib/deposit-copy";
import { bookingMessage, displayPhone, telHref, whatsappLink } from "@/lib/contact";
import { areaIcon, categoryServices, publicCatalog, publicGallery } from "@/lib/public-catalog";
import { openings, popularServiceId, popularServiceIds, saturdayOpenings } from "@/lib/booking/availability-service";
import { shortCount } from "@/lib/announcement";
import { hoursSummary, mapEmbedUrl, mapsUrl, openingHours, realAddress, salonJsonLd, serviceSlugs, siteUrl } from "@/lib/seo";
import { getSalonSettings } from "@/lib/settings";
import { photoUrl } from "@/lib/photo-storage";
import { publishedReviews } from "@/lib/reviews";
import { guideText, guides } from "@/lib/guides";
import { homeContent, say } from "@/lib/home-content";
import { localizeCatalog, localizeExtras, menuEnglish } from "@/lib/menu-english";
import { intlLocale, localePath, pageAlternates, tr, type Lang } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";
import { Icon, type IconName } from "@/components/Icons";
import { liveOffers, offerHref, offerText, type OfferKind } from "@/lib/offers";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { alternates: pageAlternates(await currentLang(), "/") };
}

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

const OFFER_ICONS: Record<OfferKind, IconName> = { first: "heart", christmas: "tree", newyear: "firework", valentine: "heart", mothers: "heart", birthday: "cake", other: "gift" };

/** True when `date` (YYYY-MM-DD) is tomorrow in the salon's time zone. */
function isTomorrow(date: string, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000)) === date;
}

function Stars({ value, label }: { value: number; label: string }) {
  const full = Math.round(value);
  return (
    <span className="hm-stars" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => <Icon key={star} name="star" className={star <= full ? "icon on" : "icon"} />)}
    </span>
  );
}

/** "horario"/"horarios" and "time"/"times" in one place. */
function times(lang: Lang, count: number) {
  return lang === "en" ? (count === 1 ? "1 time" : `${count} times`) : count === 1 ? "1 horario" : `${count} horarios`;
}

/**
 * 1.20 (GS, 28 Dec 18:21): a richer home page again, with room for information. The menu is
 * cards with a description; tapping a service opens its page and "Reservar" is its own button.
 * The highlights (4,000+ clientas…), every section's text and which sections show are edited in
 * Admin › Página de inicio, in Spanish and English.
 */
export default async function HomePage() {
  const lang = await currentLang();
  const t = (es: string, vars?: Record<string, string | number>) => tr(lang, es, vars);
  const lp = (path: string) => localePath(lang, path);

  const [rawCatalog, settings, gallery, hours, reviews, english, rawExtras] = await Promise.all([
    safe(publicCatalog(), { categories: [], technicians: [], bundles: [] }),
    getSalonSettings().catch(() => null),
    safe(publicGallery(), []),
    safe(openingHours(), []),
    safe(publishedReviews(), { reviews: [], count: 0, average: null }),
    lang === "en" ? menuEnglish() : Promise.resolve(new Map()),
    safe(bookingExtras(db), []),
  ]);
  const catalog = localizeCatalog(rawCatalog, lang, english);
  const content = homeContent(settings?.homeContent);
  const show = content.sections;
  const services = catalog.categories.flatMap(categoryServices);
  const popular = await safe(popularServiceId(services[0]?.id ?? null), services[0]?.id ?? null);
  const featured = services.find((service) => service.id === popular) ?? services[0] ?? null;
  const [open, saturday, popularIds] = await Promise.all([
    featured ? safe(openings(featured.id), null) : Promise.resolve(null),
    featured ? safe(saturdayOpenings(featured.id), null) : Promise.resolve(null),
    safe(popularServiceIds(2, 3), [] as string[]),
  ]);
  const popularSet = new Set(popularIds);

  const locale = lang === "en" ? intlLocale(lang) : settings?.locale || "es-MX";
  const currency = settings?.currency || "MXN";
  const money = (cents: number) => formatMoney(cents, settings?.locale || "es-MX", currency);
  const salonName = settings?.name || brand.name;
  const timezone = settings?.timezone || "America/Mexico_City";
  const copy = brand.home;

  // Real availability, never invented: free start times left today (or tomorrow).
  const featuredName = featured ? (lang === "en" ? featured.name : featured.name.toLowerCase()) : "";
  const liveNote = !featured || !open
    ? null
    : open.today > 0
      ? t("Hoy quedan {times} para {service}", { times: times(lang, open.today), service: featuredName })
      : open.tomorrow > 0
        ? t("Mañana hay {times} para {service}", { times: times(lang, open.tomorrow), service: featuredName })
        : null;
  const nextOpen = open?.next ?? null;
  // The coming Saturday, when it is nearly full (real count; not when "mañana" already said it).
  const tomorrowIsSaturday = saturday ? isTomorrow(saturday.date, timezone) : false;
  const saturdayLabel = saturday ? new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" }).format(new Date(`${saturday.date}T12:00:00Z`)).replace(".", "") : "";
  const saturdayCap = saturdayLabel.charAt(0).toUpperCase() + saturdayLabel.slice(1);
  const saturdayNote = !saturday || !saturday.working || saturday.free > 6 || tomorrowIsSaturday || !featured
    ? null
    : saturday.free === 0
      ? t("El {day} ya está lleno", { day: saturdayLabel })
      : saturday.free === 1 ? t("{day}: queda 1 horario", { day: saturdayCap }) : t("{day}: quedan {n} horarios", { day: saturdayCap, n: saturday.free });
  const nextDate = nextOpen ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nextOpen.startAt)) : "";

  const heroPhoto = settings?.heroPhotoPath ? { url: photoUrl(settings.heroPhotoPath), width: settings.heroPhotoWidth, height: settings.heroPhotoHeight } : null;
  const aboutPhoto = settings?.aboutPhotoPath ? { url: photoUrl(settings.aboutPhotoPath) } : gallery[heroPhoto ? 0 : 1] ?? null;
  const work = gallery.slice(0, 8);

  const googleUrl = googleReviewsUrl(settings);
  const placeId = googlePlaceId(googleUrl);
  const googleRating = content.showGoogleRating ? settings?.googleRating ?? null : null;
  const googleCount = settings?.googleReviewCount ?? null;
  const reviewsOpen = settings?.reviewsOpen ?? true;
  const ratingText = (value: number) => value.toLocaleString(locale, { minimumFractionDigits: 1 });

  const waLink = whatsappLink(settings?.whatsapp, bookingMessage(lang));
  const groupsLink = whatsappLink(settings?.whatsapp, lang === "en" ? "Hi, I'd like a proposal for a group or event. Date: … Guests: …" : copy.groupsMessage);
  const instagram = settings?.instagram;
  const phone = displayPhone(settings?.phone);
  const tel = telHref(settings?.phone);
  const street = realAddress(settings);
  const schedule = hoursSummary(hours, lang);
  const faq = faqItems(
    settings?.cancellationCutoffHours ?? null,
    settings ? depositLine(settings, settings.locale, settings.currency, lang) : undefined,
    catalog.technicians.length >= 2,
    lang,
  );

  const heroTitle = lang === "en" ? content.english.heroTitle || settings?.heroTitle || copy.heroTitle : settings?.heroTitle || copy.heroTitle;
  const heroSubtitle = lang === "en" ? content.english.heroSubtitle || settings?.heroSubtitle || copy.heroSubtitle : settings?.heroSubtitle || copy.heroSubtitle;
  const aboutTitle = lang === "en" ? content.english.aboutTitle || settings?.aboutTitle || copy.aboutTitle : settings?.aboutTitle || copy.aboutTitle;
  const aboutText = lang === "en" ? content.english.aboutText || settings?.aboutText || copy.aboutText : settings?.aboutText || copy.aboutText;
  // 1.25: only what the salon set up, and only on its dates. An offer for a hidden service is not shown.
  const sold = new Set([...services.map((service) => `service:${service.id}`), ...catalog.bundles.map((bundle) => `bundle:${bundle.id}`), "booking"]);
  const offers = liveOffers(content.offers.filter((offer) => sold.has(offer.target)), timezone);
  const season = offers.some((offer) => offer.kind === "newyear") ? "sparks" : offers.some((offer) => offer.kind === "christmas") ? "snow" : null;
  const untilText = (date: string) => t("Hasta el {date}", { date: new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: lang === "en" ? "short" : "long" }).format(new Date(`${date}T12:00:00Z`)) });
  const highlights = content.highlights.filter((item) => say(item.label, lang).trim());

  // The menu: one tab per category, then packages. Slugs come from the Spanish names, so the
  // service pages keep one address in both languages.
  const slugs = serviceSlugs(rawCatalog.categories);
  const bundleNames = new Map(services.map((service) => [service.id, service.name]));
  const tabs: MenuTab[] = catalog.categories
    .map((category) => ({
      id: category.id,
      name: category.name,
      icon: areaIcon(category),
      cards: categoryServices(category).map((service) => ({
        id: service.id,
        name: service.name,
        description: shortDescription(service.description),
        price: money(service.priceCents),
        duration: duration(service.durationMinutes),
        popular: popularSet.has(service.id),
        photo: service.photos[0] ?? null,
        detailsHref: slugs.has(service.id) ? lp(`/servicios/${slugs.get(service.id)}`) : null,
        bookHref: `${lp("/booking")}?service=${encodeURIComponent(service.id)}`,
      })),
    }))
    .filter((tab) => tab.cards.length);
  const promos: MenuTab["cards"] = catalog.bundles.map((bundle) => ({
        id: bundle.id,
        name: bundle.name,
        description: shortDescription(bundle.description),
        price: money(bundle.priceCents),
        duration: duration(bundle.durationMinutes),
        popular: false,
        photo: bundle.photos[0] ?? null,
        detailsHref: null,
        bookHref: `${lp("/booking")}?paquete=${encodeURIComponent(bundle.id)}`,
        regularPrice: bundle.regularPriceCents > bundle.priceCents ? money(bundle.regularPriceCents) : null,
        saving: bundle.regularPriceCents > bundle.priceCents ? money(bundle.regularPriceCents - bundle.priceCents) : null,
        includes: bundle.serviceIds.map((id) => bundleNames.get(id)).filter(Boolean).join(" + "),
      }));
  // 1.24: what makes each package worth it: the time two specialists save, and the biggest saving.
  const minutesOf = new Map(services.map((service) => [service.id, service.durationMinutes]));
  const savedShare = (bundle: (typeof catalog.bundles)[number]) => (bundle.regularPriceCents > bundle.priceCents ? 1 - bundle.priceCents / bundle.regularPriceCents : 0);
  const shares = catalog.bundles.map(savedShare);
  const promoExtras = new Map(catalog.bundles.map((bundle, index) => {
    const saved = bundle.serviceIds.reduce((sum, id) => sum + (minutesOf.get(id) ?? 0), 0) - bundle.durationMinutes;
    const look = packageLook(bundle.name, index);
    return [bundle.id, { time: saved >= 15 ? duration(saved) : null, look, best: shares.length > 1 && shares[index] > 0 && shares.every((share, other) => other === index || share < shares[index]) }];
  }));
  // 1.22: packages have their own section near the top; without it they are a tab of the menu.
  const showPromos = show.promos && promos.length > 0;
  if (promos.length && !showPromos) {
    tabs.push({
      id: "paquetes",
      name: t("Paquetes"),
      icon: "gift",
      note: t("Manos y pies al mismo tiempo, con dos especialistas: tu visita dura lo que el servicio más largo."),
      cards: promos,
    });
  }
  // Everything the details window needs, from the same menu as the cards.
  const details = serviceDetails(catalog, localizeExtras(rawExtras, lang, english), lang);
  const fromPrice = services.length ? Math.min(...services.map((service) => service.priceCents)) : null;

  const base = siteUrl() ?? "";
  const salonSchema = salonJsonLd({
    settings,
    description: heroSubtitle,
    services,
    bundles: catalog.bundles,
    photos: [
      ...(heroPhoto?.width && heroPhoto.height ? [{ url: heroPhoto.url, width: heroPhoto.width, height: heroPhoto.height }] : []),
      ...(gallery.length ? gallery : services.flatMap((service) => service.photos)),
    ],
    hours,
    serviceUrl: (service) => (slugs.has(service.id) ? `${base}${lp(`/servicios/${slugs.get(service.id)}`)}` : null),
  });
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: lang === "en" ? "en" : "es-MX",
    mainEntity: faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };

  return (
    <main className="hm hm20">
      <StructuredData data={salonSchema} />
      {show.faq ? <StructuredData data={faqSchema} /> : null}

      {/* The first screen: what the studio is, the salon's own highlights and the booking button. */}
      <section className="hm-hero hm20-hero hm23-hero">
        {/* 1.23: the photo has no frame: its edges fall into the black of the page. */}
        {heroPhoto ? (
          <>
          <div className="hm23-light has-own">
            <img className="own" src={heroPhoto.url} alt={t("{name}, estudio de uñas en Guadalajara", { name: salonName })} fetchPriority="high" width={heroPhoto.width ?? undefined} height={heroPhoto.height ?? undefined} />
          </div>
          <HeroBrand brand={salonName} />
          </>
        ) : <HeroNail alt={t("Manos con manicura en gelish rojo brillante")} season={season} brand={salonName} />}
        <div className="container hm20-hero-grid">
          <div className="hm-hero-copy">
            {/* 1.25 (GS, 31 Dec): the salon's offers, on the photo and before anything else she reads. */}
            {offers.length ? (
              <ul className="hero-offers" data-count={offers.length} aria-label={t("Ofertas")}>
                {offers.map((offer) => {
                  const text = offerText(offer, lang);
                  return (
                    <li key={offer.id}>
                      <a href={offerHref(offer, lp("/booking"))}>
                        <Icon name={OFFER_ICONS[offer.kind]} />
                        <span className="ho-text">
                          <strong>{text.value ? <b>{text.value} </b> : null}{text.title}</strong>
                          {text.detail || text.until ? <small>{[text.detail, text.until ? untilText(text.until) : ""].filter(Boolean).join(" · ")}</small> : null}
                        </span>
                        <span className="ho-go" aria-hidden="true"><Icon name="arrow" /></span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <h1>{heroTitle}</h1>
            <p className="hm-hero-sub">{heroSubtitle}</p>
            <div className="hm-hero-actions">
              <a className="button large" href={lp("/booking")}>{t("Reservar cita")}</a>
              <a className="hm-link-light" href="#servicios">{fromPrice !== null ? t("Servicios desde {price}", { price: money(fromPrice) }) : t("Ver servicios")}</a>
            </div>
            {/* 1.21: the menu's categories on the first screen, one tap from their services. */}
            {show.services && tabs.length + (showPromos ? 1 : 0) > 1 ? (
              <ul className="hm-cats" aria-label={t("Categorías de servicios")}>
                {tabs.map((tab) => <li key={tab.id}><a href="#servicios" data-menu-tab={tab.id}><Icon name={tab.icon} />{tab.name}</a></li>)}
                {showPromos ? <li><a href="#paquetes"><Icon name="gift" />{t("Paquetes")}</a></li> : null}
              </ul>
            ) : null}
          </div>
        </div>
      </section>

      {/* 1.27 (GS, 31 Dec): the salon's figures and today's free times in one slim line under the photo. */}
      {highlights.length || googleRating || (instagram && settings?.instagramFollowers) || liveNote || saturdayNote ? (
        <div className="hm-band">
          <div className="container hm-band-row">
        {highlights.length || googleRating ? (
          <ul className="hm20-highlights" aria-label={t("Lo que nos distingue")}>
            {highlights.map((item) => (
              <li key={`${item.value}-${item.label.es}`} className={item.value ? "has-value" : ""}>
                {item.value ? <strong>{item.value}</strong> : null}
                <span>{say(item.label, lang)}</span>
              </li>
            ))}
            {googleRating && googleUrl ? (
              <li className="has-value">
                <a href={googleUrl} target="_blank" rel="noreferrer">
                  <strong>{ratingText(googleRating)}</strong>
                  <span><Stars value={googleRating} label={t("{n} de 5 estrellas en Google", { n: ratingText(googleRating) })} />{googleCount ? t("{n} reseñas en Google", { n: googleCount }) : t("en Google")}</span>
                </a>
              </li>
            ) : null}
          </ul>
        ) : null}
        {instagram && settings?.instagramFollowers ? (
          <a className="hm-ig" href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">
            <span>{t("{n} seguidoras en Instagram", { n: lang === "en" ? settings.instagramFollowers.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 }) : shortCount(settings.instagramFollowers) })}</span>
          </a>
        ) : null}
        {liveNote ? (
          <p className="hm-live"><i aria-hidden="true" />{nextOpen ? <a href={`${lp("/booking")}?service=${encodeURIComponent(featured!.id)}&date=${nextDate}`}>{liveNote}</a> : liveNote}</p>
        ) : null}
        {saturdayNote ? (
          <p className={`hm-live ${saturday?.free ? "few" : "full"}`}><i aria-hidden="true" />{saturday?.free ? <a href={`${lp("/booking")}?service=${encodeURIComponent(featured!.id)}&date=${saturday.date}`}>{saturdayNote}</a> : saturdayNote}</p>
        ) : null}
          </div>
        </div>
      ) : null}

      {/* 1.22 (GS, 30 Dec): what the salon promotes comes first, right after the welcome. */}
      {showPromos ? (
        <section className="hm-section hm22-promos" id="paquetes" aria-labelledby="promos-title">
          <div className="container">
            <div className="hm-head">
              <div>
                <h2 id="promos-title">{say(content.promosTitle, lang)}</h2>
                <p className="hm-note">{say(content.promosNote, lang)}</p>
              </div>
            </div>
            <ul className="pr-grid">
              {promos.map((card) => (
                <li className={`pr-card ${promoExtras.get(card.id)?.best ? "best" : ""}`} key={card.id}>
                  <div className="pr-photo lit">
                    {card.photo
                      ? <img src={card.photo.url} alt="" loading="lazy" width={card.photo.width} height={card.photo.height} />
                      : <img src={`/scene/pk-${promoExtras.get(card.id)?.look ?? "gelish"}.webp`} alt="" loading="lazy" width={960} height={720} />}
                    {promoExtras.get(card.id)?.best ? <p className="pr-best">{t("El que más ahorra")}</p> : null}
                  </div>
                  <h3><button type="button" className="sm-open" data-service-details={card.id}>{card.name}</button></h3>
                  <p className="pr-includes">{card.includes}</p>
                  <p className="pr-price"><strong>{card.price}</strong>{card.regularPrice ? <s aria-label={t("Precio por separado {amount}", { amount: card.regularPrice })}>{card.regularPrice}</s> : null}<span><Icon name="clock" />{card.duration}</span></p>
                  {card.saving ? <p className="pr-save"><Icon name="gift" />{promoExtras.get(card.id)?.time ? t("Ahorras {amount} y hasta {time}", { amount: card.saving, time: promoExtras.get(card.id)!.time! }) : t("Ahorras {amount}", { amount: card.saving })}</p> : null}
                  <div className="pr-actions">
                    <button type="button" className="sm-details sm-open" data-service-details={card.id} aria-label={t("Ver detalles de {name}", { name: card.name })}>{t("Ver detalles")}</button>
                    <a className="button" href={card.bookHref} aria-label={t("Reservar {name}", { name: card.name })}>{t("Reservar")}</a>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {show.services ? (
        <section className="hm-section hm20-menu" id="servicios" aria-labelledby="carta-title">
          <div className="container">
            <div className="hm-head">
              <div>
                <h2 id="carta-title">{say(content.servicesTitle, lang)}</h2>
                <p className="hm-note">{say(content.servicesNote, lang)}</p>
              </div>
              <Link className="hm-link" href={lp("/servicios")}>{t("Ver todos los precios")}</Link>
            </div>
            <ServiceMenu tabs={tabs} />
          </div>
        </section>
      ) : null}

      {/* Real work only: shown once the studio uploads photos to Galería. */}
      {show.work && work.length ? (
        <section className="hm-section hm-work" aria-labelledby="work-title">
          <div className="container">
            <div className="hm-head">
              <h2 id="work-title">{t("Nuestro trabajo")}</h2>
              <Link className="hm-link" href={lp("/galeria")}>{t("Ver galería")}</Link>
            </div>
            <div className="hm-work-strip">
              {work.map((photo, index) => (
                <a key={photo.url} href={lp("/galeria")}><img src={photo.url} alt={t("Trabajo de {name} {n}", { name: salonName, n: index + 1 })} loading="lazy" width={photo.width} height={photo.height} /></a>
              ))}
            </div>
            {instagram ? <p className="hm-note">{t("Más diseños en Instagram:")} <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></p> : null}
          </div>
        </section>
      ) : null}

      {show.why ? (
        <section className={`hm-section hm20-why has-photo`} aria-labelledby="about-title">
          <div className="container hm20-why-grid">
            <div className="hm20-why-copy">
              <h2 id="about-title">{aboutTitle}</h2>
              {aboutText.split(/\n{2,}/).map((paragraph) => <p key={paragraph.slice(0, 24)}>{paragraph}</p>)}
            </div>
            {content.pillars.length ? (
              <ul className="hm20-pillars">
                {content.pillars.map((pillar) => (
                  <li key={pillar.title.es}>
                    <h3>{say(pillar.title, lang)}</h3>
                    <p>{say(pillar.text, lang)}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="hm20-why-media">
              {aboutPhoto
                ? <FocusPhoto src={aboutPhoto.url} alt={t("El estudio {name}", { name: salonName })} loading="lazy" />
                : <FocusPhoto src="/scene/macro-720.webp" srcSet="/scene/macro-720.webp 720w, /scene/macro-1100.webp 1100w" sizes="(min-width: 900px) 420px, 92vw" width={1100} height={1313} alt={t("Uña con gelish verde oscuro, vista de cerca")} loading="lazy" />}
            </div>
          </div>
        </section>
      ) : null}

      {show.groups && groupsLink ? (
        <section className="hm-section hm20-groups" aria-labelledby="groups-title">
          <div className="container">
            <div className="hm20-groups-card">
              <div>
                <h2 id="groups-title">{say(content.groupsTitle, lang)}</h2>
                <p>{say(content.groupsText, lang)}</p>
              </div>
              <a className="button light" href={groupsLink} target="_blank" rel="noreferrer">{say(content.groupsCta, lang)}</a>
            </div>
          </div>
        </section>
      ) : null}

      {/* Reviews: published by the salon from Admin › Reseñas; anyone who visited can leave one. */}
      {show.reviews ? (
        <section className="hm-section hm-reviews" id="resenas" aria-labelledby="reviews-title">
          <div className="container">
            <div className="hm-head">
              <h2 id="reviews-title">{say(content.reviewsTitle, lang)}</h2>
              {googleUrl ? <a className="hm-link" href={googleUrl} target="_blank" rel="noreferrer">{t("Leer en Google")}</a> : null}
            </div>
            {googleRating || reviews.count ? (
              <p className="hm-review-summary">
                {googleRating ? <><Stars value={googleRating} label={t("{n} de 5 estrellas en Google", { n: ratingText(googleRating) })} /> <strong>{ratingText(googleRating)}</strong> {t("en Google")}{googleCount ? ` (${googleCount})` : ""}</> : null}
                {googleRating && reviews.count ? <span className="hm-sep" aria-hidden="true" /> : null}
                {reviews.count && reviews.average ? <><strong>{ratingText(reviews.average)}</strong> {t("en este sitio")} ({reviews.count})</> : null}
              </p>
            ) : null}
            <div className={`hm22-reviews ${reviews.reviews.length > 2 ? "many" : reviews.reviews.length ? "" : "none"}`}>
            {reviews.reviews.length ? (
              <ul className="hm-review-list">
                {reviews.reviews.map((review) => (
                  <li key={review.id}>
                    <Stars value={review.rating} label={t("{n} de 5 estrellas", { n: review.rating })} />
                    <blockquote>{review.text}</blockquote>
                    <p className="hm-review-by">
                      <strong>{review.name}</strong>
                      {review.serviceName ? ` · ${review.serviceName}` : ""}
                      {review.verified ? <span className="hm-verified"><Icon name="check" />{t("Clienta verificada")}</span> : null}
                    </p>
                    {review.reply ? <p className="hm-reply"><strong>{t("Respuesta del estudio:")}</strong> {review.reply}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {reviewsOpen ? (
              <div className="hm22-invite">
                <p className="hm-note hm20-invite">{say(content.reviewsInvite, lang)}</p>
                <ReviewForm services={services.map((service) => service.name)} googleWriteUrl={googleUrl ? googleWriteReviewUrl(googleUrl) : null} />
              </div>
            ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {show.steps && content.steps.length ? (
        <section className="hm-section hm20-steps" aria-labelledby="steps-title">
          <div className="container">
            <div className="hm-head">
              <h2 id="steps-title">{say(content.stepsTitle, lang)}</h2>
              <a className="button" href={lp("/booking")}>{t("Ver horarios libres")}</a>
            </div>
            <ol className="hm20-step-list">
              {content.steps.map((step, index) => (
                <li key={step.title.es}>
                  <span className="hm20-step-n" aria-hidden="true">{index + 1}</span>
                  <h3>{say(step.title, lang)}</h3>
                  <p>{say(step.text, lang)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      ) : null}

      {show.faq ? (
        <section className="hm-section" id="preguntas" aria-labelledby="faq-title">
          <div className="container hm-faq-grid">
            <div>
              <h2 id="faq-title">{t("Preguntas frecuentes")}</h2>
              {waLink ? <p className="hm-note">{t("¿Otra duda?")} <a href={waLink} target="_blank" rel="noreferrer">{t("Escríbenos por WhatsApp")}</a>{t("; te respondemos el mismo día.")}</p> : null}
              <ul className="hm-guides" aria-label={t("Guías")}>
                {guides.map((guide) => <li key={guide.slug}><Link href={lp(`/guias/${guide.slug}`)}>{guideText(guide, lang).title}</Link></li>)}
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
      ) : null}

      {show.visit ? (
        <section className="hm-section hm-visit" aria-labelledby="visit-title">
          <div className="container hm-visit-grid">
            <div>
              <h2 id="visit-title">{t("Visítanos")}</h2>
              <dl className="hm-visit-list">
                <div>
                  <dt><Icon name="pin" />{t("Dirección")}</dt>
                  <dd>{street ? <>{street}<br /><a href={mapsUrl(street, salonName, placeId)} target="_blank" rel="noreferrer">{t("Cómo llegar")}</a></> : "Guadalajara, Jalisco"}</dd>
                </div>
                <div>
                  <dt><Icon name="clock" />{t("Horario")}</dt>
                  <dd>{schedule.length ? schedule.map((line) => <span key={line}>{line}</span>) : t("Solo con cita")}{schedule.length ? <span className="hm-muted">{t("Solo con cita")}</span> : null}</dd>
                </div>
                {phone || waLink || instagram ? (
                  <div>
                    <dt><Icon name="chat" />{t("Contacto")}</dt>
                    <dd>
                      {phone && tel ? <a href={tel}>{phone}</a> : null}
                      {waLink ? <a href={waLink} target="_blank" rel="noreferrer">WhatsApp</a> : null}
                      {instagram ? <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a> : null}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <a className="button large" href={lp("/booking")}>{t("Reservar cita")}</a>
            </div>
            {street ? (
              <iframe className="hm22-map" title={t("Mapa de {name}", { name: salonName })} src={mapEmbedUrl(street, salonName, lang)} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
            ) : null}
          </div>
        </section>
      ) : null}
      {settings ? <ServiceDialog services={details} rules={detailRules(settings, lang, lp("/booking"))} /> : null}
    </main>
  );
}
