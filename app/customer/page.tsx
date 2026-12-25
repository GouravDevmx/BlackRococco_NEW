import type { Metadata } from "next";
import CustomerPortal from "@/components/CustomerPortal";
import { getSalonSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Mi cuenta" };
export const dynamic = "force-dynamic";

export default async function CustomerAccountPage() {
  const settings = await getSalonSettings().catch(() => null);
  return (
    <main className="account-page">
      <div className="container account-shell">
        <CustomerPortal salonName={settings?.name || "Black Rococó"} salonWhatsapp={settings?.whatsapp || null} salonPhone={settings?.phone || null} />
      </div>
    </main>
  );
}
