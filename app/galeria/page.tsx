import { ServiceArt } from "@/components/NailArt";
import type { Metadata } from "next";
import GalleryGrid from "@/components/GalleryGrid";
import { publicGallery } from "@/lib/public-catalog";
import { getSalonSettings } from "@/lib/settings";
import { localePath, pageAlternates, tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

// While the gallery has no photos, search engines skip it (links still count); it is indexed with its first photo.
export async function generateMetadata(): Promise<Metadata> {
  const [photos, lang] = await Promise.all([publicGallery().catch(() => null), currentLang()]);
  const base: Metadata = {
    title: tr(lang, "Galería de uñas: trabajos reales en Guadalajara"),
    description: tr(lang, "Fotos de manicura rusa, gelish, uñas acrílicas y pedicura hechas en nuestro estudio de Guadalajara. Mira el trabajo real y reserva en línea."),
    alternates: pageAlternates(lang, "/galeria"),
  };
  return photos && photos.length === 0 ? { ...base, robots: { index: false, follow: true } } : base;
}

export default async function GalleryPage() {
  const [photos, settings, lang] = await Promise.all([publicGallery(), getSalonSettings(), currentLang()]);
  const t = (es: string) => tr(lang, es);
  const instagram = settings.instagram;
  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container">
          <h1>{t("Galería")}</h1>
          <p>{photos.length ? t("Trabajos reales hechos en el estudio. Toca una foto para verla completa.") : t("Aquí publicamos trabajos reales hechos en el estudio.")}</p>
          {instagram ? <p className="booking-help">{t("Más diseños en Instagram:")} <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></p> : null}
        </div>
      </section>
      <div className="container gallery-shell">
        {photos.length ? <GalleryGrid photos={photos} salonName={settings.name} /> : (
          <div className="empty-state gallery-empty"><ServiceArt name="Gelish con diseño" eager /><h2>{t("Muy pronto verás aquí nuestros trabajos")}</h2><p>{instagram ? <>{t("Mientras tanto, mira nuestros diseños en")} <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">Instagram</a>.</> : t("Mientras tanto, reserva tu cita o escríbenos.")}</p></div>
        )}
        <div className="gallery-cta">
          <a className="button" href={localePath(lang, "/booking")}>{t("Reservar cita")}</a>
          {instagram ? <a className="button secondary" href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">{tr(lang, "Seguir @{handle} en Instagram", { handle: instagram })}</a> : null}
        </div>
      </div>
    </main>
  );
}
