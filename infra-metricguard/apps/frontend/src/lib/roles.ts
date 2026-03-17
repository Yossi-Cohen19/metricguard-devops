// ============================================================================
// RBAC — Role definitions for MetricGuard Dashboard
// ============================================================================
// Clerk Organizations have roles. We map them to permissions here.
// Roles are configured in the Clerk Dashboard under Organization settings.
// ============================================================================

export const ROLES = {
  ADMIN: "org:admin",
  VIEWER: "org:viewer",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export const PERMISSIONS = {
  "license:manage": [ROLES.ADMIN],
  "scans:view": [ROLES.ADMIN, ROLES.VIEWER],
  "settings:manage": [ROLES.ADMIN],
} as const;

export type Permission = keyof typeof PERMISSIONS;

/**
 * Check if a role has a given permission.
 */
export function hasPermission(role: Role | string, permission: Permission): boolean {
  const allowed = PERMISSIONS[permission];
  return (allowed as readonly string[]).includes(role);
}
