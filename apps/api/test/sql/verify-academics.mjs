// SQL-level checks for Phase 2 tables: RLS, composite foreign keys, uniqueness and CHECK constraints.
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

await owner.query(`TRUNCATE enrollments, sections, subjects, classes, academic_years, audit_log, entitlements,
  memberships, users, organisations, receipts, receipt_counters, students, tenants RESTART IDENTITY CASCADE`);

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); }
  catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
};

// Runs one statement set as a school. Rolls back on error so the connection stays usable.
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

// Seed through the runtime role, as the application does.
const classA = (await inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 5', 5) RETURNING id", [tA])).rows[0].id;
const classB = (await inSchool(app, tB, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 5', 5) RETURNING id", [tB])).rows[0].id;
const secA = (await inSchool(app, tA, "INSERT INTO sections (public_id, tenant_id, class_id, name) VALUES (gen_random_uuid(), $1, $2, 'A') RETURNING id", [tA, classA])).rows[0].id;
const stuA = (await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA])).rows[0].id;
const stuB = (await inSchool(app, tB, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Ben') RETURNING id", [tB])).rows[0].id;
const yearA = (await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tA])).rows[0].id;
const yearB = (await inSchool(app, tB, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tB])).rows[0].id;

await check("RLS is enabled and forced on every Phase 2 table", async () => {
  const { rows } = await app.query(`
    SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
    WHERE relname IN ('academic_years','classes','sections','subjects','enrollments')`);
  assert.equal(rows.length, 5);
  for (const r of rows) assert.equal(r.relrowsecurity && r.relforcerowsecurity, true, r.relname);
});

await check("runtime role sees no Phase 2 rows without a school context", async () => {
  const { rows } = await app.query("SELECT (SELECT count(*) FROM classes)::int AS c, (SELECT count(*) FROM academic_years)::int AS y");
  assert.deepEqual(rows[0], { c: 0, y: 0 });
});

await check("school B cannot read school A's classes", async () => {
  const { rows } = await inSchool(app, tB, "SELECT name FROM classes");
  assert.deepEqual(rows.map((r) => r.name), ["Class 5"]);
  const { rows: a } = await inSchool(app, tB, "SELECT id FROM classes WHERE id = $1", [classA]);
  assert.equal(a.length, 0);
});

await check("school B cannot update school A's class", async () => {
  const r = await inSchool(app, tB, "UPDATE classes SET name = 'Hacked' WHERE id = $1", [classA]);
  assert.equal(r.rowCount, 0);
});

await check("two schools may use the same class name, one school may not", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 5', 6)", [tA]),
    /duplicate key/,
  );
});

await check("a section cannot point at another school's class (composite FK)", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO sections (public_id, tenant_id, class_id, name) VALUES (gen_random_uuid(), $1, $2, 'Z')", [tA, classB]),
    /foreign key/,
  );
});

await check("an enrolment cannot point at another school's student (composite FK)", async () => {
  await assert.rejects(
    inSchool(app, tA, `INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id, roll_no)
                       VALUES (gen_random_uuid(), $1, $2, $3, $4, 1)`, [tA, yearA, stuB, secA]),
    /foreign key/,
  );
});

await check("only one current academic year per school", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2027-28', '2027-04-01', '2028-03-31', true)", [tA]),
    /duplicate key/,
  );
  // A non-current year is fine alongside the current one.
  await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2025-26', '2025-04-01', '2026-03-31', false)", [tA]);
});

await check("academic year code must match its format", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2026/27', '2026-04-01', '2027-03-31')", [tA]),
    /check constraint/,
  );
});

await check("academic year end must be after its start", async () => {
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on) VALUES (gen_random_uuid(), $1, '2029-30', '2029-04-01', '2029-03-31')", [tA]),
    /check constraint/,
  );
});

await check("a student's status is limited to known values", async () => {
  await assert.rejects(
    inSchool(app, tA, "UPDATE students SET status = 'deleted' WHERE id = $1", [stuA]),
    /check constraint/,
  );
});

await check("one enrolment per student per year", async () => {
  await inSchool(app, tA, "INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id, roll_no) VALUES (gen_random_uuid(), $1, $2, $3, $4, 1)", [tA, yearA, stuA, secA]);
  const stu2 = (await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-2', 'Ravi') RETURNING id", [tA])).rows[0].id;
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id, roll_no) VALUES (gen_random_uuid(), $1, $2, $3, $4, 2)", [tA, yearA, stuA, secA]),
    /duplicate key/,
  );
  // Roll number is unique in the section for that year; a second student can't reuse roll 1.
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id, roll_no) VALUES (gen_random_uuid(), $1, $2, $3, $4, 1)", [tA, yearA, stu2, secA]),
    /duplicate key/,
  );
});

await check("roll numbers must be positive when set", async () => {
  // A fresh student, so the only possible failure is the CHECK constraint.
  const stu3 = (await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-3', 'Meera') RETURNING id", [tA])).rows[0].id;
  await assert.rejects(
    inSchool(app, tA, "INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id, roll_no) VALUES (gen_random_uuid(), $1, $2, $3, $4, 0)", [tA, yearA, stu3, secA]),
    /check constraint "enrollments_roll_positive"/,
  );
});

await check("school B cannot enrol a student in school A's section", async () => {
  await assert.rejects(
    inSchool(app, tB, "INSERT INTO enrollments (public_id, tenant_id, academic_year_id, student_id, section_id) VALUES (gen_random_uuid(), $1, $2, $3, $4)", [tB, yearB, stuB, secA]),
    /foreign key/,
  );
});

await check("the runtime role can use the id sequences of the new tables", async () => {
  const { rows } = await inSchool(app, tA, "INSERT INTO subjects (public_id, tenant_id, code, name) VALUES (gen_random_uuid(), $1, 'ENG', 'English') RETURNING id", [tA]);
  assert.ok(Number(rows[0].id) > 0, "sequence should issue a positive id");
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
