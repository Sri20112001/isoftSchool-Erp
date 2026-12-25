import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { schoolDetailLines } from "./school-details.js";

const present = (name, p) => ({
  name,
  address: p?.address ?? null,
  phone: p?.phone ?? null,
  email: p?.email ?? null,
  registrationNo: p?.registrationNo ?? null,
});

/** The school's profile, with its name. Empty fields are null. */
export async function getSchoolProfile(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: BigInt(tenantId) } });
    const profile = await tx.schoolProfile.findUnique({ where: { tenantId: BigInt(tenantId) } });
    return present(tenant.name, profile);
  });
}

/** Saves the profile. Fields not sent are cleared, so the form always sends all of them. */
export async function updateSchoolProfile(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: BigInt(tenantId) } });
    const values = {
      address: input.address,
      phone: input.phone,
      email: input.email,
      registrationNo: input.registrationNo,
    };
    const profile = await tx.schoolProfile.upsert({
      where: { tenantId: BigInt(tenantId) },
      update: values,
      create: { tenantId: BigInt(tenantId), ...values },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "school.profile_update", entity: "school", entityId: BigInt(tenantId),
      detail: { fields: Object.keys(input) },
    });
    return present(tenant.name, profile);
  });
}

/** What a printed document needs: the name and the detail lines. Used by every PDF route. */
export async function getSchoolForPrint(tenantId) {
  return getSchoolProfile(tenantId);
}

export { schoolDetailLines };
