import { cache } from "react";
import type { Metadata, Viewport } from "next";
import SiteChrome from "@/components/SiteChrome";
import { LangProvider } from "@/components/LangProvider";
import { tr } from "@/lib/i18n";
import { currentLang } from "@/lib/i18n/server";
import { homeContent } from "@/lib/home-content";
import { activeAnnouncement } from "@/lib/announcement";
import { customerAccountsReady } from "@/lib/customer-auth";
import { siteUrl } from "@/lib/seo";
import { isTestSite } from "@/lib/stage";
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
  const [settings, lang] = await Promise.all([loadSettings(), currentLang()]);
  const description = tr(lang, "{name}: manicura rusa en seco, gelish y pedicura spa en Zapopan, Guadalajara. Cutícula impecable, esmaltado que dura, precios claros y reserva en línea en 2 minutos.", { name: settings.name });
  const tagline = tr(lang, "Manicura rusa y uñas en Zapopan y Guadalajara");
  const base = siteUrl();
  return {
    ...(base ? { metadataBase: new URL(base) } : {}),
    applicationName: settings.name,
    title: { default: `${settings.name} · ${tagline}`, template: `%s · ${settings.name}` },
    description,
    robots: isTestSite() ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: { title: `${settings.name} · ${tagline}`, description, siteName: settings.name, locale: lang === "en" ? "en_US" : settings.locale.replace("-", "_"), alternateLocale: lang === "en" ? settings.locale.replace("-", "_") : "en_US", type: "website" },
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
  const [settings, lang] = await Promise.all([loadSettings(), currentLang()]);
  const announcement = activeAnnouncement(settings);
  // 1.20: the announcement in English when the salon wrote one (otherwise none on English pages).
  const englishAnnouncement = homeContent(settings.homeContent).english.announcementText;
  const shownAnnouncement = announcement && lang === "en" ? (englishAnnouncement ? { ...announcement, text: englishAnnouncement } : null) : announcement;
  return (
    <html lang={lang === "en" ? "en" : settings.locale.split("-")[0] || "es"} className={`${displayFace.variable} ${displayItalicFace.variable} ${bodyFace.variable}`}>
      <body>
        {isTestSite() ? <p className="test-strip">Sitio de prueba · las citas de aquí no son reales</p> : null}
        <LangProvider lang={lang}>
        <SiteChrome
          salonName={settings.name}
          whatsapp={settings.whatsapp}
          phone={settings.phone}
          address={settings.address}
          instagram={settings.instagram}
          accountsReady={customerAccountsReady()}
          announcement={shownAnnouncement}
        >
          {children}
        </SiteChrome>
        </LangProvider>
      </body>
    </html>
  );
}
