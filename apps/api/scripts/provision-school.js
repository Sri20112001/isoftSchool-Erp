// Usage: npm run provision -w @isofterp/api -- --code apcv --name "APCV Public School" --admin-email principal@apcv.in
import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";
import { provisionSchool } from "../src/modules/provisioning/provision.js";

const { values } = parseArgs({
  options: {
    code: { type: "string" },
    name: { type: "string" },
    "org-code": { type: "string" },
    "admin-email": { type: "string" },
    "admin-name": { type: "string" },
  },
});

const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_ADMIN_URL });
try {
  const result = await provisionSchool(db, {
    code: values.code,
    name: values.name,
    organisationCode: values["org-code"],
    adminEmail: values["admin-email"],
    adminName: values["admin-name"],
  });
  console.log("provisioned:", result);
} catch (err) {
  console.error(`provisioning failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
