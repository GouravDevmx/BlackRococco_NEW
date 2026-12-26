import type { MetadataRoute } from "next";
import { publicCatalog, publicGallery } from "@/lib/public-catalog";
import { serviceSlugs, siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** Public pages for search engines: home, menu, each service, booking, and the gallery once it has photos. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl() ?? "";
  const now = new Date();
  const pages: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/servicios`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/booking`, lastModified: now, changeFrequency: "daily", priority: 0.8 },
  ];
  try {
    // An empty gallery is a thin page for search engines; it joins the sitemap with its first photo.
    if ((await publicGallery()).length) pages.push({ url: `${base}/galeria`, lastModified: now, changeFrequency: "weekly", priority: 0.7 });
  } catch (error) {
    console.error("SITEMAP_GALLERY_FAILED", error instanceof Error ? error.message : error);
  }
  try {
    const { categories } = await publicCatalog();
    for (const slug of serviceSlugs(categories).values()) {
      pages.push({ url: `${base}/servicios/${slug}`, lastModified: now, changeFrequency: "monthly", priority: 0.7 });
    }
  } catch (error) {
    console.error("SITEMAP_CATALOG_FAILED", error instanceof Error ? error.message : error);
  }
  return pages;
}
