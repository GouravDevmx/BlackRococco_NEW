import type { MetadataRoute } from "next";

// Public pages may be indexed. The admin panel, the API and client pages that
// open with a private link (appointment management, client area) stay out of search results.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api/", "/appointment/manage", "/customer"],
      },
    ],
  };
}
