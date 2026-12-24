import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { listMembershipsForUser, resolveMembership } from "../src/modules/memberships/memberships.service.js";
import { ROLE } from "../src/constants/permissions.js";
import { admin, seedTwoSchools, seedUser, teardownFixtures, closeDb } from "./helpers/db.js";

let a;
let b;

before(async () => {
  ({ a, b } = await seedTwoSchools());
});

after(async () => {
  await teardownFixtures();
  await closeDb();
});

test("one login can belong to two schools with different roles", async () => {
  const user = await seedUser("both@example.test", [
    { tenantId: a.id, role: ROLE.ADMIN },
    { tenantId: b.id, role: ROLE.VIEWER },
  ]);

  const schools = await listMembershipsForUser(user.id);
  assert.equal(schools.length, 2, "switcher must list both schools");
  assert.deepEqual(
    schools.map((s) => [s.code, s.role]).sort(),
    [["schoola", ROLE.ADMIN], ["schoolb", ROLE.VIEWER]],
  );
});

test("resolving a membership returns that school's role only", async () => {
  const user = await seedUser("switch@example.test", [
    { tenantId: a.id, role: ROLE.ACCOUNTS },
    { tenantId: b.id, role: ROLE.TEACHER },
  ]);

  const inA = await resolveMembership(user.id, a.id);
  const inB = await resolveMembership(user.id, b.id);
  assert.equal(inA.role, ROLE.ACCOUNTS);
  assert.equal(inB.role, ROLE.TEACHER);
  assert.equal(String(inA.tenantId), String(a.id));
  assert.equal(String(inB.tenantId), String(b.id));
});

test("a user with no membership in a school gets null, not someone else's role", async () => {
  const user = await seedUser("only-a@example.test", [{ tenantId: a.id, role: ROLE.ADMIN }]);
  assert.equal(await resolveMembership(user.id, b.id), null);
});

test("a suspended membership is not listed or resolved", async () => {
  const user = await seedUser("suspended@example.test", [{ tenantId: a.id, role: ROLE.ADMIN }]);
  await admin.membership.updateMany({ where: { userId: user.id }, data: { status: "suspended" } });

  assert.deepEqual(await listMembershipsForUser(user.id), []);
  assert.equal(await resolveMembership(user.id, a.id), null);
});
