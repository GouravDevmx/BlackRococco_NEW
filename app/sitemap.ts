import type { MetadataRoute } from "next";
import { publicCatalog, publicGallery } from "@/lib/public-catalog";
import { guides } from "@/lib/guides";
import { serviceSlugs, siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

/**
 * Public pages for search engines: home, menu, each service, booking, and the gallery once it has photos.
 * No "last modified" date: the pages are built live, and a date that always says "now" is ignored by Google.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl() ?? "";
  const pages: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/servicios`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/booking`, changeFrequency: "daily", priority: 0.8 },
    // 1.19: the guides, with their real last change.
    { url: `${base}/guias`, changeFrequency: "monthly", priority: 0.6 },
    ...guides.map((guide) => ({ url: `${base}/guias/${guide.slug}`, lastModified: guide.updated, changeFrequency: "monthly" as const, priority: 0.6 })),
  ];
  try {
    // An empty gallery is a thin page for search engines; it joins the sitemap with its first photo.
    if ((await publicGallery()).length) pages.push({ url: `${base}/galeria`, changeFrequency: "weekly", priority: 0.7 });
  } catch (error) {
    console.error("SITEMAP_GALLERY_FAILED", error instanceof Error ? error.message : error);
  }
  try {
    const { categories } = await publicCatalog();
    for (const slug of serviceSlugs(categories).values()) {
      pages.push({ url: `${base}/servicios/${slug}`, changeFrequency: "monthly", priority: 0.7 });
    }
  } catch (error) {
    console.error("SITEMAP_CATALOG_FAILED", error instanceof Error ? error.message : error);
  }
  return pages;
}
