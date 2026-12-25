// SQL checks for the Phase 3 exit criteria: idempotency keys, school logo, bank references.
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

await owner.query(`TRUNCATE idempotency_keys, school_logos, receipts, receipt_counters, fee_adjustments, fee_charges, fee_plans, fee_heads,
  enrollments, sections, subjects, classes, academic_years, audit_log, entitlements, memberships, users, organisations, students, tenants RESTART IDENTITY CASCADE`);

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
const yA = one(await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31') RETURNING id", [tA]));
const sA = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA]));
const sA2 = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-2', 'Ravi') RETURNING id", [tA]));

const hash = "a".repeat(64);
const key = (tenant, k) => inSchool(app, tenant, "INSERT INTO idempotency_keys (tenant_id, key, scope, request_hash, response) VALUES ($1, $2, 'receipt.create', $3, '{}')", [tenant, k, hash]);

const receipt = (seq, mode, reference, extra = "") => inSchool(app, tA,
  `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode, reference ${extra ? ", voided_at, void_reason" : ""})
   VALUES (gen_random_uuid(), $1, '2026-27', $2, $3, 100, $4, $5, $6, $7 ${extra})`,
  [tA, seq, `RC/2026-27/${String(seq).padStart(6, "0")}`, sA, yA, mode, reference]);

await check("one stored result per school and key", async () => {
  await key(tA, "pay-2026-0001");
  await assert.rejects(key(tA, "pay-2026-0001"), /duplicate key/);
  await key(tB, "pay-2026-0001");
});

await check("keys must be a safe format and long enough", async () => {
  await assert.rejects(key(tA, "short"), /idempotency_keys_key_format/);
  await assert.rejects(key(tA, "has spaces here"), /idempotency_keys_key_format/);
});

await check("a stored result cannot be edited or removed by the runtime role", async () => {
  await assert.rejects(inSchool(app, tA, "UPDATE idempotency_keys SET response = '{\"amount\":\"1\"}'"), /permission denied/);
  await assert.rejects(inSchool(app, tA, "DELETE FROM idempotency_keys"), /permission denied/);
});

await check("school B cannot see school A's stored results", async () => {
  const r = await inSchool(app, tB, "SELECT count(*)::int AS n FROM idempotency_keys WHERE key = 'pay-2026-0001'");
  assert.equal(r.rows[0].n, 1, "school B's own key only");
  const all = await inSchool(app, tB, "SELECT count(*)::int AS n FROM idempotency_keys");
  assert.equal(all.rows[0].n, 1);
});

await check("a logo must be PNG or JPEG and at most 64 KB", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO school_logos (tenant_id, content_type, data) VALUES ($1, 'image/gif', '\\x00'::bytea)", [tA]), /school_logos_type_check/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO school_logos (tenant_id, content_type, data) VALUES ($1, 'image/png', ''::bytea)", [tA]), /school_logos_size_check/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO school_logos (tenant_id, content_type, data) VALUES ($1, 'image/png', decode(repeat('00', 65537), 'hex'))", [tA]), /school_logos_size_check/);
  await inSchool(app, tA, "INSERT INTO school_logos (tenant_id, content_type, data) VALUES ($1, 'image/png', decode('89504e47', 'hex'))", [tA]);
});

await check("a school's logo is replaced, not added to", async () => {
  await inSchool(app, tA, "UPDATE school_logos SET content_type = 'image/jpeg', data = decode('ffd8ff', 'hex') WHERE tenant_id = $1", [tA]);
  const r = await inSchool(app, tA, "SELECT count(*)::int AS n FROM school_logos");
  assert.equal(r.rows[0].n, 1);
});

await check("school B cannot read or replace school A's logo", async () => {
  const r = await inSchool(app, tB, "SELECT count(*)::int AS n FROM school_logos");
  assert.equal(r.rows[0].n, 0);
  const u = await inSchool(app, tB, "UPDATE school_logos SET content_type = 'image/png' WHERE tenant_id = $1", [tA]);
  assert.equal(u.rowCount, 0);
});

await check("a non-cash receipt needs a reference", async () => {
  await assert.rejects(receipt(1, "bank", null), /receipts_reference_for_non_cash/);
  await receipt(2, "cash", null);
});

await check("a bank reference can be recorded once per school while live", async () => {
  await receipt(3, "bank", "UTR-111");
  await assert.rejects(receipt(4, "upi", "UTR-111"), /receipts_tenant_id_reference_live_key/);
});

await check("a voided receipt releases its reference for reuse", async () => {
  await inSchool(app, tA, "UPDATE receipts SET voided_at = now(), void_reason = 'bounced' WHERE receipt_seq = 3");
  await receipt(6, "bank", "UTR-111");
});

await check("the same reference may exist in another school", async () => {
  const sB = one(await inSchool(app, tB, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Ben') RETURNING id", [tB]));
  const yB = one(await inSchool(app, tB, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31') RETURNING id", [tB]));
  await inSchool(app, tB, `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode, reference)
    VALUES (gen_random_uuid(), $1, '2026-27', 1, 'RC/B/1', 100, $2, $3, 'bank', 'UTR-111')`, [tB, sB, yB]);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
