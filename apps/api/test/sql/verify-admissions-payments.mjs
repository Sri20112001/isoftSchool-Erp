// SQL checks for Phase 4: admission seats and applications, payment orders, webhook event uniqueness,
// the order-to-tenant resolver, and tenant isolation for the new tables.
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

await owner.query(`TRUNCATE payment_events, payment_orders, admission_applications, admission_seats, idempotency_keys, school_logos,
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
const one = (r) => r.rows[0].id;

const tA = one(await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoola', 'A') RETURNING id"));
const tB = one(await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoolb', 'B') RETURNING id"));
const yA = one(await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tA]));
const cA = one(await inSchool(app, tA, "INSERT INTO classes (public_id, tenant_id, name, ordinal) VALUES (gen_random_uuid(), $1, 'Class 1', 1) RETURNING id", [tA]));
const sA = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA]));
const sB = one(await inSchool(app, tB, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Ben') RETURNING id", [tB]));
const yB = one(await inSchool(app, tB, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tB]));

const order = (tenant, student, year, providerOrderId, amount = "1500.00") => inSchool(app, tenant,
  "INSERT INTO payment_orders (public_id, tenant_id, student_id, academic_year_id, provider, provider_order_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, 'mock', $4, $5) RETURNING id",
  [tenant, student, year, providerOrderId, amount]);

await check("one seat row per class and year", async () => {
  await inSchool(app, tA, "INSERT INTO admission_seats (tenant_id, academic_year_id, class_id, seats) VALUES ($1, $2, $3, 30)", [tA, yA, cA]);
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_seats (tenant_id, academic_year_id, class_id, seats) VALUES ($1, $2, $3, 10)", [tA, yA, cA]), /duplicate key|unique/);
});

await check("seats cannot be negative", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_seats (tenant_id, academic_year_id, class_id, seats) VALUES ($1, $2, $3, -1)", [tA, yA, cA]), /admission_seats_nonnegative/);
});

await check("application status is restricted", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, status) VALUES (gen_random_uuid(), $1, $2, $3, 'Ravi', 'bogus')", [tA, yA, cA]), /admission_applications_status_check/);
});

await check("admitted application must point at a student", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, status) VALUES (gen_random_uuid(), $1, $2, $3, 'Ravi', 'admitted')", [tA, yA, cA]), /admission_applications_admitted_has_student/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name, status, student_id) VALUES (gen_random_uuid(), $1, $2, $3, 'Ravi', 'applied', $4)", [tA, yA, cA, sA]), /admission_applications_admitted_has_student/);
});

await check("applicant name needs at least two characters", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO admission_applications (public_id, tenant_id, academic_year_id, class_id, applicant_name) VALUES (gen_random_uuid(), $1, $2, $3, ' A ')", [tA, yA, cA]), /admission_applications_name_required/);
});

await check("payment order amount must be positive", async () => {
  await assert.rejects(order(tA, sA, yA, "ord_zero", "0.00"), /payment_orders_amount_positive/);
});

await check("a provider order id is unique per provider", async () => {
  await order(tA, sA, yA, "ord_dup");
  await assert.rejects(order(tA, sA, yA, "ord_dup"), /payment_orders_provider_order_key|duplicate key/);
});

await check("a webhook event is stored once per provider and event id", async () => {
  const ins = () => inSchool(app, tA, "INSERT INTO payment_events (tenant_id, provider, event_id, event_type, provider_order_id) VALUES ($1, 'mock', 'evt_1', 'payment.captured', 'ord_dup') ON CONFLICT (provider, event_id) DO NOTHING", [tA]);
  assert.equal((await ins()).rowCount, 1);
  assert.equal((await ins()).rowCount, 0);
});

await check("resolver finds the school from the order, and returns nothing for an unknown order", async () => {
  const hit = await app.query("SELECT platform.resolve_payment_order_tenant('mock', 'ord_dup') AS t");
  assert.equal(String(hit.rows[0].t), String(tA));
  const miss = await app.query("SELECT platform.resolve_payment_order_tenant('mock', 'ord_nope') AS t");
  assert.equal(miss.rows[0].t, null);
});

await check("another school cannot read a payment order", async () => {
  await order(tB, sB, yB, "ord_b");
  const r = await inSchool(app, tA, "SELECT id FROM payment_orders WHERE provider_order_id = 'ord_b'");
  assert.equal(r.rowCount, 0);
});

await check("online receipts need a reference, and cash-free modes are accepted", async () => {
  await inSchool(app, tA, `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode, reference)
    VALUES (gen_random_uuid(), $1, '2026-27', 901, 'RC/2026-27/000901', 10, $2, $3, 'online', 'pay_ok')`, [tA, sA, yA]);
  await assert.rejects(inSchool(app, tA, `INSERT INTO receipts (public_id, tenant_id, academic_year, receipt_seq, receipt_no, amount, student_id, academic_year_id, mode)
    VALUES (gen_random_uuid(), $1, '2026-27', 902, 'RC/2026-27/000902', 10, $2, $3, 'online')`, [tA, sA, yA]), /receipts_/);
});

await check("the runtime role cannot change or delete webhook events", async () => {
  await assert.rejects(inSchool(app, tA, "UPDATE payment_events SET event_type = 'x'"), /permission denied/);
  await assert.rejects(inSchool(app, tA, "DELETE FROM payment_events"), /permission denied/);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`${results.length - failed.length}/${results.length} passed`);

await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
