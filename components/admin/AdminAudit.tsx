"use client";

import { useEffect, useState } from "react";
import { adminApi } from "./api";
import { userMessage } from "@/lib/user-message";

type AuditItem = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: unknown;
  createdAt: string;
  staffUser: { name: string; email: string } | null;
};

export default function AdminAudit({ locale, timezone }: { locale: string; timezone: string }) {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState("");
  useEffect(() => {
    adminApi<{ items: AuditItem[]; pagination: { pages: number } }>(`/api/admin/audit?page=${page}&pageSize=50`)
      .then((data) => { setItems(data.items); setPages(data.pagination.pages); })
      .catch((reason: unknown) => setError(userMessage(reason, "No se pudo cargar la auditoría.")));
  }, [page]);
  return <div className="admin-section"><div className="section-toolbar"><div><h2>Auditoría</h2><p>Cambios sensibles realizados desde el panel.</p></div></div>{error ? <div className="alert error">{error}</div> : null}<div className="table-wrap"><table><thead><tr><th>Fecha</th><th>Persona</th><th>Acción</th><th>Entidad</th><th>Detalle</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td>{new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "short", timeStyle: "short" }).format(new Date(item.createdAt))}</td><td>{item.staffUser?.name || "Sistema"}<small className="table-note">{item.staffUser?.email || ""}</small></td><td><code>{item.action}</code></td><td>{item.entityType}{item.entityId ? <small className="table-note">{item.entityId}</small> : null}</td><td><details><summary>Ver</summary><pre>{JSON.stringify(item.details, null, 2)}</pre></details></td></tr>)}</tbody></table></div>{pages > 1 ? <div className="pagination"><button className="button secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button><span>{page} / {pages}</span><button className="button secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Siguiente</button></div> : null}</div>;
}
