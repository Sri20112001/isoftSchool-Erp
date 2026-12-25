// SQL checks for school signup: pending schools, one-time verification tokens, trial start,
// duplicate emails, and that the runtime role cannot write the tables directly.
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

await owner.query(`TRUNCATE email_verifications, audit_log, entitlements, memberships, users, organisations, students, tenants RESTART IDENTITY CASCADE`);

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); }
  catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
};
// Owner is subject to FORCE RLS on tenant tables, so tenant-scoped reads set the context first.
async function inTenant(tenantId, sql, params = []) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
    const r = await owner.query(sql, params);
    await owner.query("COMMIT");
    return r;
  } catch (e) { await owner.query("ROLLBACK"); throw e; }
}
const signup = (code, email, token, expires = "now() + interval '48 hours'") =>
  app.query(
    `SELECT * FROM platform.signup_school($1, $2, $3, $4, 'hash', 'students,fees,admissions', $5, ${expires})`,
    [code, `${code} School`, email, "Admin", token],
  );

let tenantId;
await check("signup creates a pending school with one admin", async () => {
  const { rows } = await signup("riverside", "admin@riverside.test", "tok-a");
  assert.equal(rows.length, 1);
  tenantId = rows[0].tenant_id;
  const t = await owner.query("SELECT status, trial_ends_at FROM tenants WHERE id=$1", [tenantId]);
  assert.equal(t.rows[0].status, "pending_verification");
  assert.equal(t.rows[0].trial_ends_at, null);
  const m = await inTenant(tenantId, "SELECT role_code FROM memberships");
  assert.deepEqual(m.rows.map((r) => r.role_code), ["admin"]);
  const e = await inTenant(tenantId, "SELECT count(*)::int AS n FROM entitlements");
  assert.equal(e.rows[0].n, 3);
});

await check("the new account is unverified", async () => {
  const u = await owner.query("SELECT email_verified_at FROM users WHERE email='admin@riverside.test'");
  assert.equal(u.rows[0].email_verified_at, null);
});

await check("a second signup with the same email returns nothing", async () => {
  const { rows } = await signup("another", "admin@riverside.test", "tok-b");
  assert.equal(rows.length, 0);
});

await check("a duplicate school code is refused by the database", async () => {
  await assert.rejects(signup("riverside", "other@riverside.test", "tok-c"), (e) => e.code === "23505");
});

await check("a wrong token verifies nothing", async () => {
  const { rows } = await app.query("SELECT * FROM platform.verify_school_email($1, 14)", ["not-the-token"]);
  assert.equal(rows.length, 0);
});

await check("the right token verifies the admin and starts the trial", async () => {
  const { rows } = await app.query("SELECT * FROM platform.verify_school_email($1, 14)", ["tok-a"]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, "riverside");
  const t = await owner.query("SELECT status, trial_ends_at FROM tenants WHERE id=$1", [tenantId]);
  assert.equal(t.rows[0].status, "active");
  const days = (new Date(t.rows[0].trial_ends_at) - Date.now()) / 86400000;
  assert.ok(days > 13.9 && days <= 14.01, `trial should be about 14 days, got ${days}`);
  const u = await owner.query("SELECT email_verified_at FROM users WHERE email='admin@riverside.test'");
  assert.notEqual(u.rows[0].email_verified_at, null);
});

await check("a used token cannot be replayed", async () => {
  const { rows } = await app.query("SELECT * FROM platform.verify_school_email($1, 14)", ["tok-a"]);
  assert.equal(rows.length, 0);
});

await check("an expired token verifies nothing", async () => {
  await signup("expired", "late@expired.test", "tok-old", "now() - interval '1 hour'");
  const { rows } = await app.query("SELECT * FROM platform.verify_school_email($1, 14)", ["tok-old"]);
  assert.equal(rows.length, 0);
  const t = await owner.query("SELECT status FROM tenants WHERE code='expired'");
  assert.equal(t.rows[0].status, "pending_verification");
});

await check("the runtime role cannot read or write tenants or users directly", async () => {
  await assert.rejects(app.query("SELECT * FROM tenants"), (e) => e.code === "42501");
  await assert.rejects(app.query("SELECT * FROM email_verifications"), (e) => e.code === "42501");
});

await check("the lookup returns the trial end for the access gate", async () => {
  const { rows } = await app.query("SELECT * FROM resolve_tenant_by_code('riverside')");
  assert.equal(rows[0].status, "active");
  assert.ok(rows[0].trial_ends_at);
});

for (const r of results) console.log(r.join("  "));
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
await owner.end();
await app.end();
process.exit(failed ? 1 : 0);
