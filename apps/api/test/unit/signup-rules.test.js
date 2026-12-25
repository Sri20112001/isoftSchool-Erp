import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidSchoolCode, passwordProblem, accessState, isWriteAllowed, isReadAllowed,
  newVerificationToken, hashToken, verificationLink,
} from "../../src/modules/signup/signup.rules.js";

const DAY = 86400000;

test("school codes: lowercase letters, digits, inner hyphens; reserved names refused", () => {
  assert.equal(isValidSchoolCode("riverside"), true);
  assert.equal(isValidSchoolCode("river-side-2"), true);
  assert.equal(isValidSchoolCode("a"), false);
  assert.equal(isValidSchoolCode("-river"), false);
  assert.equal(isValidSchoolCode("river-"), false);
  assert.equal(isValidSchoolCode("River"), false);
  assert.equal(isValidSchoolCode("admin"), false);
  assert.equal(isValidSchoolCode("platform"), false);
});

test("passwords: at least 10 characters, at most 72 bytes", () => {
  assert.equal(passwordProblem("short"), "Password must be at least 10 characters");
  assert.equal(passwordProblem("long-enough-pass"), null);
  assert.equal(passwordProblem("é".repeat(40)), "Password is too long");
  assert.equal(passwordProblem(undefined), "Password is required");
});

test("access: no trial end means unlimited", () => {
  assert.equal(accessState(null), "unlimited");
  assert.equal(accessState(undefined), "unlimited");
});

test("access: trial, then read-only grace, then locked", () => {
  const end = new Date("2027-01-15T00:00:00Z");
  assert.equal(accessState(end, new Date(end.getTime() - DAY)), "trial");
  assert.equal(accessState(end, new Date(end.getTime() + DAY)), "read_only");
  assert.equal(accessState(end, new Date(end.getTime() + 31 * DAY)), "locked");
});

test("access: writes need trial or unlimited; reads stop only when locked", () => {
  assert.equal(isWriteAllowed("trial"), true);
  assert.equal(isWriteAllowed("unlimited"), true);
  assert.equal(isWriteAllowed("read_only"), false);
  assert.equal(isWriteAllowed("locked"), false);
  assert.equal(isReadAllowed("read_only"), true);
  assert.equal(isReadAllowed("locked"), false);
});

test("tokens: random, 43 url-safe characters, and only the hash is derived from them", () => {
  const a = newVerificationToken();
  const b = newVerificationToken();
  assert.notEqual(a.token, b.token);
  assert.match(a.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(a.tokenHash, hashToken(a.token));
  assert.match(a.tokenHash, /^[a-f0-9]{64}$/);
});

test("verification link keeps the token URL-encoded and drops a trailing slash", () => {
  assert.equal(verificationLink("https://isoft.test/", "ab+c/d"), "https://isoft.test/verify-email?token=ab%2Bc%2Fd");
});
