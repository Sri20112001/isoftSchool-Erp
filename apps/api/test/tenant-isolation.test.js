import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { withTenant, TenantContextError } from "../src/db/with-tenant.js";
import { seedTwoSchools, teardownFixtures, closeDb, runtime, STUDENTS_PER_SCHOOL } from "./helpers/db.js";

let a;
let b;

before(async () => {
  ({ a, b } = await seedTwoSchools());
});

after(async () => {
  await teardownFixtures();
  await closeDb();
});

test("withTenant refuses a missing tenant id", async () => {
  await assert.rejects(withTenant(undefined, async () => {}), TenantContextError);
});

test("withTenant refuses a non-numeric tenant id", async () => {
  await assert.rejects(withTenant("1; DROP TABLE students", async () => {}), TenantContextError);
});

test("without a tenant context the runtime role sees zero students", async () => {
  // Fixtures exist, so zero proves the policy is fail-closed rather than empty data.
  const count = await runtime.student.count();
  assert.equal(count, 0);
});

test("a school sees exactly its own students", async () => {
  const rows = await withTenant(a.id, (tx) => tx.student.findMany({ select: { tenantId: true } }));
  assert.equal(rows.length, STUDENTS_PER_SCHOOL, "fixture must have created students for school A");
  assert.ok(rows.every((r) => r.tenantId === a.id));
});

test("a school cannot update another school's students", async () => {
  const result = await withTenant(b.id, (tx) =>
    tx.student.updateMany({ where: { tenantId: a.id }, data: { fullName: "hijacked" } }),
  );
  assert.equal(result.count, 0);
  const untouched = await withTenant(a.id, (tx) => tx.student.count({ where: { fullName: "hijacked" } }));
  assert.equal(untouched, 0);
});

test("a school cannot insert a row tagged with another school's id", async () => {
  await assert.rejects(
    withTenant(b.id, (tx) =>
      tx.student.create({
        data: { tenantId: a.id, studentCode: "X-1", fullName: "Intruder" },
      }),
    ),
    /row-level security|violates/i,
  );
});
