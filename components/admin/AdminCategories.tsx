"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import type { AdminCategory, AdminService, AdminSubcategory } from "./types";

const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const servicesWord = (count: number) => (count === 1 ? "1 servicio" : `${count} servicios`);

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

type Kind = "category" | "subcategory";
type Item = AdminCategory | AdminSubcategory;

const copy = {
  category: {
    title: "Categorías",
    help: "Las grandes secciones de tu menú, por ejemplo Manos y Pies. La zona de cada una decide la cita: Manos y Pies se hacen al mismo tiempo, con dos especialistas; servicios de la misma zona van uno después de otro (el retiro primero), aunque estén en categorías distintas.",
    add: "+ Nueva categoría",
    placeholder: "Por ejemplo, Manos",
    empty: "Aún no hay categorías. Empieza con «Manos» y «Pies».",
    created: "Categoría creada.",
    deleted: "Categoría eliminada.",
    endpoint: "/api/admin/categories",
  },
  subcategory: {
    title: "Subcategorías",
    help: "Opcionales. Agrupan servicios dentro de cualquier categoría, por ejemplo Gelish o Manicura rusa. Una misma subcategoría sirve en Manos y en Pies.",
    add: "+ Nueva subcategoría",
    placeholder: "Por ejemplo, Gelish",
    empty: "Aún no hay subcategorías. Puedes trabajar sin ellas.",
    created: "Subcategoría creada.",
    deleted: "Subcategoría eliminada.",
    endpoint: "/api/admin/subcategories",
  },
} as const;

/**
 * The menu's building blocks, kept in Configuración: a list of categories and a separate
 * list of subcategories. In Servicios each service picks one category and, if wanted, one subcategory.
 */
