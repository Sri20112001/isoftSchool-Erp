import { z } from "zod";
import { ROLE } from "../../constants/permissions.js";
import { DEFAULT_MODULES } from "../../constants/modules.js";

const input = z.object({
  code: z.string().regex(/^[a-z0-9-]{2,32}$/, "code must be 2 to 32 lowercase letters, digits or hyphens"),
  name: z.string().min(2).max(200),
  organisationCode: z.string().max(32).optional(),
  adminEmail: z.email(),
  adminName: z.string().min(2).max(200).optional(),
});

/**
 * Creates a school end to end: tenant, optional organisation link, default
 * entitlements, the first administrator's membership and an audit entry.
 * `db` must be the owner-role client; the runtime role cannot write tenants.
 * Everything runs in one transaction, so a failure leaves nothing behind.
 */
export async function provisionSchool(db, raw) {
  const data = input.parse(raw);
  const email = data.adminEmail.toLowerCase();

  return db.$transaction(async (tx) => {
    let organisationId = null;
    if (data.organisationCode) {
      const org = await tx.organisation.findUnique({ where: { code: data.organisationCode } });
      if (!org) throw new Error(`organisation not found: ${data.organisationCode}`);
      organisationId = org.id;
    }

    const tenant = await tx.tenant.create({
      data: { code: data.code, name: data.name, organisationId },
    });

    // Owner role is subject to FORCE RLS, so tenant-scoped writes need the context set.
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${String(tenant.id)}, true)`;

    await tx.entitlement.createMany({
      data: DEFAULT_MODULES.map((moduleCode) => ({ tenantId: tenant.id, moduleCode, enabled: true })),
    });

    const user = await tx.user.upsert({
      where: { email },
      update: {},
      create: { email, fullName: data.adminName ?? email },
    });

    const membership = await tx.membership.create({
      data: { tenantId: tenant.id, userId: user.id, roleCode: ROLE.ADMIN },
    });

    await tx.auditLog.create({
      data: {
        tenantId: tenant.id,
        actorUserId: null,
        action: "school.provisioned",
        entity: "tenant",
        entityId: String(tenant.id),
        detail: { code: data.code, modules: DEFAULT_MODULES },
      },
    });

    return { tenantId: String(tenant.id), code: tenant.code, membershipId: String(membership.id) };
  });
}
