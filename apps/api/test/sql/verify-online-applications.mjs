// SQL checks for online applications: the source and email rules, and one pending application per child.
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

await owner.query(`TRUNCATE admission_applications, admission_seats, school_profiles, school_aggregates, notifications, instalments, guardian_links, organisation_memberships,
  payment_events, payment_orders, idempotency_keys, school_logos, receipts, receipt_counters, fee_adjustments, fee_charges, fee_plans, fee_heads, enrollments, sections, subjects, classes,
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
const yA = (await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tA])).rows[0].id;
const cA = (await inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 1', 1) RETURNING id", [tA])).rows[0].id;
const cA2 = (await inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 2', 2) RETURNING id", [tA])).rows[0].id;

const apply = (name, extra = {}) => inSchool(app, tA,
  `INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, date_of_birth, source, applicant_email)
   VALUES (gen_random_uuid(), $1, $2, $3, $4, '2019-06-14', COALESCE($5, 'online'), $6)`,
  [tA, yA, cA, name, extra.source ?? null, extra.email ?? null]);

await check("an online application is stored with its source", async () => {
  await apply("Asha Kumar");
  const r = await inSchool(app, tA, "SELECT source FROM admission_applications WHERE applicant_name = 'Asha Kumar'");
  assert.equal(r.rows[0].source, "online");
});

await check("the source must be walk_in or online", async () => {
  await assert.rejects(apply("Ravi Kumar", { source: "fax" }), /admission_applications_source_check/);
});

await check("an applicant email must look like an email", async () => {
  await assert.rejects(apply("Meera Iyer", { email: "x@y" }), /admission_applications_email_check/);
});

await check("a second pending application for the same child, class and year is refused, ignoring case", async () => {
  await assert.rejects(apply("asha kumar"), /admission_applications_pending_child_key|duplicate key/);
});

await check("the same child can apply to a different class", async () => {
  await inSchool(app, tA, `INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, date_of_birth, source)
    VALUES (gen_random_uuid(), $1, $2, $3, 'Asha Kumar', '2019-06-14', 'online')`, [tA, yA, cA2]);
});

await check("once an application is decided, the child can apply again", async () => {
  await inSchool(app, tA, "UPDATE admission_applications SET status = 'rejected' WHERE applicant_name = 'Asha Kumar' AND class_id = $1", [cA]);
  await inSchool(app, tA, `INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, date_of_birth, source)
    VALUES (gen_random_uuid(), $1, $2, $3, 'Asha Kumar', '2019-06-14', 'online')`, [tA, yA, cA]);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`${results.length - failed.length}/${results.length} passed`);
await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
