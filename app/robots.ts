import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo";
import { isTestSite } from "@/lib/stage";

export const dynamic = "force-dynamic";

// Public pages may be indexed. The admin panel, the API and client pages that
// open with a private link (appointment management, client area) stay out of search results.
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api/", "/appointment/manage", "/customer"],
      },
    ],
    ...(base && !isTestSite() ? { sitemap: `${base}/sitemap.xml` } : {}),
  };
}
