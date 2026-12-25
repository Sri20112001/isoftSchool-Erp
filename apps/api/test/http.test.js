import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { seedTwoSchools, teardownFixtures, closeDb } from "./helpers/db.js";
import { env } from "../src/config/env.js";

let server;
let base;

before(async () => {
  await seedTwoSchools();
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await teardownFixtures();
  await closeDb();
});

const host = (code) => `${code}.${env.PLATFORM_BASE_DOMAIN}`;

test("health responds without a school", async () => {
  const res = await fetch(`${base}/api/v1/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok" });
});

test("whoami resolves the school from the host name", async () => {
  const res = await fetch(`${base}/api/v1/whoami`, { headers: { host: host("schoola") } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.school.code, "schoola");
  assert.equal(typeof body.school.id, "string", "ids are serialised as strings");
});

test("an unknown school returns 404", async () => {
  const res = await fetch(`${base}/api/v1/whoami`, { headers: { host: host("nosuchschool") } });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, "TENANT_NOT_FOUND");
});

test("malformed JSON returns 400, not 500", async () => {
  const res = await fetch(`${base}/api/v1/whoami`, {
    method: "POST",
    headers: { "content-type": "application/json", host: host("schoola") },
    body: "{not json",
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "BAD_REQUEST");
});

test("an oversized body returns 413", async () => {
  const res = await fetch(`${base}/api/v1/whoami`, {
    method: "POST",
    headers: { "content-type": "application/json", host: host("schoola") },
    body: JSON.stringify({ blob: "x".repeat(200_000) }),
  });
  assert.equal(res.status, 413);
});
