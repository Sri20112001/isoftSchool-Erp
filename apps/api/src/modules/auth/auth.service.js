import { prisma } from "../../db/prisma.js";
import { resolveMembership } from "../memberships/memberships.service.js";
import { verifyPassword, DUMMY_HASH } from "../../auth/password.js";

/**
 * Checks the password and that the user holds an active membership in the
 * school being signed into. Returns { userId, role } or null. Callers must not
 * reveal which check failed.
 */
export async function authenticateForSchool(email, password, tenantId) {
  const user = await prisma.user.findUnique({
    where: { email: String(email).trim().toLowerCase() },
    select: { id: true, passwordHash: true, status: true, emailVerifiedAt: true },
  });

  const hash = user?.passwordHash ?? DUMMY_HASH;
  const passwordOk = await verifyPassword(password, hash);
  if (!user || !user.passwordHash || user.status !== "active" || !user.emailVerifiedAt || !passwordOk) {
    return null;
  }

  const membership = await resolveMembership(user.id, tenantId);
  if (!membership) return null;

  return { userId: user.id, role: membership.role };
}
