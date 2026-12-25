import { ROLE_PERMISSIONS } from "../constants/permissions.js";

/** True only if the role is known and explicitly grants the permission. */
export function can(role, permission) {
  const granted = ROLE_PERMISSIONS[role];
  return Array.isArray(granted) && granted.includes(permission);
}
