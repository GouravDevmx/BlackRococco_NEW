"use client";

import { formatMoney } from "@/lib/format-money";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi } from "./api";
import { userMessage } from "@/lib/user-message";

type WalletCoupon = { id: string; name: string; source: string; status: "AVAILABLE" | "USED" | "EXPIRED"; expiresAt: string | null };
type CouponOption = { id: string; name: string; kind: "PERCENT" | "FIXED"; value: number; active: boolean; trigger: string | null; code: string | null };

const STATUS = { AVAILABLE: "Disponible", USED: "Usado", EXPIRED: "Vencido" } as const;

/** Coupons in one client's wallet, plus giving her a new one. */
export default function AdminCustomerCoupons({ customerId, locale, currency }: { customerId: string; locale: string; currency: string }) {
  const [wallet, setWallet] = useState<WalletCoupon[]>([]);
  const [options, setOptions] = useState<CouponOption[]>([]);
  const [couponId, setCouponId] = useState("");
  // One key per gift: repeated clicks or network retries cannot create a second coupon.
  const requestKey = useRef<string>(crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [walletData, couponData] = await Promise.all([
        adminApi<{ coupons: WalletCoupon[] }>(`/api/admin/customer-coupons?customerId=${encodeURIComponent(customerId)}`),
        adminApi<{ coupons: CouponOption[] }>("/api/admin/coupons").catch(() => ({ coupons: [] as CouponOption[] })),
      ]);
      setWallet(walletData.coupons);
      // Staff gifts use manual coupons; automatic welcome/birthday ones are issued by the system.
      setOptions(couponData.coupons.filter((coupon) => coupon.active && !coupon.trigger));
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los cupones."));
    }
  }, [customerId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function give() {
    if (!couponId) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await adminApi("/api/admin/customer-coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, couponId, requestKey: requestKey.current }),
      });
      setMessage("Cupón entregado. La clienta recibirá un aviso por WhatsApp.");
      setCouponId("");
      requestKey.current = crypto.randomUUID();
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo entregar el cupón."));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!window.confirm("¿Retirar este cupón de la cuenta de la clienta?")) return;
    setBusy(true); setError("");
    try {
      await adminApi("/api/admin/customer-coupons", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo retirar el cupón."));
    } finally {
      setBusy(false);
    }
  }

  const label = (option: CouponOption) =>
    option.kind === "PERCENT"
      ? `${option.value}%`
      : formatMoney(option.value, locale, currency);

  return (
    <section className="subpanel">
      <h4>Cupones</h4>
      {wallet.length ? (
        <div className="history">
          {wallet.map((coupon) => (
            <div className="history-item coupon-history" key={coupon.id}>
              <span>{coupon.name} · {STATUS[coupon.status]}</span>
              {coupon.status === "AVAILABLE" ? <button type="button" className="button danger-ghost small" disabled={busy} onClick={() => void revoke(coupon.id)}>Retirar</button> : null}
            </div>
          ))}
        </div>
      ) : <p className="fine-print">Sin cupones todavía.</p>}
      {options.length ? (
        <div className="promo-row" style={{ marginTop: 12 }}>
          <label>Regalar un cupón
            <select value={couponId} onChange={(event) => setCouponId(event.target.value)}>
              <option value="">Elige un cupón</option>
              {options.map((option) => <option key={option.id} value={option.id}>{option.name} · {label(option)}</option>)}
            </select>
          </label>
          <button type="button" className="button small" disabled={busy || !couponId} onClick={() => void give()}>Regalar</button>
        </div>
      ) : <p className="fine-print">Crea cupones en la pestaña Cupones para poder regalarlos.</p>}
      {message ? <div className="alert success">{message}</div> : null}
      {error ? <div className="alert error">{error}</div> : null}
    </section>
  );
}
