import { Router } from "express";
import { idToString } from "../../lib/serialize.js";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";

export const tenantRouter = Router();

tenantRouter.get("/whoami", (req, res) => {
  res.json({
    school: {
      id: idToString(req.tenant.id),
      code: req.tenant.code,
      name: req.tenant.name,
    },
  });
});

// Example of a permission-protected read. Requires a session and an active membership here.
tenantRouter.get("/school", requirePermission(PERMISSION.SCHOOL_READ), (req, res) => {
  res.json({
    school: { id: idToString(req.tenant.id), code: req.tenant.code, name: req.tenant.name },
    role: req.membership.role,
  });
});
