// SQL checks for Phase 5: guardian links, instalments, the notification outbox and its claim, school
// aggregates, and the group summary. Needs DATABASE_URL (erp_app) and DATABASE_ADMIN_URL (erp_owner).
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

await owner.query(`TRUNCATE school_aggregates, notifications, instalments, guardian_links, organisation_memberships,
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
const one = (r) => r.rows[0].id;

const org = one(await owner.query("INSERT INTO organisations (public_id, code, name) VALUES (gen_random_uuid(), 'trust-x', 'Trust X') RETURNING id"));
const tA = one(await owner.query("INSERT INTO tenants (public_id, code, name, organisation_id) VALUES (gen_random_uuid(), 'schoola', 'A', $1) RETURNING id", [org]));
const tB = one(await owner.query("INSERT INTO tenants (public_id, code, name, organisation_id) VALUES (gen_random_uuid(), 'schoolb', 'B', $1) RETURNING id", [org]));
const tC = one(await owner.query("INSERT INTO tenants (public_id, code, name) VALUES (gen_random_uuid(), 'schoolc', 'C') RETURNING id"));
const member = one(await owner.query("INSERT INTO users (public_id, email, full_name) VALUES (gen_random_uuid(), 'owner@trust.test', 'Owner') RETURNING id"));
const outsider = one(await owner.query("INSERT INTO users (public_id, email, full_name) VALUES (gen_random_uuid(), 'nobody@else.test', 'Nobody') RETURNING id"));
const parent = one(await owner.query("INSERT INTO users (public_id, email, full_name) VALUES (gen_random_uuid(), 'parent@a.test', 'Parent') RETURNING id"));
await owner.query("INSERT INTO organisation_memberships (organisation_id, user_id, role) VALUES ($1, $2, 'owner')", [org, member]);

const yA = one(await inSchool(app, tA, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tA]));
const sA = one(await inSchool(app, tA, "INSERT INTO students (public_id, tenant_id, student_code, full_name) VALUES (gen_random_uuid(), $1, 'S-1', 'Asha') RETURNING id", [tA]));
const yB = one(await inSchool(app, tB, "INSERT INTO academic_years (public_id, tenant_id, code, starts_on, ends_on, is_current) VALUES (gen_random_uuid(), $1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id", [tB]));

await check("a parent is linked to a student once", async () => {
  await inSchool(app, tA, "INSERT INTO guardian_links (tenant_id, user_id, student_id) VALUES ($1, $2, $3)", [tA, parent, sA]);
  await assert.rejects(inSchool(app, tA, "INSERT INTO guardian_links (tenant_id, user_id, student_id) VALUES ($1, $2, $3)", [tA, parent, sA]), /guardian_links_unique|duplicate key/);
});

await check("a guardian link cannot point at another school's student", async () => {
  await assert.rejects(inSchool(app, tB, "INSERT INTO guardian_links (tenant_id, user_id, student_id) VALUES ($1, $2, $3)", [tB, parent, sA]), /foreign key/);
});

await check("instalments need a positive sequence and amount", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO instalments (tenant_id, student_id, academic_year_id, seq, due_on, amount) VALUES ($1, $2, $3, 0, '2027-01-10', 10)", [tA, sA, yA]), /instalments_seq_positive/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO instalments (tenant_id, student_id, academic_year_id, seq, due_on, amount) VALUES ($1, $2, $3, 1, '2027-01-10', 0)", [tA, sA, yA]), /instalments_amount_positive/);
});

await check("instalments are visible only to their own school", async () => {
  await inSchool(app, tA, "INSERT INTO instalments (tenant_id, student_id, academic_year_id, seq, due_on, amount) VALUES ($1, $2, $3, 1, '2027-01-10', 500)", [tA, sA, yA]);
  const own = await inSchool(app, tA, "SELECT id FROM instalments");
  assert.equal(own.rowCount, 1);
  const other = await inSchool(app, tB, "SELECT id FROM instalments");
  assert.equal(other.rowCount, 0);
});

await check("the outbox accepts only known channels and consistent sent state", async () => {
  await assert.rejects(inSchool(app, tA, "INSERT INTO notifications (tenant_id, channel, recipient, template) VALUES ($1, 'sms', '+911234567890', 'receipt.created')", [tA]), /notifications_channel_check/);
  await assert.rejects(inSchool(app, tA, "INSERT INTO notifications (tenant_id, channel, recipient, template, status) VALUES ($1, 'email', 'p@a.test', 'receipt.created', 'sent')", [tA]), /notifications_sent_consistent/);
});

await check("a worker claims a school's queued messages, and no other school's", async () => {
  await inSchool(app, tA, "INSERT INTO notifications (tenant_id, channel, recipient, template, payload) VALUES ($1, 'email', 'parent@a.test', 'receipt.created', '{\"schoolName\":\"A\"}')", [tA]);
  const mine = await inSchool(app, tA, "SELECT id FROM notifications WHERE status = 'queued' AND channel = 'email' AND next_attempt_at <= now() FOR UPDATE SKIP LOCKED");
  assert.equal(mine.rowCount, 1);
  const theirs = await inSchool(app, tB, "SELECT id FROM notifications WHERE status = 'queued' FOR UPDATE SKIP LOCKED");
  assert.equal(theirs.rowCount, 0);
});

await check("the runtime role cannot delete messages or links", async () => {
  await assert.rejects(inSchool(app, tA, "DELETE FROM notifications"), /permission denied/);
  await assert.rejects(inSchool(app, tA, "UPDATE guardian_links SET student_id = student_id"), /permission denied/);
});

await check("a portal payment can be marked expired", async () => {
  const order = one(await inSchool(app, tA, "INSERT INTO payment_orders (public_id, tenant_id, student_id, academic_year_id, provider, provider_order_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, 'mock', 'ord_exp', 100) RETURNING id", [tA, sA, yA]));
  const r = await inSchool(app, tA, "UPDATE payment_orders SET status = 'expired', settled_at = now() WHERE id = $1", [order]);
  assert.equal(r.rowCount, 1);
});

await check("group totals equal the sum of the member schools", async () => {
  await inSchool(app, tA, "INSERT INTO school_aggregates (tenant_id, organisation_id, collections, outstanding, admitted_count, refreshed_at) VALUES ($1, $2, 1000.00, 250.00, 3, now())", [tA, org]);
  await inSchool(app, tB, "INSERT INTO school_aggregates (tenant_id, organisation_id, collections, outstanding, admitted_count, refreshed_at) VALUES ($1, $2, 500.00, 0.00, 1, now())", [tB, org]);
  const r = await app.query("SELECT * FROM platform.group_summary($1, 'trust-x')", [member]);
  assert.equal(r.rowCount, 1);
  assert.equal(Number(r.rows[0].schools), 2);
  assert.equal(r.rows[0].collections, "1500.00");
  assert.equal(r.rows[0].outstanding, "250.00");
  assert.equal(Number(r.rows[0].admitted), 4);
});

await check("a user who is not an owner of the group gets nothing back", async () => {
  const r = await app.query("SELECT * FROM platform.group_summary($1, 'trust-x')", [outsider]);
  assert.equal(r.rowCount, 0);
});

await check("a school's aggregate row is hidden from other schools", async () => {
  const r = await inSchool(app, tC, "SELECT tenant_id FROM school_aggregates");
  assert.equal(r.rowCount, 0);
});

await check("the runtime role cannot change organisation membership", async () => {
  await assert.rejects(app.query("INSERT INTO organisation_memberships (organisation_id, user_id, role) VALUES ($1, $2, 'owner')", [org, outsider]), /permission denied/);
});

const failed = results.filter((r) => r[0] === "FAIL");
for (const r of results) console.log(r.join("  "));
console.log(`${results.length - failed.length}/${results.length} passed`);

await app.end();
await owner.end();
process.exit(failed.length ? 1 : 0);
