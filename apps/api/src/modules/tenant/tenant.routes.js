import { Router } from "express";
import { idToString } from "../../lib/serialize.js";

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
