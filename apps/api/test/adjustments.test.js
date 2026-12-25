// HTTP integration tests for adjustments and waivers. Needs Prisma and a migrated test database.
// Not run in the sandbox: Prisma engines cannot be downloaded there.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { admin, seedTwoSchools, seedUser, teardownFixtures, closeDb } from "./helpers/db.js";
import { ROLE } from "../src/constants/permissions.js";
import { env } from "../src/config/env.js";
import { closeSessionStore } from "../src/middleware/session.js";

const PASSWORD = "correct-horse-battery-1";
let server;
let base;
const cookies = {};
const ids = {};

const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;
async function call(method, path, { as, body } = {}) {
  const headers = { host: host("schoola") };
  if (as) headers.cookie = cookies[as];
  // Payments need an Idempotency-Key (Phase 3). Each test call gets its own key.
  if (method === "POST" && path === "/fees/receipts") headers["idempotency-key"] = `test-${randomUUID()}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  return { status: res.status, json };
}
async function login(email) {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { host: host("schoola"), "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

before(async () => {
  await seedTwoSchools();
  const a = (await admin.tenant.findUnique({ where: { code: "schoola" } })).id;
  await seedUser("admin@example.test", [{ tenantId: a, role: ROLE.ADMIN }], PASSWORD);
  await seedUser("accounts@example.test", [{ tenantId: a, role: ROLE.ACCOUNTS }], PASSWORD);
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  cookies.admin = await login("admin@example.test");
  cookies.accounts = await login("accounts@example.test");

  const year = await call("POST", "/academics/years", { as: "admin", body: { code: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31", isCurrent: true } });
  ids.year = year.json.id;
  const cls = await call("POST", "/academics/classes", { as: "admin", body: { name: "Class 7", ordinal: 7 } });
  const sec = await call("POST", `/academics/classes/${cls.json.id}/sections`, { as: "admin", body: { name: "A" } });
  const head = await call("POST", "/fees/heads", { as: "admin", body: { code: "TUIT", name: "Tuition" } });
  ids.head = head.json.id;
  const stu = await call("POST", "/students", { as: "admin", body: { studentCode: "W-1", fullName: "Waiver Student" } });
  ids.student = stu.json.id;
  await call("POST", `/students/${ids.student}/enrollments`, { as: "admin", body: { academicYearId: ids.year, sectionId: sec.json.id, rollNo: 1 } });
  await call("POST", "/fees/plans", { as: "admin", body: { academicYearId: ids.year, classId: cls.json.id, items: [{ feeHeadId: ids.head, amount: "12000" }] } });
  await call("POST", "/fees/charges/generate", { as: "admin", body: { academicYearId: ids.year } });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
  await closeSessionStore();
});

const ledger = () => call("GET", `/fees/students/${ids.student}?academicYearId=${ids.year}`, { as: "admin" });

test("accounts cannot waive or adjust fees", async () => {
  const w = await call("POST", `/fees/students/${ids.student}/waivers`, { as: "accounts", body: { academicYearId: ids.year, feeHeadId: ids.head, amount: "100", reason: "Scholarship" } });
  assert.equal(w.status, 403);
  const a = await call("POST", `/fees/students/${ids.student}/adjustments`, { as: "accounts", body: { academicYearId: ids.year, feeHeadId: ids.head, amount: "-100", reason: "Fix" } });
  assert.equal(a.status, 403);
});

test("a 50% scholarship waiver reduces the balance", async () => {
  const r = await call("POST", `/fees/students/${ids.student}/waivers`, { as: "admin", body: { academicYearId: ids.year, feeHeadId: ids.head, amount: "6000", reason: "Merit scholarship 50%" } });
  assert.equal(r.status, 201);
  assert.equal(r.json.amount, "-6000.00");
  const l = await ledger();
  assert.equal(l.json.totals.outstanding, "6000.00");
  assert.equal(l.json.totals.waived, "6000.00");
});

test("a waiver larger than what is still owed is refused", async () => {
  const r = await call("POST", `/fees/students/${ids.student}/waivers`, { as: "admin", body: { academicYearId: ids.year, feeHeadId: ids.head, amount: "7000", reason: "Too much" } });
  assert.equal(r.status, 422);
  assert.match(r.json.error.message, /below zero/);
});

test("an adjustment that corrects a charge upwards is recorded and shown", async () => {
  const r = await call("POST", `/fees/students/${ids.student}/adjustments`, { as: "admin", body: { academicYearId: ids.year, feeHeadId: ids.head, amount: "500", reason: "Late admission fee" } });
  assert.equal(r.status, 201);
  const l = await ledger();
  assert.equal(l.json.totals.outstanding, "6500.00");
  assert.equal(l.json.totals.adjustments, "500.00");
});

test("an entry against a fee head the student is not charged is refused", async () => {
  const other = await call("POST", "/fees/heads", { as: "admin", body: { code: "LAB", name: "Lab" } });
  const r = await call("POST", `/fees/students/${ids.student}/adjustments`, { as: "admin", body: { academicYearId: ids.year, feeHeadId: other.json.id, amount: "-10", reason: "Lab fix" } });
  assert.equal(r.status, 422);
});

test("a payment cannot exceed the balance after a waiver", async () => {
  const r = await call("POST", "/fees/receipts", { as: "accounts", body: { studentId: ids.student, academicYearId: ids.year, amount: "6600", mode: "cash" } });
  assert.equal(r.status, 422);
  const ok = await call("POST", "/fees/receipts", { as: "accounts", body: { studentId: ids.student, academicYearId: ids.year, amount: "6500", mode: "cash" } });
  assert.equal(ok.status, 201);
});
