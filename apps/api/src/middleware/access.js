import { AppError } from "../lib/errors.js";
import { ERROR_CODE } from "../constants/platform.js";
import { accessState, isReadAllowed, isWriteAllowed } from "../modules/signup/signup.rules.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Enforces the trial. Sign-in routes are exempt so an admin can always sign in and see why.
 * read_only refuses writes; locked refuses everything.
 */
export function requireActiveAccess(req, _res, next) {
  if (req.path.startsWith("/auth/")) return next();
  const state = accessState(req.tenant?.trialEndsAt);
  const writing = WRITE_METHODS.has(req.method);
  const allowed = writing ? isWriteAllowed(state) : isReadAllowed(state);
  if (!allowed) {
    return next(new AppError(402, ERROR_CODE.TRIAL_EXPIRED, "The trial has ended. Subscribe to continue."));
  }
  next();
}
