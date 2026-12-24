import { prisma } from "./prisma.js";

export class TenantContextError extends Error {}

/**
 * Runs fn in one transaction with app.tenant_id set for RLS. Fails closed:
 * a missing or non-numeric tenant id throws before any query runs.
 * Pass { serializable: true } for money paths.
 */
export async function withTenant(tenantId, fn, options = {}) {
  if (tenantId === undefined || tenantId === null || tenantId === "") {
    throw new TenantContextError("tenantId is required");
  }
  const id = String(tenantId);
  if (!/^\d+$/.test(id)) {
    throw new TenantContextError("tenantId must be numeric");
  }
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${id}, true)`;
      return fn(tx);
    },
    {
      maxWait: 5000,
      timeout: 15000,
      ...(options.serializable ? { isolationLevel: "Serializable" } : {}),
    },
  );
}
