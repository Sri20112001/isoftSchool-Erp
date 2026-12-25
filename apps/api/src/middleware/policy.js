import { AppError } from "../lib/errors.js";
import { can } from "../auth/permissions.js";

export const ERR_UNAUTHENTICATED = "UNAUTHENTICATED";
export const ERR_FORBIDDEN = "FORBIDDEN";

/**
 * Requires an active membership in the resolved school (req.membership) that
 * grants the permission. Expects req.membership = { tenantId, role } to be set
 * by an upstream authentication step.
 */
export function requirePermission(permission) {
  return function policyMiddleware(req, _res, next) {
    if (!req.membership) {
      throw new AppError(401, ERR_UNAUTHENTICATED, "Sign in required");
    }
    if (!can(req.membership.role, permission)) {
      throw new AppError(403, ERR_FORBIDDEN, "Not permitted");
    }
    next();
  };
}
