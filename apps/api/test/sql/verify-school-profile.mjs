// SQL checks for the school profile: one row per school, isolated by RLS, writable only by its own school.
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

await owner.query(`TRUNCATE school_profiles, school_aggregates, notifications, instalments, guardian_links, organisation_memberships,
  payment_events, payment_orders, admission_applications, admission_seats, idempotency_keys, school_logos,
  receipts, receipt_counters, fee_adjustments, fee_charges, fee_plans, fee_heads, enrollments, sections, subjects, classes,
  academic_years, audit_log, entitlements, memberships, users, organisations, students, tenants RESTART IDENTITY CASCADE`);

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

await check("a school saves its profile", async () => {
  await inSchool(app, tA, "INSERT INTO school_profiles (tenant_id, address, phone, email, registration_no) VALUES ($1, '12 MG Road', '+91 44 2345 6789', 'office@a.test', 'TN/1')", [tA]);
});

await check("a second save updates the same row", async () => {
  const r = await inSchool(app, tA, "INSERT INTO school_profiles (tenant_id, address) VALUES ($1, 'New address') ON CONFLICT (tenant_id) DO UPDATE SET address = EXCLUDED.address", [tA]);
  assert.equal(r.rowCount, 1);
  const rows = await inSchool(app, tA, "SELECT address, phone FROM school_profiles");
  assert.equal(rows.rows[0].address, "New address");
  assert.equal(rows.rows[0].phone, "+91 44 2345 6789");
});

await check("another school cannot read the profile", async () => {
  const r = await inSchool(app, tB, "SELECT tenant_id FROM school_profiles");
  assert.equal(r.rowCount, 0);
});

await check("a school cannot write a profile for another school", async () => {
  await assert.rejects(inSchool(app, tB, "INSERT INTO school_profiles (tenant_id, address) VALUES ($1, 'Hijack')", [tA]), /row-level security/);
});

await check("the runtime role cannot delete a profile", async () => {
  await assert.rejects(inSchool(app, tA, "DELETE FROM school_profiles"), /permission denied/);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`${results.length - failed.length}/${results.length} passed`);
await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
