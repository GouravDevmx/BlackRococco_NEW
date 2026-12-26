"use client";

import { useState } from "react";
import PhotoLightbox from "@/components/PhotoLightbox";
import type { CatalogPhoto } from "@/lib/public-catalog";

/** The studio's work as a tile grid; a tap opens the photos full screen. */
export default function GalleryGrid({ photos, salonName }: { photos: CatalogPhoto[]; salonName: string }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className="gallery-grid">
        {photos.map((photo, index) => (
          <li key={photo.url}>
            <button type="button" onClick={() => setOpen(index)} aria-label={`Ver trabajo ${index + 1} de ${photos.length}`}>
              <img src={photo.url} alt="" width={photo.width} height={photo.height} loading={index < 6 ? "eager" : "lazy"} />
            </button>
          </li>
        ))}
      </ul>
      {open !== null ? <PhotoLightbox photos={photos} start={open} label={`Trabajos de ${salonName}`} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
