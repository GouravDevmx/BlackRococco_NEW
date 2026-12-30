"use client";

import { useCallback, useMemo, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";

type Row = { entityId: string; kind: "category" | "subcategory" | "service" | "bundle" | "extra"; group: string; spanishName: string; spanishDescription: string | null; name: string; description: string };
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * 1.20 (GS, 28 Dec 18:21): Servicios › Menú en inglés. The English name and description of every
 * item, next to the Spanish. An item left empty shows its Spanish name on the English pages.
 */
export default function AdminMenuEnglish() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      setRows((await adminApi<{ items: Row[] }>("/api/admin/menu-english")).items);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el menú en inglés."));
    }
  }, []);
  useLoad(load);

  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const row of rows ?? []) map.set(row.group, [...(map.get(row.group) ?? []), row]);
    return [...map.entries()];
  }, [rows]);
  const missing = (rows ?? []).filter((row) => !row.name.trim()).length;

  function edit(entityId: string, patch: Partial<Row>) {
    setRows((current) => current?.map((row) => (row.entityId === entityId ? { ...row, ...patch } : row)) ?? null);
    setChanged((current) => new Set(current).add(entityId));
    setNotice("");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!rows) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const items = rows.filter((row) => changed.has(row.entityId)).map(({ entityId, kind, name, description }) => ({ entityId, kind, name, description: description || null }));
      const data = await adminApi<{ items: Row[]; saved: number }>("/api/admin/menu-english", json("PUT", { items }));
      setRows(data.items);
      setChanged(new Set());
      setNotice(data.saved ? "Menú en inglés guardado." : "No había cambios por guardar.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el menú en inglés."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="panel hp-group me-panel">
      <summary><h3>Menú en inglés</h3><span>{rows ? (missing ? `${missing} sin traducir` : "Todo traducido") : "Nombres y descripciones para la página en inglés"}</span></summary>
      <p className="muted">Lo que ven las clientas en la página en inglés (/en). Si dejas un nombre vacío, se muestra el nombre en español. Los precios y tiempos son los mismos.</p>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!rows ? <p className="muted">Cargando…</p> : (
        <form className="me-form" onSubmit={save}>
          {groups.map(([group, items]) => (
            <fieldset key={group} className="me-group">
              <legend>{group}</legend>
              {items.map((row) => (
                <div className="me-row" key={row.entityId}>
                  <div className="me-spanish"><span><strong>{row.spanishName}</strong>{!row.name.trim() ? <em className="me-missing">Sin traducir</em> : null}</span>{row.spanishDescription ? <small>{row.spanishDescription}</small> : null}</div>
                  <div className="me-english" lang="en">
                    <label><span>English name</span><input value={row.name} maxLength={120} onChange={(event) => edit(row.entityId, { name: event.target.value })} /></label>
                    {row.kind !== "category" && row.kind !== "subcategory" ? (
                      <label><span>English description</span><textarea rows={4} maxLength={1200} value={row.description} onChange={(event) => edit(row.entityId, { description: event.target.value })} /></label>
                    ) : null}
                  </div>
                </div>
              ))}
            </fieldset>
          ))}
          <div className="hp-save"><button className="button" disabled={busy || !changed.size}>{busy ? "Guardando…" : changed.size ? `Guardar ${changed.size} ${changed.size === 1 ? "cambio" : "cambios"}` : "Guardar menú en inglés"}</button></div>
        </form>
      )}
    </details>
  );
}
