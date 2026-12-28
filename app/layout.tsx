import { cache } from "react";
import type { Metadata, Viewport } from "next";
import SiteChrome from "@/components/SiteChrome";
import { activeAnnouncement } from "@/lib/announcement";
import { customerAccountsReady } from "@/lib/customer-auth";
import { siteUrl } from "@/lib/seo";
import { fallbackSettings, getSalonSettings } from "@/lib/settings";
import localFont from "next/font/local";
import "./globals.css";

// Fonts are bundled with the app (no request to Google) and preloaded, so the
// first screen paints in its real typeface sooner, with a size-matched fallback.
const displayFace = localFont({
  src: "../node_modules/@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-opsz-normal.woff2",
  weight: "400 900",
  variable: "--font-display-face",
  display: "swap",
  // Every name must be valid CSS unquoted: "Bodoni 72" (a number) would void the whole list.
  fallback: ["Didot", "Georgia", "serif"],
});
// The italic is only for a few accent words: it loads when used, not ahead of the first screen.
const displayItalicFace = localFont({
  src: "../node_modules/@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-opsz-italic.woff2",
  weight: "400 900",
  style: "italic",
  variable: "--font-display-italic-face",
  display: "swap",
  preload: false,
  // Every name must be valid CSS unquoted: "Bodoni 72" (a number) would void the whole list.
  fallback: ["Didot", "Georgia", "serif"],
});
const bodyFace = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-body-face",
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});

export const dynamic = "force-dynamic";

// A database hiccup must not take down every page: fall back to the
// environment-configured salon settings for the shell.
const loadSettings = cache(() =>
  getSalonSettings().catch((error: unknown) => {
    console.error("LAYOUT_SETTINGS_FAILED", error instanceof Error ? error.message : error);
    return fallbackSettings();
  }),
);

export async function generateMetadata(): Promise<Metadata> {
  const settings = await loadSettings();
  const description = `${settings.name}: manicura rusa en seco, gelish y pedicura spa en Guadalajara. Cutícula impecable, esmaltado que dura, precios claros y reserva en línea en 2 minutos.`;
  const base = siteUrl();
  return {
    ...(base ? { metadataBase: new URL(base) } : {}),
    applicationName: settings.name,
    title: { default: `${settings.name} · Manicura rusa y uñas en Guadalajara`, template: `%s · ${settings.name}` },
    description,
    robots: { index: true, follow: true },
    openGraph: { title: `${settings.name} · Manicura rusa y uñas en Guadalajara`, description, siteName: settings.name, locale: settings.locale.replace("-", "_"), type: "website" },
    twitter: { card: "summary_large_image", title: settings.name, description },
    formatDetection: { telephone: false },
    // 1.19: Google Search Console's ownership check (the code Google gives, set in Railway).
    ...(googleVerification() ? { verification: { google: googleVerification()! } } : {}),
  };
}

/** GOOGLE_SITE_VERIFICATION: the content value of Google's meta tag (letters, digits, - and _). */
function googleVerification() {
  const value = process.env.GOOGLE_SITE_VERIFICATION?.trim() || "";
  const match = /content="([^"]+)"/.exec(value);
  const code = match ? match[1] : value;
  return /^[A-Za-z0-9_-]{10,100}$/.test(code) ? code : null;
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FBF8F4" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const settings = await loadSettings();
  const language = settings.locale.split("-")[0] || "es";
  return (
    <html lang={language} className={`${displayFace.variable} ${displayItalicFace.variable} ${bodyFace.variable}`}>
      <body>
        <SiteChrome
          salonName={settings.name}
          whatsapp={settings.whatsapp}
          phone={settings.phone}
          address={settings.address}
          instagram={settings.instagram}
          accountsReady={customerAccountsReady()}
          announcement={activeAnnouncement(settings)}
        >
          {children}
        </SiteChrome>
      </body>
    </html>
  );
}
