// HTTP integration tests for the Phase 3 exit criteria. Needs Prisma and a migrated test database.
// Not run in the sandbox: Prisma engines cannot be downloaded there.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { admin, seedTwoSchools, seedUser, teardownFixtures, closeDb } from "./helpers/db.js";
import { ROLE } from "../src/constants/permissions.js";
import { env } from "../src/config/env.js";
import { closeSessionStore } from "../src/middleware/session.js";

const PASSWORD = "correct-horse-battery-1";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
let server;
let base;
const cookies = {};
const ids = {};

const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;
async function call(method, path, { as, body, headers = {}, code = "schoola" } = {}) {
  const h = { host: host(code), ...headers };
  if (as) h.cookie = cookies[as];
  if (body !== undefined) h["content-type"] = "application/json";
  const res = await fetch(`${base}/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = res.headers.get("content-type") || "";
  const json = ct.includes("json") ? await res.json() : null;
  return { status: res.status, json, headers: res.headers, buffer: ct.includes("json") ? null : Buffer.from(await res.arrayBuffer()) };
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
  const cls = await call("POST", "/academics/classes", { as: "admin", body: { name: "Class 8", ordinal: 8 } });
  ids.classId = cls.json.id;
  const sec = await call("POST", `/academics/classes/${cls.json.id}/sections`, { as: "admin", body: { name: "A" } });
  ids.section = sec.json.id;
  const head = await call("POST", "/fees/heads", { as: "admin", body: { code: "TUIT", name: "Tuition" } });
  ids.head = head.json.id;
  const stu = await call("POST", "/students", { as: "admin", body: { studentCode: "P-1", fullName: "Pay Student" } });
  ids.student = stu.json.id;
  await call("POST", `/students/${ids.student}/enrollments`, { as: "admin", body: { academicYearId: ids.year, sectionId: ids.section, rollNo: 1 } });
  await call("POST", "/fees/plans", { as: "admin", body: { academicYearId: ids.year, classId: ids.classId, items: [{ feeHeadId: ids.head, amount: "10000" }] } });
  await call("POST", "/fees/charges/generate", { as: "admin", body: { academicYearId: ids.year } });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
  await closeSessionStore();
});

const pay = (key, body, as = "accounts") =>
  call("POST", "/fees/receipts", { as, headers: key ? { "idempotency-key": key } : {}, body });

test("a payment without an Idempotency-Key is refused", async () => {
  const r = await pay(null, { studentId: ids.student, academicYearId: ids.year, amount: "1000", mode: "cash" });
  assert.equal(r.status, 400);
});

test("a repeated request with the same key records one payment and returns the first receipt", async () => {
  const body = { studentId: ids.student, academicYearId: ids.year, amount: "1000", mode: "cash" };
  const first = await pay("double-click-0001", body);
  assert.equal(first.status, 201);
  const second = await pay("double-click-0001", body);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("idempotent-replayed"), "true");
  assert.equal(second.json.id, first.json.id);
  ids.receipt = first.json.id;
  const ledger = await call("GET", `/fees/students/${ids.student}?academicYearId=${ids.year}`, { as: "admin" });
  assert.equal(ledger.json.receipts.length, 1);
  assert.equal(ledger.json.totals.outstanding, "9000.00");
});

test("the same key with a different payment is refused", async () => {
  const r = await pay("double-click-0001", { studentId: ids.student, academicYearId: ids.year, amount: "2000", mode: "cash" });
  assert.equal(r.status, 422);
  assert.match(r.json.error.message, /different payment/);
});

test("a bank payment without a reference is refused, and a reused reference is refused", async () => {
  const none = await pay("bank-no-ref-0001", { studentId: ids.student, academicYearId: ids.year, amount: "500", mode: "bank" });
  assert.equal(none.status, 400);
  const ok = await pay("bank-utr-0001", { studentId: ids.student, academicYearId: ids.year, amount: "500", mode: "bank", reference: "UTR-42" });
  assert.equal(ok.status, 201);
  const dup = await pay("bank-utr-0002", { studentId: ids.student, academicYearId: ids.year, amount: "500", mode: "bank", reference: "UTR-42" });
  assert.equal(dup.status, 409);
});

test("the receipt PDF is served for the school", async () => {
  const r = await call("GET", `/fees/receipts/${ids.receipt}/pdf`, { as: "admin" });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  assert.equal(r.buffer.subarray(0, 4).toString(), "%PDF");
});

test("the school logo can be set, read back, and a fake image is refused", async () => {
  const bad = await call("PUT", "/school/logo", { as: "admin", body: { contentType: "image/png", dataBase64: Buffer.from("not an image").toString("base64") } });
  assert.equal(bad.status, 400);
  const denied = await call("PUT", "/school/logo", { as: "accounts", body: { contentType: "image/png", dataBase64: PNG } });
  assert.equal(denied.status, 403);
  const set = await call("PUT", "/school/logo", { as: "admin", body: { contentType: "image/png", dataBase64: PNG } });
  assert.equal(set.status, 200);
  const got = await call("GET", "/school/logo", { as: "admin" });
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.buffer.subarray(0, 4).toString("hex"), "89504e47");
});

test("an import reconciles its opening balances with the ledger", async () => {
  const rows = [{ studentCode: "OB-1", fullName: "Opening One", academicYearCode: "2026-27", openingBalance: "2500.00" }];
  const r = await call("POST", "/students/import?dryRun=false", { as: "admin", body: { rows } });
  assert.equal(r.status, 200);
  assert.equal(r.json.openingBalance.fileTotal, "2500.00");
  assert.equal(r.json.openingBalance.ledgerTotal, "2500.00");
  assert.equal(r.json.openingBalance.reconciled, true);
});

test("an opening balance cannot change once the student has payments that year", async () => {
  // First opening balance for P-1: allowed, even though P-1 already has payments.
  const first = await call("POST", "/students/import?dryRun=false", { as: "admin", body: { rows: [{ studentCode: "P-1", fullName: "Pay Student", academicYearCode: "2026-27", openingBalance: "500" }] } });
  assert.equal(first.status, 200);
  // Changing it now, with payments on the ledger, is refused.
  const changed = await call("POST", "/students/import?dryRun=false", { as: "admin", body: { rows: [{ studentCode: "P-1", fullName: "Pay Student", academicYearCode: "2026-27", openingBalance: "900" }] } });
  assert.equal(changed.status, 409);
});
