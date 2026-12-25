// SQL-level checks for Phase 3: money constraints, locking, gap-free receipt numbers, RLS.
// Needs DATABASE_URL (erp_app) and DATABASE_ADMIN_URL (erp_owner) on a test database.
import pg from "pg";
import assert from "node:assert/strict";

if (!/test/i.test(process.env.DATABASE_ADMIN_URL || "")) {
  console.error("refusing: DATABASE_ADMIN_URL must point at a test database");
  process.exit(2);
}

const owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app2 = new pg.Client({ connectionString: process.env.DATABASE_URL });
await owner.connect();
await app.connect();
await app2.connect();

await owner.query(`TRUNCATE receipts, receipt_counters, fee_charges, fee_plans, fee_heads, enrollments, sections, subjects,
  classes, academic_years, audit_log, entitlements, memberships, users, organisations, students, tenants RESTART IDENTITY CASCADE`);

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

const one = (r) => r.rows[0].id;
const yA = one(await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tA]));
const yB = one(await inSchool(app, tB, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tB]));
const sA = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA]));
const sB = one(await inSchool(app, tB, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Ben') RETURNING id", [tB]));
const hA = one(await inSchool(app, tA, "INSERT INTO fee_heads (public_id, tenant_id, code, name) VALUES (gen_random_uuid(), $1, 'TUIT', 'Tuition') RETURNING id", [tA]));
const hB = one(await inSchool(app, tB, "INSERT INTO fee_heads (public_id, tenant_id, code, name) VALUES (gen_random_uuid(), $1, 'TUIT', 'Tuition') RETURNING id", [tB]));
await inSchool(app, tA, "INSERT INTO fee_charges (public_id, tenant_id, student_id, academic_year_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 12000.00)", [tA, sA, yA, hA]);

const receipt = (tenant, student, year, seq, amount = "100.00", extra = "") =>
  inSchool(app, tenant, `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode)
    VALUES (gen_random_uuid(), $1, '2026-27', $2, $3, $4, $5, $6, 'cash' ${extra})`,
    [tenant, seq, `RC/2026-27/${String(seq).padStart(6, "0")}`, amount, student, year]);

await check("a charge must be positive", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO fee_charges (public_id, tenant_id, student_id, academic_year_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 0)", [tA, sA, yA, hA]),
    /fee_charges_amount_positive/,
  );
});

await check("a plan amount may be zero but not negative", async () => {
  const cls = one(await inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 1', 1) RETURNING id", [tA]));
  await inSchool(app, tA, "INSERT INTO fee_plans (public_id, tenant_id, academic_year_id, class_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 0)", [tA, yA, cls, hA]);
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO fee_plans (public_id, tenant_id, academic_year_id, class_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, -1)", [tA, yA, cls, hA]),
    /fee_plans_amount_nonnegative/,
  );
});

await check("a student has one charge per fee head per year", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO fee_charges (public_id, tenant_id, student_id, academic_year_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 5)", [tA, sA, yA, hA]),
    /duplicate key/,
  );
});

await check("a charge cannot point at another school's student (composite FK)", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO fee_charges (public_id, tenant_id, student_id, academic_year_id, fee_head_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, $4, 5)", [tA, sB, yA, hA]),
    /foreign key/,
  );
});

await check("a receipt must be positive and in a known mode", async () => {
  await assert.rejects(receipt(tA, sA, yA, 90, "0.00"), /receipts_amount_positive/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode) VALUES (gen_random_uuid(), $1, '2026-27', 91, 'RC/x/91', 5, $2, $3, 'crypto')", [tA, sA, yA]), /receipts_mode_check/);
});

await check("a void must carry a reason", async () => {
  await receipt(tA, sA, yA, 92, "5.00");
  await assert.rejects(
    inSchool(app, tA, "UPDATE receipts SET voided_at = now() WHERE receipt_seq = 92"),
    /receipts_void_reason_required/,
  );
});

await check("receipts cannot be deleted by the runtime role", async () => {
  await receipt(tA, sA, yA, 1);
  await assert.rejects(inSchool(app, tA, "DELETE FROM receipts WHERE receipt_seq = 1"), /permission denied/);
});

await check("an issued receipt's amount cannot be changed; only the void fields can", async () => {
  await assert.rejects(inSchool(app, tA, "UPDATE receipts SET amount = 1 WHERE receipt_seq = 1"), /permission denied/);
  const v = await inSchool(app, tA, "UPDATE receipts SET voided_at = now(), void_reason = 'entry error' WHERE receipt_seq = 1");
  assert.equal(v.rowCount, 1);
});

await check("school B cannot read school A's charges or receipts", async () => {
  const c = await inSchool(app, tB, "SELECT count(*)::int AS n FROM fee_charges");
  const r = await inSchool(app, tB, "SELECT count(*)::int AS n FROM receipts");
  assert.equal(c.rows[0].n, 0);
  assert.equal(r.rows[0].n, 0);
});

await check("receipt numbers stay gap-free when a transaction rolls back", async () => {
  // Mirrors nextReceiptSeq: upsert the counter, then roll back the receipt.
  const next = async (client, tenant) => (await inSchool(client, tenant,
    `INSERT INTO receipt_counters (tenant_id, academic_year, last_value) VALUES ($1, '2030-31', 1)
     ON CONFLICT (tenant_id, academic_year) DO UPDATE SET last_value = receipt_counters.last_value + 1
     RETURNING last_value`, [tenant])).rows[0].last_value;
  const first = await next(app, tA);
  await app.query("BEGIN");
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [String(tA)]);
  await app.query("INSERT INTO receipt_counters (tenant_id, academic_year, last_value) VALUES ($1, '2030-31', 1) ON CONFLICT (tenant_id, academic_year) DO UPDATE SET last_value = receipt_counters.last_value + 1", [tA]);
  await app.query("ROLLBACK");
  const after = await next(app, tA);
  assert.equal(Number(after), Number(first) + 1, "the rolled-back number must be reused, not skipped");
});

await check("concurrent payments serialise on the student row", async () => {
  // First transaction takes the student lock, as collectPayment does.
  await app.query("BEGIN");
  await app.query("SELECT set_config('app.tenant_id', $1, true)", [String(tA)]);
  await app.query("SELECT id FROM students WHERE id = $1 FOR UPDATE", [sA]);
  // A second payment cannot take the same lock while the first is open.
  await app2.query("BEGIN");
  await app2.query("SELECT set_config('app.tenant_id', $1, true)", [String(tA)]);
  await assert.rejects(app2.query("SELECT id FROM students WHERE id = $1 FOR UPDATE NOWAIT", [sA]), /could not obtain lock|lock_not_available/);
  await app2.query("ROLLBACK");
  await app.query("COMMIT");
});

await check("the outstanding balance is charges less live receipts", async () => {
  const { rows } = await inSchool(app, tA, `
    SELECT (SELECT COALESCE(SUM(amount),0) FROM fee_charges WHERE student_id=$1 AND academic_year_id=$2)
         - (SELECT COALESCE(SUM(amount),0) FROM receipts WHERE student_id=$1 AND academic_year_id=$2 AND voided_at IS NULL) AS due`, [sA, yA]);
  // Live receipts left at this point: seq 92 (5.00). The voided seq 1 (100.00) must not count.
  assert.equal(Number(rows[0].due), 12000 - 5, 'voided receipt excluded, live receipt counted');
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await app.end();
await app2.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
