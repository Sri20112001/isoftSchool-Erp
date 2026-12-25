// SQL-level verification of RLS, the resolver and the receipt counter.
// Runs against a migrated test database; needs DATABASE_URL (erp_app) and DATABASE_ADMIN_URL (erp_owner).
import pg from "pg";
import assert from "node:assert/strict";

if (!/test/i.test(process.env.DATABASE_ADMIN_URL || "")) { console.error("refusing: DATABASE_ADMIN_URL must point at a test database"); process.exit(2); }
const owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
const app = () => new pg.Client({ connectionString: process.env.DATABASE_URL });
await owner.connect();
// Start from a clean slate. TRUNCATE is not subject to RLS; the guard above limits it to test databases.
await owner.query('TRUNCATE audit_log, entitlements, memberships, users, organisations, receipts, receipt_counters, students, tenants RESTART IDENTITY CASCADE');

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); }
  catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
};

// Seed as owner. Owner is subject to FORCE RLS, so each tenant write sets context.
async function asTenant(client, id, sql, params = []) {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(id)]);
  const r = await client.query(sql, params);
  await client.query("COMMIT");
  return r;
}
const ta = (await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoola', 'School A') RETURNING id")).rows[0].id;
const tb = (await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoolb', 'School B') RETURNING id")).rows[0].id;
for (const [t, p] of [[ta, "A"], [tb, "B"]]) {
  await asTenant(owner, t, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, $2, $3), (gen_random_uuid(), $1, $4, $5)", [t, `${p}-1`, `Student ${p}1`, `${p}-2`, `Student ${p}2`]);
}
const u = (await owner.query("INSERT INTO users (public_id, email, full_name) VALUES (gen_random_uuid(), 'both@example.test', 'Both') RETURNING id")).rows[0].id;
await asTenant(owner, ta, "INSERT INTO memberships (tenant_id, user_id, role_code) VALUES ($1, $2, 'admin')", [ta, u]);
await asTenant(owner, tb, "INSERT INTO memberships (tenant_id, user_id, role_code) VALUES ($1, $2, 'viewer')", [tb, u]);

const r = app(); await r.connect();

await check("RLS enabled and forced on every tenant table (assert-rls logic)", async () => {
  const { rows } = await r.query(`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
           EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS has_policy
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r'
      AND EXISTS (SELECT 1 FROM information_schema.columns col WHERE col.table_schema='public' AND col.table_name=c.relname AND col.column_name='tenant_id')`);
  assert.ok(rows.length >= 5, `expected tenant tables, found ${rows.length}`);
  const bad = rows.filter((x) => !x.relrowsecurity || !x.relforcerowsecurity || !x.has_policy).map((x) => x.relname);
  assert.deepEqual(bad, []);
});

await check("runtime role cannot read the tenants table directly", async () => {
  await assert.rejects(r.query("SELECT * FROM tenants"), /permission denied/);
});

await check("resolver returns the school by code, with status", async () => {
  const { rows } = await r.query("SELECT code, status FROM resolve_tenant_by_code('schoola')");
  assert.deepEqual(rows, [{ code: "schoola", status: "active" }]);
});

await check("no tenant context returns zero students (fail closed)", async () => {
  const { rows } = await r.query("SELECT count(*)::int AS n FROM students");
  assert.equal(rows[0].n, 0);
});

await check("school A sees exactly its own two students", async () => {
  await r.query("BEGIN"); await r.query("SELECT set_config('app.tenant_id', $1, true)", [String(ta)]);
  const { rows } = await r.query("SELECT tenant_id FROM students");
  await r.query("COMMIT");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => String(x.tenant_id) === String(ta)));
});

await check("school B cannot update school A's students", async () => {
  await r.query("BEGIN"); await r.query("SELECT set_config('app.tenant_id', $1, true)", [String(tb)]);
  const res = await r.query("UPDATE students SET full_name='hijacked' WHERE tenant_id=$1", [ta]);
  await r.query("COMMIT");
  assert.equal(res.rowCount, 0);
});

