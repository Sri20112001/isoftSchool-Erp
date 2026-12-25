// HTTP integration tests for Phase 2. Needs Prisma and a migrated test database (npm run api:test).
// Not run in the sandbox: Prisma engines cannot be downloaded there.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { admin, seedTwoSchools, seedUser, teardownFixtures, closeDb } from "./helpers/db.js";
import { ROLE } from "../src/constants/permissions.js";
import { env } from "../src/config/env.js";
import { closeSessionStore } from "../src/middleware/session.js";

const PASSWORD = "correct-horse-battery-1";
let server;
let base;
let adminCookie;
let viewerCookie;
let outsiderCookie;

const tenantId = async (code) => (await admin.tenant.findUnique({ where: { code } })).id;
const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;

async function call(method, path, { code, cookie, body } = {}) {
  const headers = { host: host(code) };
  if (cookie) headers.cookie = cookie;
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
  await seedUser("admin@example.test", [{ tenantId: await tenantId("schoola"), role: ROLE.ADMIN }], PASSWORD);
  await seedUser("viewer@example.test", [{ tenantId: await tenantId("schoola"), role: ROLE.VIEWER }], PASSWORD);
  await seedUser("outsider@example.test", [{ tenantId: await tenantId("schoolb"), role: ROLE.ADMIN }], PASSWORD);
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  adminCookie = await login("admin@example.test", "schoola");
  viewerCookie = await login("viewer@example.test", "schoola");
  outsiderCookie = await login("outsider@example.test", "schoolb");
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
  await closeSessionStore();
});

test("admin creates an academic year and a later one takes over as current", async () => {
  const first = await call("POST", "/academics/years", {
    code: "2026-27", cookie: adminCookie, body: { code: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31", isCurrent: true },
  });
  assert.equal(first.status, 201);
  const second = await call("POST", "/academics/years", {
    code: "2027-28", cookie: adminCookie, body: { code: "2027-28", startsOn: "2027-04-01", endsOn: "2028-03-31", isCurrent: true },
  });
  assert.equal(second.status, 201);
  const list = await call("GET", "/academics/years", { code: "schoola", cookie: adminCookie });
  const current = list.json.items.filter((y) => y.isCurrent).map((y) => y.code);
  assert.deepEqual(current, ["2027-28"]);
});

test("a viewer can read academics but cannot create them", async () => {
  const read = await call("GET", "/academics/classes", { code: "schoola", cookie: viewerCookie });
  assert.equal(read.status, 200);
  const write = await call("POST", "/academics/classes", { code: "schoola", cookie: viewerCookie, body: { name: "Class 1", ordinal: 1 } });
  assert.equal(write.status, 403);
});

test("class, section and subject are created and listed with their public ids", async () => {
  const cls = await call("POST", "/academics/classes", { code: "schoola", cookie: adminCookie, body: { name: "Class 5", ordinal: 5 } });
  assert.equal(cls.status, 201);
  assert.match(cls.json.id, /^[0-9a-f-]{36}$/);
  const sec = await call("POST", `/academics/classes/${cls.json.id}/sections`, { code: "schoola", cookie: adminCookie, body: { name: "A" } });
  assert.equal(sec.status, 201);
  const subj = await call("POST", "/academics/subjects", { code: "schoola", cookie: adminCookie, body: { code: "eng", name: "English" } });
  assert.equal(subj.json.code, "ENG");
  const list = await call("GET", "/academics/classes", { code: "schoola", cookie: adminCookie });
  assert.deepEqual(list.json.items[0].sections.map((s) => s.name), ["A"]);
});

test("student is created, enrolled and shown with that enrolment", async () => {
  const s = await call("POST", "/students", {
    code: "schoola", cookie: adminCookie, body: { studentCode: "ST-100", fullName: "Asha Kumar", guardianPhone: "+91 98765 43210" },
  });
  assert.equal(s.status, 201);
  const classes = (await call("GET", "/academics/classes", { code: "schoola", cookie: adminCookie })).json.items;
  const years = (await call("GET", "/academics/years", { code: "schoola", cookie: adminCookie })).json.items;
  const current = years.find((y) => y.isCurrent);
  const e = await call("POST", `/students/${s.json.id}/enrollments`, {
    code: "schoola", cookie: adminCookie,
    body: { academicYearId: current.id, sectionId: classes[0].sections[0].id, rollNo: 1 },
  });
  assert.equal(e.status, 201);
  const got = await call("GET", `/students/${s.json.id}`, { code: "schoola", cookie: adminCookie });
  assert.equal(got.json.enrollments[0].className, "Class 5");
});

test("a student who has left cannot be enrolled", async () => {
  const s = await call("POST", "/students", { code: "schoola", cookie: adminCookie, body: { studentCode: "ST-101", fullName: "Ravi" } });
  await call("PATCH", `/students/${s.json.id}`, { code: "schoola", cookie: adminCookie, body: { status: "left" } });
  const years = (await call("GET", "/academics/years", { code: "schoola", cookie: adminCookie })).json.items;
  const classes = (await call("GET", "/academics/classes", { code: "schoola", cookie: adminCookie })).json.items;
  const e = await call("POST", `/students/${s.json.id}/enrollments`, {
    code: "schoola", cookie: adminCookie,
    body: { academicYearId: years[0].id, sectionId: classes[0].sections[0].id },
  });
  assert.equal(e.status, 422);
});

test("import defaults to a dry run and writes nothing", async () => {
  const before = await call("GET", "/students?pageSize=100", { code: "schoola", cookie: adminCookie });
  const rows = [
    { studentCode: "IMP-1", fullName: "Priya", academicYearCode: "2027-28", className: "Class 5", sectionName: "A", rollNo: 2 },
    { studentCode: "IMP-2", fullName: "Dev", academicYearCode: "2027-28", className: "Class 5", sectionName: "A", rollNo: 3 },
  ];
  const r = await call("POST", "/students/import", { code: "schoola", cookie: adminCookie, body: { rows } });
  assert.equal(r.status, 200);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.students.created, 2);
  const after = await call("GET", "/students?pageSize=100", { code: "schoola", cookie: adminCookie });
  assert.equal(after.json.total, before.json.total);
});

