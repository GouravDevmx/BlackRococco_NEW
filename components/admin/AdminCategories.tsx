"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import type { AdminCategory, AdminService } from "./types";

const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Inline rename: the name turns into a field with Guardar / Cancelar. */
function NameEditor({ value, onSave, onCancel }: { value: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(value);
  return (
    <form className="inline-edit" onSubmit={(event) => { event.preventDefault(); onSave(name.trim()); }}>
      <input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={60} required autoFocus aria-label="Nombre" />
      <button className="button small">Guardar</button>
      <button type="button" className="button ghost small" onClick={onCancel}>Cancelar</button>
    </form>
  );
}

/**
 * The menu's structure, kept in Configuración: main categories (Manos, Pies) and,
 * if wanted, subcategories. Servicios only picks from this list.
 */
export default function AdminCategories() {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [renaming, setRenaming] = useState("");
  const [adding, setAdding] = useState<{ parentId: string | null } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [catalog, list] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
      ]);
      setCategories(catalog.categories); setServices(list.services);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar las categorías."));
    }
  }, []);
  useLoad(load);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(""); setNotice("");
    try {
      await action();
      if (done) setNotice(done);
      await load();
      return true;
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el cambio."));
      return false;
    }
  }

  function move(list: AdminCategory[], index: number, direction: -1 | 1) {
    if (!list[index + direction]) return;
    const ordered = list.map((item, position) => ({ id: item.id, sortOrder: (position + 1) * 10 }));
    [ordered[index].sortOrder, ordered[index + direction].sortOrder] = [ordered[index + direction].sortOrder, ordered[index].sortOrder];
    void run(() => Promise.all(ordered.map((item) => adminApi("/api/admin/categories", json("PATCH", item)))));
  }

  const tops = categories.filter((category) => !category.parentId);
  const subsOf = (id: string) => categories.filter((category) => category.parentId === id);
  const direct = (id: string) => services.filter((service) => service.categoryId === id).length;
  // A main category counts its own services and those of its subcategories.
  const count = (id: string) => direct(id) + subsOf(id).reduce((total, sub) => total + direct(sub.id), 0);

  const row = (category: AdminCategory, list: AdminCategory[], index: number) => {
    const isTop = !category.parentId;
    const used = direct(category.id) + (isTop ? subsOf(category.id).length : 0);
    return (
      <div className={`category-row ${category.active ? "" : "muted"}`}>
        {renaming === category.id ? (
          <NameEditor value={category.name} onCancel={() => setRenaming("")} onSave={(name) => void run(() => adminApi("/api/admin/categories", json("PATCH", { id: category.id, name }))).then((ok) => ok && setRenaming(""))} />
        ) : (
          <span className="category-name">
            {isTop ? <strong>{category.name}</strong> : <span>{category.name}</span>}
            <small>{count(category.id) === 1 ? "1 servicio" : `${count(category.id)} servicios`}{category.active ? "" : ", oculta"}</small>
          </span>
        )}
        <div className="row-actions">
          <button type="button" className="icon-button" disabled={!index} onClick={() => move(list, index, -1)} aria-label={`Subir ${category.name}`}>↑</button>
          <button type="button" className="icon-button" disabled={index === list.length - 1} onClick={() => move(list, index, 1)} aria-label={`Bajar ${category.name}`}>↓</button>
          <button type="button" className="button ghost small" onClick={() => setRenaming(category.id)}>Renombrar</button>
          <button type="button" className="button ghost small" onClick={() => void run(() => adminApi("/api/admin/categories", json("PATCH", { id: category.id, active: !category.active })))}>{category.active ? "Ocultar" : "Mostrar"}</button>
          {!used ? <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/categories", json("DELETE", { id: category.id })), "Categoría eliminada.")}>Eliminar</button> : null}
        </div>
      </div>
    );
  };

  return (
    <section className="panel form-stack" aria-labelledby="categories-title">
      <div className="panel-title">
        <div>
          <h3 id="categories-title">Categorías</h3>
          <p className="muted">Tus categorías, por ejemplo Manos y Pies. Las subcategorías son opcionales. En Servicios solo eliges de esta lista. Servicios de categorías distintas se hacen al mismo tiempo, con dos especialistas.</p>
        </div>
        <button type="button" className="button secondary" onClick={() => setAdding({ parentId: null })}>+ Nueva categoría</button>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {adding ? (
        <form className="inline-edit" onSubmit={(event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get("name") || "").trim();
          void run(() => adminApi("/api/admin/categories", json("POST", { name, parentId: adding.parentId })), adding.parentId ? "Subcategoría creada." : "Categoría creada.").then((ok) => ok && setAdding(null));
        }}>
          <label>{adding.parentId ? `Nueva subcategoría en ${categories.find((item) => item.id === adding.parentId)?.name}` : "Nueva categoría"}
            <input name="name" minLength={2} maxLength={60} required autoFocus placeholder={adding.parentId ? "Por ejemplo, Gelish" : "Por ejemplo, Manos"} />
          </label>
          <button className="button">Crear</button>
          <button type="button" className="button ghost" onClick={() => setAdding(null)}>Cancelar</button>
        </form>
      ) : null}
      {!tops.length && !adding ? <p className="muted">Aún no hay categorías. Empieza con «Manos» y «Pies».</p> : null}
      <ul className="category-list">
        {tops.map((top, index) => (
          <li key={top.id}>
            {row(top, tops, index)}
            {subsOf(top.id).length ? (
              <ul className="category-subs">
                {subsOf(top.id).map((sub, subIndex, subs) => <li key={sub.id}>{row(sub, subs, subIndex)}</li>)}
              </ul>
            ) : null}
            <button type="button" className="text-button small" onClick={() => setAdding({ parentId: top.id })}>+ Subcategoría en {top.name}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
