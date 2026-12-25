// HTTP integration tests for Phase 3 (fees). Needs Prisma and a migrated test database.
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
let cookies = {};
const ids = {};

const tenantId = async (code) => (await admin.tenant.findUnique({ where: { code } })).id;
const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;

async function call(method, path, { code = "schoola", as, body } = {}) {
  const headers = { host: host(code) };
  if (as) headers.cookie = cookies[as];
  // Payments need an Idempotency-Key (Phase 3). Each test call gets its own key.
  if (method === "POST" && path === "/fees/receipts") headers["idempotency-key"] = `test-${randomUUID()}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  return { status: res.status, json };
}

async function login(email, code) {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { host: host(code), "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

before(async () => {
  await seedTwoSchools();
  const a = await tenantId("schoola");
  await seedUser("admin@example.test", [{ tenantId: a, role: ROLE.ADMIN }], PASSWORD);
  await seedUser("accounts@example.test", [{ tenantId: a, role: ROLE.ACCOUNTS }], PASSWORD);
  await seedUser("viewer@example.test", [{ tenantId: a, role: ROLE.VIEWER }], PASSWORD);
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  cookies.admin = await login("admin@example.test", "schoola");
  cookies.accounts = await login("accounts@example.test", "schoola");
  cookies.viewer = await login("viewer@example.test", "schoola");

  // Shared setup: a year, a class with a section, one active student, and a fee plan of 12,000.
  const year = await call("POST", "/academics/years", { as: "admin", body: { code: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31", isCurrent: true } });
  ids.year = year.json.id;
  const cls = await call("POST", "/academics/classes", { as: "admin", body: { name: "Class 6", ordinal: 6 } });
  const sec = await call("POST", `/academics/classes/${cls.json.id}/sections`, { as: "admin", body: { name: "A" } });
  ids.classId = cls.json.id;
  const head = await call("POST", "/fees/heads", { as: "admin", body: { code: "TUIT", name: "Tuition" } });
  ids.head = head.json.id;
  const stu = await call("POST", "/students", { as: "admin", body: { studentCode: "F-1", fullName: "Fee Student" } });
  ids.student = stu.json.id;
  await call("POST", `/students/${ids.student}/enrollments`, { as: "admin", body: { academicYearId: ids.year, sectionId: sec.json.id, rollNo: 1 } });
  await call("POST", "/fees/plans", { as: "admin", body: { academicYearId: ids.year, classId: ids.classId, items: [{ feeHeadId: ids.head, amount: "12000" }] } });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
  await closeSessionStore();
});

test("generating charges twice creates them once", async () => {
  const first = await call("POST", "/fees/charges/generate", { as: "admin", body: { academicYearId: ids.year } });
  assert.equal(first.status, 200);
  assert.equal(first.json.created, 1);
  const again = await call("POST", "/fees/charges/generate", { as: "admin", body: { academicYearId: ids.year } });
  assert.equal(again.json.created, 0);
  const ledger = await call("GET", `/fees/students/${ids.student}?academicYearId=${ids.year}`, { as: "admin" });
  assert.equal(ledger.json.totals.charged, "12000.00");
  assert.equal(ledger.json.totals.outstanding, "12000.00");
});

test("a plan cannot list the same fee head twice", async () => {
  const r = await call("POST", "/fees/plans", { as: "admin", body: { academicYearId: ids.year, classId: ids.classId, items: [{ feeHeadId: ids.head, amount: "1" }, { feeHeadId: ids.head, amount: "2" }] } });
  assert.equal(r.status, 400);
});

test("a viewer cannot collect money", async () => {
  const r = await call("POST", "/fees/receipts", { as: "viewer", body: { studentId: ids.student, academicYearId: ids.year, amount: "100", mode: "cash" } });
  assert.equal(r.status, 403);
});

test("accounts collects a payment and gets a sequential receipt number", async () => {
  const r = await call("POST", "/fees/receipts", { as: "accounts", body: { studentId: ids.student, academicYearId: ids.year, amount: "5000", mode: "cash" } });
  assert.equal(r.status, 201);
  assert.equal(r.json.receiptNo, "RC/2026-27/000001");
  assert.equal(r.json.amount, "5000.00");
  ids.receipt = r.json.id;
});

test("a payment larger than the outstanding balance is refused", async () => {
  const r = await call("POST", "/fees/receipts", { as: "accounts", body: { studentId: ids.student, academicYearId: ids.year, amount: "8000", mode: "bank" } });
  assert.equal(r.status, 422);
  assert.match(r.json.error.message, /7000\.00/);
});

test("accounts cannot void a receipt; admin can, once", async () => {
  const denied = await call("POST", `/fees/receipts/${ids.receipt}/void`, { as: "accounts", body: { reason: "wrong student" } });
  assert.equal(denied.status, 403);
  const voided = await call("POST", `/fees/receipts/${ids.receipt}/void`, { as: "admin", body: { reason: "wrong student" } });
  assert.equal(voided.status, 200);
  const twice = await call("POST", `/fees/receipts/${ids.receipt}/void`, { as: "admin", body: { reason: "again" } });
  assert.equal(twice.status, 409);
});

test("voiding a receipt puts its amount back on the balance", async () => {
  const ledger = await call("GET", `/fees/students/${ids.student}?academicYearId=${ids.year}`, { as: "admin" });
  assert.equal(ledger.json.totals.outstanding, "12000.00");
  assert.equal(ledger.json.receipts[0].voidReason, "wrong student");
});

test("two payments racing for the same balance: exactly one succeeds", async () => {
  const body = { studentId: ids.student, academicYearId: ids.year, amount: "12000", mode: "upi" };
  const [x, y] = await Promise.all([
    call("POST", "/fees/receipts", { as: "accounts", body }),
    call("POST", "/fees/receipts", { as: "accounts", body }),
  ]);
  const statuses = [x.status, y.status].sort();
  assert.deepEqual(statuses, [201, 422]);
  const ledger = await call("GET", `/fees/students/${ids.student}?academicYearId=${ids.year}`, { as: "admin" });
  assert.equal(ledger.json.totals.outstanding, "0.00");
});

test("a fully paid student cannot be charged a second payment", async () => {
  const r = await call("POST", "/fees/receipts", { as: "accounts", body: { studentId: ids.student, academicYearId: ids.year, amount: "1", mode: "cash" } });
  assert.equal(r.status, 422);
  assert.match(r.json.error.message, /Nothing is outstanding/);
});