test("import with a bad row is refused as a whole, naming the row", async () => {
  const rows = [
    { studentCode: "BAD-1", fullName: "Ok" },
    { studentCode: "BAD-2", fullName: "No class", academicYearCode: "2027-28", className: "Class 99", sectionName: "A" },
  ];
  const r = await call("POST", "/students/import?dryRun=false", { code: "schoola", cookie: adminCookie, body: { rows } });
  assert.equal(r.status, 422);
  assert.match(r.json.error.message, /^Row 2: unknown class Class 99/);
  const check = await call("GET", "/students?q=BAD-", { code: "schoola", cookie: adminCookie });
  assert.equal(check.json.total, 0, "no row from a refused file should be saved");
});

test("a committed import creates students and is repeatable without duplicating them", async () => {
  const rows = [{ studentCode: "IMP-9", fullName: "Meera", academicYearCode: "2027-28", className: "Class 5", sectionName: "A", rollNo: 9 }];
  const first = await call("POST", "/students/import?dryRun=false", { code: "schoola", cookie: adminCookie, body: { rows } });
  assert.equal(first.status, 200);
  assert.equal(first.json.students.created, 1);
  const again = await call("POST", "/students/import?dryRun=false", { code: "schoola", cookie: adminCookie, body: { rows } });
  assert.equal(again.json.students.created, 0);
  assert.equal(again.json.students.updated, 1);
});

test("a school admin cannot see another school's student", async () => {
  const s = await call("POST", "/students", { code: "schoola", cookie: adminCookie, body: { studentCode: "PRIVATE-1", fullName: "A-only" } });
  const r = await call("GET", `/students/${s.json.id}`, { code: "schoolb", cookie: outsiderCookie });
  assert.equal(r.status, 404);
});

test("a malformed public id is a clean 404, not a server error", async () => {
  const r = await call("GET", "/students/not-a-uuid", { code: "schoola", cookie: adminCookie });
  assert.equal(r.status, 404);
});

test("a duplicate student code is a 409, not a 500", async () => {
  const r = await call("POST", "/students", { code: "schoola", cookie: adminCookie, body: { studentCode: "ST-100", fullName: "Again" } });
  assert.equal(r.status, 409);
});
