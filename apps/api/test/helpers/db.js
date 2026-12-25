import { PrismaClient } from "@prisma/client";
import { prisma as runtime } from "../../src/db/prisma.js";
import { withTenant } from "../../src/db/with-tenant.js";
import { hashPassword } from "../../src/auth/password.js";

// Owner-role client for fixtures and teardown only. Never used by the app.
export const admin = new PrismaClient({ datasourceUrl: process.env.DATABASE_ADMIN_URL });
export { runtime };

export const SCHOOL_A = { code: "schoola", name: "School A" };
export const SCHOOL_B = { code: "schoolb", name: "School B" };
export const STUDENTS_PER_SCHOOL = 2;

/**
 * Creates two active schools with known students. Throws if the fixture
 * cannot be created, so tests never run against missing data.
 */
export async function seedTwoSchools() {
  await teardownFixtures();
  const a = await admin.tenant.create({ data: SCHOOL_A });
  const b = await admin.tenant.create({ data: SCHOOL_B });
  for (const [tenant, prefix] of [[a, "A"], [b, "B"]]) {
    await withTenant(tenant.id, (tx) =>
      tx.student.createMany({
        data: Array.from({ length: STUDENTS_PER_SCHOOL }, (_, i) => ({
          tenantId: tenant.id,
          studentCode: `${prefix}-${i + 1}`,
          fullName: `Student ${prefix}${i + 1}`,
        })),
      }),
    );
  }
  return { a, b };
}

/**
 * Removes fixture rows. TRUNCATE is not subject to RLS, so it clears all
 * tenants. Refuses to run unless the database name contains "test".
 */
export async function teardownFixtures() {
  const url = process.env.DATABASE_ADMIN_URL || "";
  if (!/test/i.test(url)) {
    throw new Error("refusing to truncate: DATABASE_ADMIN_URL does not look like a test database");
  }
  await admin.$executeRawUnsafe(
    'TRUNCATE audit_log, entitlements, memberships, users, organisations, receipts, receipt_counters, students, tenants RESTART IDENTITY CASCADE',
  );
}

export async function closeDb() {
  await admin.$disconnect();
  await runtime.$disconnect();
}

/** Creates a global user and memberships. Admin client: users are not tenant-scoped. */
export async function seedUser(email, memberships = [], password = null) {
  const passwordHash = password ? await hashPassword(password) : null;
  const user = await admin.user.create({ data: { email, fullName: email, passwordHash } });
  for (const m of memberships) {
    await admin.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${String(m.tenantId)}, true)`;
      await tx.membership.create({
        data: { tenantId: m.tenantId, userId: user.id, roleCode: m.role },
      });
    });
  }
  return user;
}
