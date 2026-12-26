import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";
import { getSalonSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const alt = "Black Rococó, manicura rusa en Guadalajara";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The preview shown when the site is shared on WhatsApp, Facebook or Instagram. */
export default async function OpenGraphImage() {
  const settings = await getSalonSettings().catch(() => null);
  const name = settings?.name || brand.name;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 84px", background: "#FBF8F4", color: "#16130F" }}>
        <div style={{ display: "flex", fontSize: 28, letterSpacing: 8, color: "#8A6A3B" }}>NAIL ATELIER · GUADALAJARA</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 112, lineHeight: 1.05 }}>{name}</div>
          <div style={{ display: "flex", marginTop: 24, fontSize: 40, color: "#4A443C" }}>Manicura rusa, gelish y pedicura spa</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 30 }}>
          <div style={{ display: "flex", color: "#4A443C" }}>Precios claros · Reserva en línea en 2 minutos</div>
          <div style={{ display: "flex", padding: "18px 34px", borderRadius: 999, background: "#16130F", color: "#FBF8F4" }}>Reservar cita</div>
        </div>
      </div>
    ),
    size,
  );
}
