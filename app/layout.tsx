import { cache } from "react";
import type { Metadata, Viewport } from "next";
import SiteChrome from "@/components/SiteChrome";
import { customerAccountsReady } from "@/lib/customer-auth";
import { siteUrl } from "@/lib/seo";
import { fallbackSettings, getSalonSettings } from "@/lib/settings";
// Fonts are bundled with the app: no request to Google, faster first paint.
import "@fontsource-variable/bodoni-moda/opsz.css";
import "@fontsource-variable/bodoni-moda/opsz-italic.css";
import "@fontsource-variable/inter/index.css";
import "./globals.css";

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
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FBF8F4" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const settings = await loadSettings();
  const language = settings.locale.split("-")[0] || "es";
  return (
    <html lang={language}>
      <body>
        <SiteChrome
          salonName={settings.name}
          whatsapp={settings.whatsapp}
          phone={settings.phone}
          address={settings.address}
          instagram={settings.instagram}
          accountsReady={customerAccountsReady()}
        >
          {children}
        </SiteChrome>
      </body>
    </html>
  );
}
