// SQL-level checks for Phase 3b: adjustment and waiver constraints, append-only grants, RLS.
// Needs DATABASE_URL (erp_app) and DATABASE_ADMIN_URL (erp_owner) on a test database.
import pg from "pg";
import assert from "node:assert/strict";

if (!/test/i.test(process.env.DATABASE_ADMIN_URL || "")) {
  console.error("refusing: DATABASE_ADMIN_URL must point at a test database");
  process.exit(2);
}

const owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
await owner.connect();
await app.connect();

await owner.query(`TRUNCATE fee_adjustments, receipts, receipt_counters, fee_charges, fee_plans, fee_heads, enrollments, sections,
  subjects, classes, academic_years, audit_log, entitlements, memberships, users, organisations, students, tenants RESTART IDENTITY CASCADE`);

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); }
  catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
};

async function inSchool(client, tenantId, sql, params = []) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
    const r = await client.query(sql, params);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

const tA = (await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoola', 'A') RETURNING id")).rows[0].id;
const tB = (await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoolb', 'B') RETURNING id")).rows[0].id;
const user = (await owner.query("INSERT INTO users (public_id, email, full_name) VALUES (gen_random_uuid(), 'u@example.test', 'U') RETURNING id")).rows[0].id;
const one = (r) => r.rows[0].id;
const yA = one(await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31') RETURNING id", [tA]));
const sA = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA]));
const sB = one(await inSchool(app, tB, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Ben') RETURNING id", [tB]));
const hA = one(await inSchool(app, tA, "INSERT INTO fee_heads (public_id, tenant_id, code, name) VALUES (gen_random_uuid(), $1, 'TUIT', 'Tuition') RETURNING id", [tA]));

const insert = (tenant, student, kind, amount, reason = "Sibling discount", head = hA) =>
  inSchool(app, tenant, `INSERT INTO fee_adjustments (public_id, tenant_id, student_id, academic_year_id, fee_head_id, kind, amount, reason, created_by)
    VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8)`, [tenant, student, yA, head, kind, amount, reason, user]);

await check("a zero adjustment is refused", async () => {
  await assert.rejects(insert(tA, sA, "adjustment", "0"), /fee_adjustments_amount_nonzero/);
});

await check("a waiver must be stored as a negative amount", async () => {
  await assert.rejects(insert(tA, sA, "waiver", "500"), /fee_adjustments_waiver_negative/);
  await insert(tA, sA, "waiver", "-500");
});

await check("a positive adjustment and a negative adjustment are both allowed", async () => {
  await insert(tA, sA, "adjustment", "250.50", "Late admission charge");
  await insert(tA, sA, "adjustment", "-100", "Bus fee corrected");
});

await check("a reason must have at least three real characters", async () => {
  await assert.rejects(insert(tA, sA, "adjustment", "10", "  x  "), /fee_adjustments_reason_required/);
});

await check("an unknown kind is refused", async () => {
  await assert.rejects(insert(tA, sA, "refund", "-10"), /fee_adjustments_kind_check/);
});

await check("a student of another school cannot be adjusted (composite FK)", async () => {
  await assert.rejects(insert(tA, sB, "adjustment", "10"), /foreign key/);
});

await check("the runtime role cannot change or remove an adjustment", async () => {
  await assert.rejects(inSchool(app, tA, "UPDATE fee_adjustments SET amount = 1"), /permission denied/);
  await assert.rejects(inSchool(app, tA, "DELETE FROM fee_adjustments"), /permission denied/);
});

await check("school B sees none of school A's adjustments", async () => {
  const r = await inSchool(app, tB, "SELECT count(*)::int AS n FROM fee_adjustments");
  assert.equal(r.rows[0].n, 0);
});

await check("the ledger balance counts charges, adjustments and waivers together", async () => {
  await inSchool(app, tA, "INSERT INTO fee_charges (public_id, tenant_id, student_id, academic_year_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 12000)", [tA, sA, yA, hA]);
  const { rows } = await inSchool(app, tA, `
    SELECT (SELECT COALESCE(SUM(amount),0) FROM fee_charges WHERE student_id=$1 AND academic_year_id=$2)
         + (SELECT COALESCE(SUM(amount),0) FROM fee_adjustments WHERE student_id=$1 AND academic_year_id=$2) AS due`, [sA, yA]);
  // 12000 + 250.50 - 100 - 500 (waiver) = 11650.50
  assert.equal(Number(rows[0].due), 11650.5);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
