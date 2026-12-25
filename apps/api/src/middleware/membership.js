import { resolveMembership } from "../modules/memberships/memberships.service.js";

/**
 * Attaches req.membership for the resolved school when the session has a user.
 * Runs after resolveTenant. Never throws: a missing membership leaves req.membership
 * unset, and requirePermission then denies the request.
 */
export async function loadMembership(req, _res, next) {
  const userId = req.session?.userId;
  if (!userId || !req.tenant) return next();
  req.membership = (await resolveMembership(userId, req.tenant.id)) ?? undefined;
  next();
}
