import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const envModule = fileURLToPath(new URL("../src/config/env.js", import.meta.url));

function bootWith(overrides) {
  const base = {
    PATH: process.env.PATH,
    APP_ORIGIN: "http://localhost:5173",
    PLATFORM_BASE_DOMAIN: "erp.localhost",
    DATABASE_URL: "postgresql://u:p@localhost:5432/x",
    SESSION_SECRET: "a".repeat(40),
    ENCRYPTION_KEY: "ab".repeat(32),
  };
  return spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(envModule)})`], {
    env: { ...base, ...overrides },
    encoding: "utf8",
  });
}

test("valid environment boots the config module", () => {
  const result = bootWith({});
  assert.equal(result.status, 0, result.stderr);
});

test("example placeholder secrets are rejected", () => {
  const result = bootWith({ SESSION_SECRET: "EXAMPLE-replace-with-openssl-rand-hex-32" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SESSION_SECRET/);
});

test("an all-zero encryption key is rejected", () => {
  const result = bootWith({ ENCRYPTION_KEY: "0".repeat(64) });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ENCRYPTION_KEY/);
});

test("a port above 65535 is rejected", () => {
  const result = bootWith({ PORT: "70000" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PORT/);
});

test("a non-http origin is rejected", () => {
  const result = bootWith({ APP_ORIGIN: "ftp://example.com" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /APP_ORIGIN/);
});
