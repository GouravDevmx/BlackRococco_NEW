"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLoadOnce } from "@/lib/use-load";
import { adminApi, money } from "./api";
import type { AdminService } from "./types";
import { userMessage } from "@/lib/user-message";

type InventoryUsage = {
  serviceId: string;
  inventoryItemId: string;
  quantityMilliunits: number;
  service: { id: string; name: string };
};
type InventoryMovement = {
  id: string;
  type: string;
  quantityDeltaMilliunits: number;
  balanceAfterMilliunits: number;
  reason: string | null;
  createdAt: string;
  staffUser: { name: string } | null;
};
type InventoryItem = {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  quantityMilliunits: number;
  reorderLevelMilliunits: number;
  costCents: number;
  active: boolean;
  serviceUsages: InventoryUsage[];
  movements: InventoryMovement[];
};
type Draft = {
  name: string;
  sku: string;
  unit: string;
  quantity: string;
  reorderLevel: string;
  cost: string;
  active: boolean;
};

const emptyDraft: Draft = {
  name: "",
  sku: "",
  unit: "ml",
  quantity: "0",
  reorderLevel: "0",
  cost: "0",
  active: true,
};

function toMilliunits(value: string) {
  return Math.round(Number(value || 0) * 1000);
}
function fromMilliunits(value: number) {
  return String(Math.round(value) / 1000);
}
function draftFrom(item: InventoryItem): Draft {
  return {
    name: item.name,
    sku: item.sku || "",
    unit: item.unit,
    quantity: fromMilliunits(item.quantityMilliunits),
    reorderLevel: fromMilliunits(item.reorderLevelMilliunits),
    cost: String(item.costCents / 100),
    active: item.active,
  };
}

