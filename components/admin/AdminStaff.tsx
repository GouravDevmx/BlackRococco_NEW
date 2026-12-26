"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import type { AdminTechnician, Role } from "./types";
import { userMessage } from "@/lib/user-message";
import PasswordInput from "../PasswordInput";

type Staff = {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  technicianId: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  technician?: { name: string } | null;
};
const roleLabels: Record<Role, string> = { OWNER: "Propietaria", MANAGER: "Gerencia", RECEPTIONIST: "Recepción", TECHNICIAN: "Especialista" };

export default function AdminStaff() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [staffData, technicianData] = await Promise.all([
        adminApi<{ staff: Staff[] }>("/api/admin/staff"),
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
      ]);
      setStaff(staffData.staff);
      setTechnicians(technicianData.technicians);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar las cuentas."));
    }
  }, []);
  useLoad(load);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const base = {
        name: form.get("name"),
        email: form.get("email"),
        role: form.get("role"),
        technicianId: form.get("technicianId") || null,
        temporaryPassword: form.get("temporaryPassword") || undefined,
      };
      await adminApi("/api/admin/staff", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { id: editing.id, ...base, active: form.get("active") === "on" } : base),
      });
      setNotice(editing ? "Cuenta actualizada." : "Cuenta creada. La persona deberá cambiar la contraseña al ingresar.");
      setCreating(false);
      setEditing(null);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar la cuenta."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Cuentas del personal</h2><p>Accesos individuales, roles y vinculación con especialistas.</p></div><button className="button" type="button" onClick={() => { setCreating(true); setEditing(null); }}>+ Nueva cuenta</button></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}
      {creating || editing ? <form className="panel form-stack" onSubmit={save}><div className="panel-title"><h3>{editing ? "Editar cuenta" : "Nueva cuenta"}</h3><button className="icon-button" type="button" onClick={() => { setCreating(false); setEditing(null); }}>×</button></div><div className="field-grid two-columns"><label>Nombre<input name="name" defaultValue={editing?.name || ""} required /></label><label>Correo<input name="email" type="email" defaultValue={editing?.email || ""} required /></label><label>Rol<select name="role" defaultValue={editing?.role || "RECEPTIONIST"}>{(Object.keys(roleLabels) as Role[]).map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label><label>Especialista vinculada<select name="technicianId" defaultValue={editing?.technicianId || ""}><option value="">Ninguna</option>{technicians.map((technician) => <option key={technician.id} value={technician.id}>{technician.name}</option>)}</select></label><label className="span-two">{editing ? "Nueva contraseña temporal (opcional)" : "Contraseña temporal"}<PasswordInput label={editing ? "Nueva contraseña temporal (opcional)" : "Contraseña temporal"} name="temporaryPassword" required={!editing} autoComplete="new-password" /></label></div>{editing ? <label className="checkbox-row"><input name="active" type="checkbox" defaultChecked={editing.active} /><span>Cuenta activa</span></label> : null}<p className="fine-print">La contraseña temporal debe tener 12 caracteres, mayúscula, minúscula, número y símbolo.</p><button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar cuenta"}</button></form> : null}
      <div className="table-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Especialista</th><th>Estado</th><th>Último acceso</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>{staff.map((item) => <tr key={item.id}><td><strong>{item.name}</strong>{item.mustChangePassword ? <small className="table-note">Debe cambiar contraseña</small> : null}</td><td>{item.email}</td><td>{roleLabels[item.role]}</td><td>{item.technician?.name || "—"}</td><td><span className={`status ${item.active ? "status-confirmed" : "status-cancelled"}`}>{item.active ? "Activa" : "Inactiva"}</span></td><td>{item.lastLoginAt ? new Date(item.lastLoginAt).toLocaleString("es-MX") : "Nunca"}</td><td><button className="button secondary small" type="button" onClick={() => { setEditing(item); setCreating(false); }}>Editar</button></td></tr>)}</tbody></table></div>
    </div>
  );
}
