import { prisma } from "../db/prisma.js";
import { AppError } from "../lib/errors.js";
import { ERROR_CODE, TENANT_STATUS } from "../constants/platform.js";

/**
 * Resolves the school from the host name <code>.<baseDomain>. The lookup goes
 * through resolve_tenant_by_code(), a SECURITY DEFINER function, so the runtime
 * role never reads the tenants table directly.
 */
export function resolveTenant({ baseDomain }) {
  const suffix = `.${baseDomain}`;
  const notFound = () => new AppError(404, ERROR_CODE.TENANT_NOT_FOUND, "School not found");

  return async function tenantMiddleware(req, _res, next) {
    const host = String(req.hostname || "").toLowerCase();
    if (!host.endsWith(suffix)) throw notFound();

    const code = host.slice(0, -suffix.length);
    if (!/^[a-z0-9-]{2,32}$/.test(code)) throw notFound();

    const rows = await prisma.$queryRaw`SELECT * FROM resolve_tenant_by_code(${code})`;
    if (rows.length !== 1 || rows[0].status !== TENANT_STATUS.ACTIVE) throw notFound();

    req.tenant = {
      id: rows[0].id,
      code: rows[0].code,
      name: rows[0].name,
      trialEndsAt: rows[0].trial_ends_at,
    };
    next();
  };
}
