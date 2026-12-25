import { getSchoolProfile, updateSchoolProfile } from "../school/school-profile.service.js";
import { schoolProfileInput } from "../school/school-profile.schemas.js";
import { Router } from "express";
import { z } from "zod";
import { idToString } from "../../lib/serialize.js";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { getSchoolLogo, setSchoolLogo } from "../school/logo.service.js";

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

const logoBody = z.object({
  contentType: z.enum(["image/png", "image/jpeg"]),
  dataBase64: z.string().min(1).max(100000),
}).strict();

tenantRouter.get("/school/logo", requirePermission(PERMISSION.SCHOOL_READ), async (req, res) => {
  const logo = await getSchoolLogo(req.tenant.id);
  if (!logo) throw new AppError(404, ERROR_CODE.NOT_FOUND, "No logo set");
  res.setHeader("Content-Type", logo.contentType);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(logo.data);
});

// Logo is sent as base64 inside JSON, so the CSRF guard (JSON writes only) still applies.
tenantRouter.put("/school/logo", requirePermission(PERMISSION.SCHOOL_SETTINGS), async (req, res) => {
  const body = parseOrThrow(logoBody, req.body);
  res.json(await setSchoolLogo(req.tenant.id, req.session.userId, body.contentType, body.dataBase64));
});

tenantRouter.get("/school/profile", requirePermission(PERMISSION.SCHOOL_READ), async (req, res) => {
  res.json(await getSchoolProfile(req.tenant.id));
});

tenantRouter.put("/school/profile", requirePermission(PERMISSION.SCHOOL_SETTINGS), async (req, res) => {
  const input = parseOrThrow(schoolProfileInput, req.body);
  res.json(await updateSchoolProfile(req.tenant.id, req.session.userId, input));
});

