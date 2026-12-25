import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { provisionSchool } from "../src/modules/provisioning/provision.js";
import { DEFAULT_MODULES } from "../src/constants/modules.js";
import { ROLE } from "../src/constants/permissions.js";
import { admin, teardownFixtures, closeDb } from "./helpers/db.js";

before(async () => {
  await teardownFixtures();
});

after(async () => {
  await teardownFixtures();
  await closeDb();
});

test("provisioning creates the school, entitlements, admin membership and audit entry", async () => {
  const result = await provisionSchool(admin, {
    code: "newschool",
    name: "New School",
    adminEmail: "Principal@NewSchool.test",
    adminName: "Principal",
  });

  const tenant = await admin.tenant.findUnique({ where: { code: "newschool" } });
  assert.ok(tenant, "tenant must exist");
  assert.equal(String(tenant.id), result.tenantId);

  const entitlements = await admin.entitlement.findMany({ where: { tenantId: tenant.id } });
  assert.equal(entitlements.length, DEFAULT_MODULES.length, "every default module must be enabled");

  const membership = await admin.membership.findFirst({ where: { tenantId: tenant.id } });
  assert.ok(membership, "first administrator must be a member");
  assert.equal(membership.roleCode, ROLE.ADMIN);

  const user = await admin.user.findUnique({ where: { id: membership.userId } });
  assert.equal(user.email, "principal@newschool.test", "email is normalised to lower case");

  const audit = await admin.auditLog.findFirst({ where: { tenantId: tenant.id, action: "school.provisioned" } });
  assert.ok(audit, "provisioning must write an audit entry");
});

test("provisioning rejects a duplicate school code without partial writes", async () => {
  await assert.rejects(
    provisionSchool(admin, { code: "newschool", name: "Duplicate", adminEmail: "other@example.test" }),
  );
  const users = await admin.user.count({ where: { email: "other@example.test" } });
  assert.equal(users, 0, "failed provisioning must roll back the user it tried to create");
});

test("provisioning rejects an invalid school code", async () => {
  await assert.rejects(
    provisionSchool(admin, { code: "Bad Code!", name: "Bad", adminEmail: "x@example.test" }),
  );
});

test("provisioning attaches the school to an existing organisation", async () => {
  await admin.organisation.create({ data: { code: "trust-one", name: "Trust One" } });
  await provisionSchool(admin, {
    code: "trustschool",
    name: "Trust School",
    organisationCode: "trust-one",
    adminEmail: "trust@example.test",
  });
  const tenant = await admin.tenant.findUnique({ where: { code: "trustschool" }, include: { organisation: true } });
  assert.equal(tenant.organisation.code, "trust-one");
});