export default function AdminInventory({ locale, currency }: { locale: string; currency: string }) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [movementItemId, setMovementItemId] = useState("");
  const [movementQuantity, setMovementQuantity] = useState("");
  const [movementDirection, setMovementDirection] = useState<"IN" | "OUT">("IN");
  const [movementType, setMovementType] = useState<"PURCHASE" | "ADJUSTMENT" | "WASTE" | "RETURN">("PURCHASE");
  const [movementReason, setMovementReason] = useState("");
  const [recipeServiceId, setRecipeServiceId] = useState("");
  const [recipe, setRecipe] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [inventory, catalog] = await Promise.all([
        adminApi<{ items: InventoryItem[] }>("/api/admin/inventory"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
      ]);
      setItems(inventory.items);
      setServices(catalog.services);
      if (!movementItemId && inventory.items[0]) setMovementItemId(inventory.items[0].id);
      if (!recipeServiceId && catalog.services[0]) setRecipeServiceId(catalog.services[0].id);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el inventario."));
    }
  }, [movementItemId, recipeServiceId]);

  // Initial load only; saves refresh explicitly.
  useLoadOnce(load);

  const selectedRecipeService = useMemo(
    () => services.find((service) => service.id === recipeServiceId),
    [recipeServiceId, services],
  );

  // Reload the editable recipe whenever the service or the stock list changes.
  useEffect(() => {
    if (!recipeServiceId) return;
    const next: Record<string, string> = {};
    for (const item of items) {
      const usage = item.serviceUsages.find((entry) => entry.serviceId === recipeServiceId);
      if (usage) next[item.id] = fromMilliunits(usage.quantityMilliunits);
    }
    let active = true;
    queueMicrotask(() => {
      if (active) setRecipe(next);
    });
    return () => {
      active = false;
    };
  }, [items, recipeServiceId]);

  function resetDraft() {
    setDraft(emptyDraft);
    setEditingId(null);
  }

  async function saveItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = {
        name: draft.name,
        sku: draft.sku,
        unit: draft.unit,
        quantityMilliunits: toMilliunits(draft.quantity),
        reorderLevelMilliunits: toMilliunits(draft.reorderLevel),
        costCents: Math.round(Number(draft.cost) * 100),
        active: draft.active,
      };
      await adminApi("/api/admin/inventory", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...payload } : payload),
      });
      setNotice(editingId ? "Insumo actualizado." : "Insumo creado.");
      resetDraft();
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el insumo."));
    } finally {
      setBusy(false);
    }
  }

  async function addMovement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await adminApi("/api/admin/inventory/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inventoryItemId: movementItemId,
          type: movementType,
          quantityMilliunits: toMilliunits(movementQuantity),
          direction: movementDirection,
          reason: movementReason,
        }),
      });
      setMovementQuantity("");
      setMovementReason("");
      setNotice("Movimiento registrado.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo registrar el movimiento."));
    } finally {
      setBusy(false);
    }
  }

  async function saveRecipe(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const usages = Object.entries(recipe)
        .filter(([, quantity]) => Number(quantity) > 0)
        .map(([inventoryItemId, quantity]) => ({
          inventoryItemId,
          quantityMilliunits: toMilliunits(String(quantity)),
        }));
      await adminApi("/api/admin/inventory/usages", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId: recipeServiceId, usages }),
      });
      setNotice(`Receta de ${selectedRecipeService?.name || "servicio"} actualizada.`);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar la receta."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Inventario</h2><p>Existencias, puntos de reorden y consumo automático al completar servicios.</p></div></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}

      <div className="inventory-summary">
        <article><span>Insumos activos</span><strong>{items.filter((item) => item.active).length}</strong></article>
        <article><span>Por reponer</span><strong>{items.filter((item) => item.active && item.quantityMilliunits <= item.reorderLevelMilliunits).length}</strong></article>
        <article><span>Valor estimado</span><strong>{money(items.reduce((sum, item) => sum + Math.round(item.quantityMilliunits / 1000 * item.costCents), 0), locale, currency)}</strong></article>
      </div>

      <form className="panel form-stack" onSubmit={saveItem}>
        <div className="panel-title"><div><h3>{editingId ? "Editar insumo" : "Nuevo insumo"}</h3><p>Las cantidades permiten hasta tres decimales.</p></div>{editingId ? <button type="button" className="button ghost" onClick={resetDraft}>Cancelar</button> : null}</div>
        <div className="field-grid three-columns">
          <label>Nombre<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>SKU<input value={draft.sku} onChange={(event) => setDraft({ ...draft, sku: event.target.value })} /></label>
          <label>Unidad<input required value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} placeholder="ml, g, pieza" /></label>
          <label>Existencia<input type="number" step="0.001" required value={draft.quantity} onChange={(event) => setDraft({ ...draft, quantity: event.target.value })} /></label>
          <label>Punto de reorden<input type="number" min={0} step="0.001" required value={draft.reorderLevel} onChange={(event) => setDraft({ ...draft, reorderLevel: event.target.value })} /></label>
          <label>Costo por unidad<input type="number" min={0} step="0.01" required value={draft.cost} onChange={(event) => setDraft({ ...draft, cost: event.target.value })} /></label>
        </div>
        <label className="checkbox-line"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Insumo activo</label>
        <button className="button" disabled={busy}>{busy ? "Guardando…" : editingId ? "Guardar cambios" : "Crear insumo"}</button>
      </form>

      <div className="inventory-grid">
        {items.map((item) => {
          const low = item.active && item.quantityMilliunits <= item.reorderLevelMilliunits;
          return (
            <article className={`panel inventory-card ${low ? "low-stock" : ""} ${item.active ? "" : "inactive"}`} key={item.id}>
              <div className="panel-title"><div><span className="eyebrow">{item.sku || "Sin SKU"}</span><h3>{item.name}</h3></div><span className={`status ${low ? "status-no_show" : item.active ? "status-confirmed" : "status-cancelled"}`}>{low ? "Reponer" : item.active ? "Disponible" : "Archivado"}</span></div>
              <div className="stock-number"><strong>{fromMilliunits(item.quantityMilliunits)}</strong><span>{item.unit}</span></div>
              <p className="muted">Reorden: {fromMilliunits(item.reorderLevelMilliunits)} {item.unit} · Costo: {money(item.costCents, locale, currency)}/{item.unit}</p>
              <p className="muted">Usado en: {item.serviceUsages.map((usage) => usage.service.name).join(", ") || "ningún servicio"}</p>
              <div className="action-row"><button type="button" className="button secondary" onClick={() => { setEditingId(item.id); setDraft(draftFrom(item)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button><button type="button" className="button ghost" onClick={() => setMovementItemId(item.id)}>Mover stock</button></div>
              <details><summary>Últimos movimientos</summary>{item.movements.length ? <div className="history">{item.movements.map((movement) => <div className="history-item" key={movement.id}><span>{movement.type} · {movement.quantityDeltaMilliunits > 0 ? "+" : ""}{fromMilliunits(movement.quantityDeltaMilliunits)} {item.unit}</span><small>{new Date(movement.createdAt).toLocaleString(locale)} · {movement.staffUser?.name || "Sistema"}</small><p>{movement.reason || "Sin motivo"}</p></div>)}</div> : <p className="muted">Sin movimientos.</p>}</details>
            </article>
          );
        })}
      </div>

      <div className="report-columns">
        <form className="panel form-stack" onSubmit={addMovement}>
          <h3>Entrada o salida</h3>
          <label>Insumo<select value={movementItemId} onChange={(event) => setMovementItemId(event.target.value)} required>{items.filter((item) => item.active).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <div className="field-grid two-columns">
            <label>Dirección<select value={movementDirection} onChange={(event) => setMovementDirection(event.target.value as "IN" | "OUT")}><option value="IN">Entrada</option><option value="OUT">Salida</option></select></label>
            <label>Tipo<select value={movementType} onChange={(event) => setMovementType(event.target.value as typeof movementType)}><option value="PURCHASE">Compra</option><option value="ADJUSTMENT">Ajuste</option><option value="WASTE">Merma</option><option value="RETURN">Devolución</option></select></label>
          </div>
          <label>Cantidad<input type="number" min="0.001" step="0.001" required value={movementQuantity} onChange={(event) => setMovementQuantity(event.target.value)} /></label>
          <label>Motivo<input required minLength={3} maxLength={300} value={movementReason} onChange={(event) => setMovementReason(event.target.value)} /></label>
          <button className="button" disabled={busy || !movementItemId}>Registrar movimiento</button>
        </form>

        <form className="panel form-stack" onSubmit={saveRecipe}>
          <h3>Consumo por servicio</h3>
          <label>Servicio<select value={recipeServiceId} onChange={(event) => setRecipeServiceId(event.target.value)} required>{services.map((service) => <option value={service.id} key={service.id}>{service.name}</option>)}</select></label>
          <div className="recipe-grid">
            {items.filter((item) => item.active).map((item) => <label key={item.id}><span>{item.name} ({item.unit})</span><input type="number" min={0} step="0.001" value={recipe[item.id] || ""} onChange={(event) => setRecipe({ ...recipe, [item.id]: event.target.value })} placeholder="0" /></label>)}
          </div>
          <button className="button" disabled={busy || !recipeServiceId}>Guardar receta</button>
        </form>
      </div>
    </div>
  );
}
