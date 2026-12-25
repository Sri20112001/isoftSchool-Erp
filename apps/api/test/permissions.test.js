import { test } from "node:test";
import assert from "node:assert/strict";
import { can } from "../src/auth/permissions.js";
import { requirePermission, ERR_FORBIDDEN, ERR_UNAUTHENTICATED } from "../src/middleware/policy.js";
import { PERMISSION, ROLE, ROLE_PERMISSIONS } from "../src/constants/permissions.js";

test("admin holds every permission", () => {
  for (const p of Object.values(PERMISSION)) {
    assert.equal(can(ROLE.ADMIN, p), true, `admin should hold ${p}`);
  }
});

test("accounts can collect fees but cannot manage members or admissions", () => {
  assert.equal(can(ROLE.ACCOUNTS, PERMISSION.FEES_COLLECT), true);
  assert.equal(can(ROLE.ACCOUNTS, PERMISSION.MEMBERS_MANAGE), false);
  assert.equal(can(ROLE.ACCOUNTS, PERMISSION.ADMISSIONS_MANAGE), false);
});

test("teacher can read students but never write or collect", () => {
  assert.equal(can(ROLE.TEACHER, PERMISSION.STUDENTS_READ), true);
  assert.equal(can(ROLE.TEACHER, PERMISSION.STUDENTS_WRITE), false);
  assert.equal(can(ROLE.TEACHER, PERMISSION.FEES_COLLECT), false);
});

test("viewer is read-only across the board", () => {
  for (const p of ROLE_PERMISSIONS[ROLE.VIEWER]) {
    assert.match(p, /\.read$/, `viewer should only hold read permissions, got ${p}`);
  }
});

test("unknown roles and permissions are denied by default", () => {
  assert.equal(can("superuser", PERMISSION.SCHOOL_SETTINGS), false);
  assert.equal(can(ROLE.ADMIN, "does.not.exist"), false);
  assert.equal(can(undefined, PERMISSION.SCHOOL_READ), false);
});

test("permission matrices are frozen", () => {
  assert.throws(() => {
    ROLE_PERMISSIONS[ROLE.VIEWER].push(PERMISSION.SCHOOL_SETTINGS);
  }, TypeError);
});

function runMiddleware(mw, req) {
  let captured;
  try {
    mw(req, {}, () => {});
  } catch (err) {
    captured = err;
  }
  return captured;
}

test("policy middleware rejects a request with no membership as 401", () => {
  const err = runMiddleware(requirePermission(PERMISSION.STUDENTS_READ), {});
  assert.equal(err.status, 401);
  assert.equal(err.code, ERR_UNAUTHENTICATED);
});

test("policy middleware rejects a role lacking the permission as 403", () => {
  const err = runMiddleware(requirePermission(PERMISSION.FEES_COLLECT), {
    membership: { tenantId: 1n, role: ROLE.TEACHER },
  });
  assert.equal(err.status, 403);
  assert.equal(err.code, ERR_FORBIDDEN);
});

test("policy middleware passes a role holding the permission", () => {
  const err = runMiddleware(requirePermission(PERMISSION.FEES_COLLECT), {
    membership: { tenantId: 1n, role: ROLE.ACCOUNTS },
  });
  assert.equal(err, undefined);
});
