import type { Role } from "@prisma/client";

export type Permission =
  | "appointments:read"
  | "appointments:write"
  | "appointments:cancel"
  | "payments:write"
  | "customers:read"
  | "customers:write"
  | "messages:send"
  | "catalog:write"
  | "team:write"
  | "settings:write"
  | "staff:write";

const frontDesk: Permission[] = [
  "appointments:read",
  "appointments:write",
  "appointments:cancel",
  "payments:write",
  "customers:read",
  "customers:write",
  "messages:send",
];
const management: Permission[] = [...frontDesk, "catalog:write", "team:write", "settings:write"];

const permissions: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>([...management, "staff:write"]),
  MANAGER: new Set<Permission>(management),
  RECEPTIONIST: new Set<Permission>(frontDesk),
  TECHNICIAN: new Set<Permission>(["appointments:read", "appointments:write"]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return permissions[role].has(permission);
}
