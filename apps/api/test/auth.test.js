import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { seedTwoSchools, seedUser, teardownFixtures, closeDb } from "./helpers/db.js";
import { ROLE } from "../src/constants/permissions.js";
import { env } from "../src/config/env.js";
import { closeSessionStore } from "../src/middleware/session.js";

const PASSWORD = "correct-horse-battery-1";
let server;
let base;

before(async () => {
  await seedTwoSchools();
  await seedUser("viewer@example.test", [{ tenantId: (await getTenantId("schoola")), role: ROLE.VIEWER }], PASSWORD);
  await seedUser("outsider@example.test", [{ tenantId: (await getTenantId("schoolb")), role: ROLE.ADMIN }], PASSWORD);
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
  await closeSessionStore();
});

async function getTenantId(code) {
  const { admin } = await import("./helpers/db.js");
  return (await admin.tenant.findUnique({ where: { code } })).id;
}

const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;

function post(path, { code, body, cookie, contentType = "application/json" }) {
  return fetch(`${base}/api/v1${path}`, {
    method: "POST",
    headers: {
      host: host(code),
      "content-type": contentType,
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? "{}" : JSON.stringify(body),
  });
}

function get(path, { code, cookie }) {
  return fetch(`${base}/api/v1${path}`, {
    headers: { host: host(code), ...(cookie ? { cookie } : {}) },
  });
}

const cookieFrom = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

test("wrong password returns 401 with a generic message", async () => {
  const res = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: "nope" } });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.message, "Invalid email or password");
});

test("an unknown email returns the same response as a wrong password", async () => {
  const res = await post("/auth/login", { code: "schoola", body: { email: "ghost@example.test", password: "nope" } });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.message, "Invalid email or password");
});

test("valid credentials for a school the user belongs to set a session cookie", async () => {
  const res = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: PASSWORD } });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie") || "";
  assert.match(setCookie, /isoft\.sid=/);
  assert.match(setCookie, /HttpOnly/i);
});

test("valid credentials are refused for a school the user does not belong to", async () => {
  const res = await post("/auth/login", { code: "schoolb", body: { email: "viewer@example.test", password: PASSWORD } });
  assert.equal(res.status, 401);
});

test("a permission-protected route returns the user's school role with a session", async () => {
  const login = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: PASSWORD } });
  const res = await get("/school", { code: "schoola", cookie: cookieFrom(login) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).role, ROLE.VIEWER);
});

test("the same session on a school the user does not belong to is forbidden", async () => {
  const login = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: PASSWORD } });
  const res = await get("/school", { code: "schoolb", cookie: cookieFrom(login) });
  assert.equal(res.status, 403);
});

test("a protected route without a session returns 401", async () => {
  const res = await get("/school", { code: "schoola" });
  assert.equal(res.status, 401);
});

test("a state-changing request that is not JSON is refused as CSRF", async () => {
  const res = await post("/auth/logout", {
    code: "schoola",
    contentType: "text/plain",
    body: undefined,
  });
  assert.equal(res.status, 415);
});

test("logout ends the session", async () => {
  const login = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: PASSWORD } });
  const cookie = cookieFrom(login);
  const out = await post("/auth/logout", { code: "schoola", cookie });
  assert.equal(out.status, 200);
  const after = await get("/school", { code: "schoola", cookie });
  assert.equal(after.status, 401);
});

test("me lists the user's schools from any school host", async () => {
  const login = await post("/auth/login", { code: "schoola", body: { email: "viewer@example.test", password: PASSWORD } });
  const res = await get("/auth/me", { code: "schoola", cookie: cookieFrom(login) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user.email, "viewer@example.test");
  assert.deepEqual(body.schools.map((s) => s.code), ["schoola"]);
});
