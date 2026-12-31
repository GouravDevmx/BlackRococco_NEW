import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Browsers only honour this over HTTPS, so it is harmless in local development.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // 1.19: scripts, styles, fonts and requests only from this site (Next.js needs its inline
  // bootstrap scripts and inline styles); images also from https (Supabase photo storage);
  // only Google's map in a frame, no plugins, <base> hijacking or off-site form posts. Payments open the provider's
  // page in a new tab or a redirect, so they need nothing here.
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "frame-src https://www.google.com https://maps.google.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Crawlers that get each page's title and description in the <head> before anything else.
  // Next's own list (Google, Bing, WhatsApp, Facebook…) plus SEO auditors and AI search crawlers
  // that don't run scripts: with the default, service pages sent their description at the end of
  // the page to those tools, which then reported "no meta description" (round 7). Browsers keep
  // the faster streamed page (sending it to everyone cost about 0.7 s of LCP on the home page).
  htmlLimitedBots: new RegExp([
    "[\\w-]+-Google", "Google-[\\w-]+", "Googlebot", "Chrome-Lighthouse", "Slurp", "DuckDuckBot", "baiduspider", "yandex", "sogou", "bitlybot", "tumblr", "vkShare",
    "quora link preview", "redditbot", "ia_archiver", "Bingbot", "BingPreview", "applebot", "facebookexternalhit", "facebookcatalog", "Twitterbot", "LinkedInBot",
    "Slackbot", "Discordbot", "WhatsApp", "TelegramBot", "SkypeUriPreview", "Yeti", "googleweblight",
    "AhrefsBot", "AhrefsSiteAudit", "SemrushBot", "SiteAuditBot", "Screaming Frog", "rogerbot", "DotBot", "MJ12bot", "PetalBot", "SeznamBot",
    "GPTBot", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "ClaudeBot", "Claude-User", "Amazonbot",
  ].join("|"), "i"),
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/scene/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }] },
    ];
  },
};

export default nextConfig;