export default function AdminCategories() {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [subcategories, setSubcategories] = useState<AdminSubcategory[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [renaming, setRenaming] = useState("");
  const [adding, setAdding] = useState<Kind | null>(null);
  const [deleting, setDeleting] = useState<{ kind: Kind; id: string; moveTo: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [main, subs, list] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ subcategories: AdminSubcategory[] }>("/api/admin/subcategories"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
      ]);
      setCategories(main.categories); setSubcategories(subs.subcategories); setServices(list.services);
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

  function move(kind: Kind, list: Item[], index: number, direction: -1 | 1) {
    if (!list[index + direction]) return;
    const ordered = list.map((item, position) => ({ id: item.id, sortOrder: (position + 1) * 10 }));
    [ordered[index].sortOrder, ordered[index + direction].sortOrder] = [ordered[index + direction].sortOrder, ordered[index].sortOrder];
    void run(() => Promise.all(ordered.map((item) => adminApi(copy[kind].endpoint, json("PATCH", item)))));
  }

  const count = (kind: Kind, id: string) => services.filter((service) => (kind === "category" ? service.categoryId : service.subcategoryId) === id).length;

  function deleteRow(kind: Kind, item: Item) {
    const used = count(kind, item.id);
    if (!deleting || deleting.id !== item.id) return null;
    const others = categories.filter((category) => category.id !== item.id);
    const remove = (body: Record<string, unknown>) => void run(() => adminApi(copy[kind].endpoint, json("DELETE", body)), copy[kind].deleted).then((ok) => ok && setDeleting(null));
    return (
      <div className="confirm-row" role="group" aria-label={`Eliminar ${item.name}`}>
        {kind === "subcategory" ? (
          <>
            <span>{used ? `Sus ${servicesWord(used)} se quedan en su categoría, sin subcategoría.` : `¿Eliminar «${item.name}»?`}</span>
            <button type="button" className="button danger small" onClick={() => remove({ id: item.id })}>Sí, eliminar</button>
          </>
        ) : !used ? (
          <>
            <span>¿Eliminar «{item.name}»?</span>
            <button type="button" className="button danger small" onClick={() => remove({ id: item.id })}>Sí, eliminar</button>
          </>
        ) : others.length ? (
          <>
            <label>Tiene {servicesWord(used)}. Muévelos a
              <select value={deleting.moveTo} onChange={(event) => setDeleting({ ...deleting, moveTo: event.target.value })}>
                {others.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              </select>
            </label>
            <button type="button" className="button danger small" onClick={() => remove({ id: item.id, moveTo: deleting.moveTo || others[0].id })}>Mover y eliminar</button>
          </>
        ) : (
          <span>Tiene {servicesWord(used)}. Crea otra categoría para moverlos, o elimina esos servicios en Servicios.</span>
        )}
        <button type="button" className="button ghost small" onClick={() => setDeleting(null)}>Cancelar</button>
      </div>
    );
  }

  function section(kind: Kind, list: Item[]) {
    const text = copy[kind];
    return (
      <section className="panel form-stack" aria-labelledby={`${kind}-title`}>
        <div className="panel-title">
          <div>
            <h3 id={`${kind}-title`}>{text.title}</h3>
            <p className="muted">{text.help}</p>
          </div>
          <button type="button" className="button secondary" onClick={() => { setAdding(kind); setDeleting(null); }}>{text.add}</button>
        </div>
        {adding === kind ? (
          <form className="inline-edit" onSubmit={(event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get("name") || "").trim();
            void run(() => adminApi(text.endpoint, json("POST", { name })), text.created).then((ok) => ok && setAdding(null));
          }}>
            <label>{kind === "category" ? "Nueva categoría" : "Nueva subcategoría"}
              <input name="name" minLength={2} maxLength={60} required autoFocus placeholder={text.placeholder} />
            </label>
            <button className="button">Crear</button>
            <button type="button" className="button ghost" onClick={() => setAdding(null)}>Cancelar</button>
          </form>
        ) : null}
        {!list.length && adding !== kind ? <p className="muted">{text.empty}</p> : null}
        <ul className="category-list">
          {list.map((item, index) => (
            <li key={item.id}>
              <div className={`category-row ${item.active ? "" : "muted"}`}>
                {renaming === item.id ? (
                  <NameEditor value={item.name} onCancel={() => setRenaming("")} onSave={(name) => void run(() => adminApi(text.endpoint, json("PATCH", { id: item.id, name }))).then((ok) => ok && setRenaming(""))} />
                ) : (
                  <span className="category-name">
                    <strong>{item.name}</strong>
                    <small>{servicesWord(count(kind, item.id))}{item.active ? "" : ", oculta"}</small>
                  </span>
                )}
                {kind === "category" ? (
                  <label className="area-select">Zona
                    <select value={(item as AdminCategory).area ?? "HANDS"} onChange={(event) => void run(() => adminApi(text.endpoint, json("PATCH", { id: item.id, area: event.target.value })), "Zona guardada.")}>
                      <option value="HANDS">Manos</option>
                      <option value="FEET">Pies</option>
                      <option value="OTHER">Otra zona (cabello, pestañas…)</option>
                    </select>
                  </label>
                ) : null}
                <div className="row-actions">
                  <button type="button" className="icon-button" disabled={!index} onClick={() => move(kind, list, index, -1)} aria-label={`Subir ${item.name}`}>↑</button>
                  <button type="button" className="icon-button" disabled={index === list.length - 1} onClick={() => move(kind, list, index, 1)} aria-label={`Bajar ${item.name}`}>↓</button>
                  <button type="button" className="button ghost small" onClick={() => setRenaming(item.id)}>Renombrar</button>
                  <button type="button" className="button ghost small" onClick={() => void run(() => adminApi(text.endpoint, json("PATCH", { id: item.id, active: !item.active })))}>{item.active ? "Ocultar" : "Mostrar"}</button>
                  <button type="button" className="button danger-ghost small" onClick={() => setDeleting({ kind, id: item.id, moveTo: categories.find((category) => category.id !== item.id)?.id ?? "" })}>Eliminar</button>
                </div>
              </div>
              {deleteRow(kind, item)}
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <div className="form-stack" id="menu-structure">
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {section("category", categories)}
      {section("subcategory", subcategories)}
    </div>
  );
}
