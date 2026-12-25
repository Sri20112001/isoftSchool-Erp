import { AppError } from "../lib/errors.js";
import { can } from "../auth/permissions.js";
import { ERROR_CODE } from "../constants/platform.js";

export const ERR_UNAUTHENTICATED = ERROR_CODE.UNAUTHENTICATED;
export const ERR_FORBIDDEN = ERROR_CODE.FORBIDDEN;

/**
 * Requires an active membership in the resolved school (req.membership) that
 * grants the permission. Expects req.membership = { tenantId, role } to be set
 * by an upstream authentication step.
 */
export function requirePermission(permission) {
  return function policyMiddleware(req, _res, next) {
    if (!req.membership) {
      // Signed in, but not a member of this school: forbidden. Not signed in at all: unauthenticated.
      const signedIn = Boolean(req.session?.userId);
      throw signedIn
        ? new AppError(403, ERR_FORBIDDEN, "Not a member of this school")
        : new AppError(401, ERR_UNAUTHENTICATED, "Sign in required");
    }
    if (!can(req.membership.role, permission)) {
      throw new AppError(403, ERR_FORBIDDEN, "Not permitted");
    }
    next();
  };
}
