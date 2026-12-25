"use client";

import { useCallback, useEffect, useState } from "react";
import CustomerAuth from "./customer/CustomerAuth";
import CustomerProfile, { type PortalData } from "./customer/CustomerProfile";
import { userMessage } from "@/lib/user-message";

export default function CustomerPortal({ salonName, salonWhatsapp = null, salonPhone = null }: { salonName: string; salonWhatsapp?: string | null; salonPhone?: string | null }) {
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [welcome, setWelcome] = useState<{ newAccount: boolean; welcomeCoupon: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/customer/me", { cache: "no-store" });
      if (response.status === 401) {
        setData(null);
        return;
      }
      const payload = (await response.json().catch(() => ({}))) as PortalData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "No pudimos cargar tu cuenta.");
      setData(payload);
      setError("");
    } catch (reason) {
      setError(userMessage(reason, "No pudimos cargar tu cuenta."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Fetching on mount is the intent here; state updates happen after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function logout() {
    await fetch("/api/customer/auth/logout", { method: "POST" }).catch(() => undefined);
    setData(null);
    setWelcome(null);
  }

  if (loading) return <div className="loading-card"><span className="spinner" /> Cargando tu cuenta…</div>;
  if (error && !data) {
    return (
      <div className="empty-state">
        <h2>No pudimos cargar tu cuenta</h2>
        <p>{error}</p>
        <button className="button" type="button" onClick={() => { setLoading(true); void load(); }}>Reintentar</button>
      </div>
    );
  }
  if (!data) {
    return (
      <CustomerAuth
        onSignedIn={(result) => {
          setWelcome(result);
          setLoading(true);
          void load();
        }}
      />
    );
  }
  return <CustomerProfile data={data} salonName={salonName} salonWhatsapp={salonWhatsapp} salonPhone={salonPhone} welcome={welcome} onReload={load} onLogout={() => void logout()} />;
}
