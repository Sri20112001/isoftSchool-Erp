import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { decodeLogo } from "./logo.codec.js";

export async function setSchoolLogo(tenantId, actorUserId, contentType, dataBase64) {
  const bytes = decodeLogo(contentType, dataBase64);
  return withTenant(tenantId, async (tx) => {
    await tx.schoolLogo.upsert({
      where: { tenantId: BigInt(tenantId) },
      create: { tenantId: BigInt(tenantId), contentType, data: bytes },
      update: { contentType, data: bytes },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "school.logo_set", entity: "school", entityId: tenantId,
      detail: { contentType, bytes: bytes.length },
    });
    return { contentType, bytes: bytes.length };
  });
}

export async function getSchoolLogo(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const logo = await tx.schoolLogo.findUnique({ where: { tenantId: BigInt(tenantId) } });
    return logo ? { contentType: logo.contentType, data: Buffer.from(logo.data) } : null;
  });
}
