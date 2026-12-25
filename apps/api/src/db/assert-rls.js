const CHECK_SQL = `
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       EXISTS (SELECT 1 FROM pg_policies p
               WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS has_policy
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND EXISTS (SELECT 1 FROM information_schema.columns col
              WHERE col.table_schema = 'public'
                AND col.table_name = c.relname
                AND col.column_name = 'tenant_id')
ORDER BY c.relname`;

/**
 * Refuses to start unless every tenant table has enabled, forced RLS and a policy.
 * Returns the number of tables checked; zero tables is treated as a failure.
 */
export async function assertTenantRls(prisma) {
  const rows = await prisma.$queryRawUnsafe(CHECK_SQL);
  if (rows.length === 0) {
    throw new Error("no tenant tables found; migrations have not been applied");
  }
  const failing = rows.filter((r) => !r.rls_enabled || !r.rls_forced || !r.has_policy);
  if (failing.length > 0) {
    throw new Error(`RLS is not fully enforced on: ${failing.map((r) => r.table_name).join(", ")}`);
  }
  return rows.length;
}
