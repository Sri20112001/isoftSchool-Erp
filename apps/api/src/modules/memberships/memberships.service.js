import { prisma } from "../../db/prisma.js";
import { withTenant } from "../../db/with-tenant.js";

/** Schools a user belongs to, for the school switcher. No tenant context needed. */
export async function listMembershipsForUser(userId) {
  const rows = await prisma.$queryRaw`SELECT * FROM platform.list_memberships_for_user(${BigInt(userId)})`;
  return rows.map((r) => ({
    tenantId: String(r.tenant_id),
    code: r.tenant_code,
    name: r.tenant_name,
    role: r.role_code,
  }));
}

/**
 * The user's active membership in one school, or null. Runs inside that
 * school's tenant context, so RLS prevents seeing another school's membership.
 */
export async function resolveMembership(userId, tenantId) {
  return withTenant(tenantId, async (tx) => {
    const m = await tx.membership.findFirst({
      where: { userId: BigInt(userId), status: "active" },
      select: { tenantId: true, roleCode: true },
    });
    return m ? { tenantId: m.tenantId, role: m.roleCode } : null;
  });
}
