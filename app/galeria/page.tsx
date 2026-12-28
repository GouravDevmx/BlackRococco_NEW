import type { Metadata } from "next";
import GalleryGrid from "@/components/GalleryGrid";
import { publicGallery } from "@/lib/public-catalog";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
const baseMetadata: Metadata = {
  title: "Galería de uñas: trabajos reales en Guadalajara",
  description: "Fotos de manicura rusa, gelish, uñas acrílicas y pedicura hechas en nuestro estudio de Guadalajara. Mira el trabajo real y reserva en línea.",
  alternates: { canonical: "/galeria" },
};

// While the gallery has no photos, search engines skip it (links still count); it is indexed with its first photo.
export async function generateMetadata(): Promise<Metadata> {
  const photos = await publicGallery().catch(() => null);
  return photos && photos.length === 0 ? { ...baseMetadata, robots: { index: false, follow: true } } : baseMetadata;
}

export default async function GalleryPage() {
  const [photos, settings] = await Promise.all([publicGallery(), getSalonSettings()]);
  const instagram = settings.instagram;
  return (
    <main>
      <section className="page-hero compact-hero booking-hero">
        <div className="container">
          <h1>Galería</h1>
          <p>{photos.length ? "Trabajos reales hechos en el estudio. Toca una foto para verla completa." : "Aquí publicamos trabajos reales hechos en el estudio."}</p>
          {instagram ? <p className="booking-help">Más diseños en Instagram: <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">@{instagram}</a></p> : null}
        </div>
      </section>
      <div className="container gallery-shell">
        {photos.length ? <GalleryGrid photos={photos} salonName={settings.name} /> : (
          <div className="empty-state gallery-empty"><h2>Muy pronto verás aquí nuestros trabajos</h2><p>{instagram ? <>Mientras tanto, mira nuestros diseños en <a href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">Instagram</a>.</> : "Mientras tanto, reserva tu cita o escríbenos."}</p></div>
        )}
        <div className="gallery-cta">
          <a className="button" href="/booking">Reservar cita</a>
          {instagram ? <a className="button secondary" href={`https://instagram.com/${instagram}`} target="_blank" rel="noreferrer">Seguir @{instagram} en Instagram</a> : null}
        </div>
      </div>
    </main>
  );
}
