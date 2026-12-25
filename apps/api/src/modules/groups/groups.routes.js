import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { parseOrThrow } from "../../lib/validate.js";
import { groupSummary } from "../aggregates/aggregates.service.js";

// Not under a school: a group spans schools, so this router runs without a tenant.
export const groupsRouter = Router();

groupsRouter.get("/:orgCode/summary", async (req, res) => {
  if (!req.session?.userId) throw new AppError(401, ERROR_CODE.UNAUTHENTICATED, "Sign in required");
  const orgCode = parseOrThrow(z.string().regex(/^[a-z0-9-]{2,32}$/), req.params.orgCode);
  res.json(await groupSummary(req.session.userId, orgCode));
});