await check("school B cannot insert a row tagged with school A's id", async () => {
  await r.query("BEGIN"); await r.query("SELECT set_config('app.tenant_id', $1, true)", [String(tb)]);
  await assert.rejects(r.query("INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'X', 'Intruder')", [ta]), /row-level security/);
  await r.query("ROLLBACK");
});

await check("duplicate receipt sequence is allowed across schools, not within one", async () => {
  // Receipts now need a student and a year (Phase 3). Each school gets its own.
  const receiptRow = async (t, seq, no) => {
    await asTenant(owner, t, `INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31') ON CONFLICT DO NOTHING`, [t]);
    await asTenant(owner, t, `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode)
      VALUES (gen_random_uuid(), $1, '2026-27', $2, $3, 100,
              (SELECT id FROM students WHERE tenant_id = $1 LIMIT 1),
              (SELECT id FROM academic_years WHERE tenant_id = $1 LIMIT 1), 'cash')`, [t, seq, no]);
  };
  for (const t of [ta, tb]) await receiptRow(t, 1, `R-${t}`);
  await assert.rejects(receiptRow(ta, 1, "dup"), /duplicate key/);
});

await check("list_memberships_for_user returns both schools without tenant context", async () => {
  const { rows } = await r.query("SELECT tenant_code, role_code FROM platform.list_memberships_for_user($1) ORDER BY tenant_code", [u]);
  assert.deepEqual(rows.map((x) => [x.tenant_code, x.role_code]), [["schoola", "admin"], ["schoolb", "viewer"]]);
});

await check("memberships are not readable without tenant context", async () => {
  const { rows } = await r.query("SELECT count(*)::int AS n FROM memberships");
  assert.equal(rows[0].n, 0);
});

await check("receipt counter: consecutive values, rollback leaves no gap", async () => {
  const alloc = async (c, t) => {
    await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant_id', $1, true)", [String(t)]);
    await c.query("INSERT INTO receipt_counters (tenant_id, academic_year, last_value) VALUES ($1, '2027-28', 0) ON CONFLICT DO NOTHING", [t]);
    const { rows } = await c.query("SELECT last_value FROM receipt_counters WHERE tenant_id=$1 AND academic_year='2027-28' FOR UPDATE", [t]);
    const next = BigInt(rows[0].last_value) + 1n;
    await c.query("UPDATE receipt_counters SET last_value=$2 WHERE tenant_id=$1 AND academic_year='2027-28'", [t, next.toString()]);
    return { c, next };
  };
  const first = await alloc(r, ta); await r.query("COMMIT");
  assert.equal(first.next, 1n);
  await alloc(r, ta); await r.query("ROLLBACK");
  const third = await alloc(r, ta); await r.query("COMMIT");
  assert.equal(third.next, 2n, "a rolled-back allocation must not consume a number");
});

await check("concurrent allocations for one school produce distinct numbers", async () => {
  const c1 = app(), c2 = app(); await c1.connect(); await c2.connect();
  const take = async (c) => {
    await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant_id', $1, true)", [String(tb)]);
    await c.query("INSERT INTO receipt_counters (tenant_id, academic_year, last_value) VALUES ($1, '2028-29', 0) ON CONFLICT DO NOTHING", [tb]);
    const { rows } = await c.query("SELECT last_value FROM receipt_counters WHERE tenant_id=$1 AND academic_year='2028-29' FOR UPDATE", [tb]);
    await new Promise((res) => setTimeout(res, 200));
    const next = BigInt(rows[0].last_value) + 1n;
    await c.query("UPDATE receipt_counters SET last_value=$2 WHERE tenant_id=$1 AND academic_year='2028-29'", [tb, next.toString()]);
    await c.query("COMMIT");
    return next;
  };
  const [x, y] = await Promise.all([take(c1), take(c2)]);
  await c1.end(); await c2.end();
  assert.deepEqual([x, y].sort(), [1n, 2n]);
});

await r.end(); await owner.end();
for (const [s, n, msg] of results) console.log(`${s}  ${n}${msg ? `  -- ${msg}` : ""}`);
console.log(`\n${results.filter((x) => x[0] === "PASS").length}/${results.length} passed`);
process.exitCode = results.some((x) => x[0] === "FAIL") ? 1 : 0;
