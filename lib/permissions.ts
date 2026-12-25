import type { Role } from "@prisma/client";

export type Permission =
  | "appointments:read"
  | "appointments:write"
  | "appointments:cancel"
  | "payments:write"
  | "customers:read"
  | "catalog:write"
  | "team:write"
  | "settings:write"
  | "staff:write"
  | "audit:read"
  | "reports:read"
  | "waitlist:write"
  | "gallery:write"
  | "offers:write"
  | "loyalty:write"
  | "inventory:write"
  | "notifications:read"
  | "notifications:retry";

const permissions: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>([
    "appointments:read",
    "appointments:write",
    "appointments:cancel",
    "payments:write",
    "customers:read",
    "catalog:write",
    "team:write",
    "settings:write",
    "staff:write",
    "audit:read",
    "reports:read",
    "waitlist:write",
    "gallery:write",
    "offers:write",
    "loyalty:write",
    "inventory:write",
    "notifications:read",
    "notifications:retry",
  ]),
  MANAGER: new Set<Permission>([
    "appointments:read",
    "appointments:write",
    "appointments:cancel",
    "payments:write",
    "customers:read",
    "catalog:write",
    "team:write",
    "settings:write",
    "audit:read",
    "reports:read",
    "waitlist:write",
    "gallery:write",
    "offers:write",
    "loyalty:write",
    "inventory:write",
    "notifications:read",
    "notifications:retry",
  ]),
  RECEPTIONIST: new Set<Permission>([
    "appointments:read",
    "appointments:write",
    "appointments:cancel",
    "payments:write",
    "customers:read",
    "waitlist:write",
    "loyalty:write",
    "notifications:read",
    "notifications:retry",
  ]),
  TECHNICIAN: new Set<Permission>(["appointments:read", "appointments:write"]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return permissions[role].has(permission);
}
