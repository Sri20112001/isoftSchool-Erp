import { Router } from "express";
import { z } from "zod";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { MAX_INSTALMENTS } from "../../constants/instalments.js";
import { parseOrThrow, isRealDate } from "../../lib/validate.js";
import { getInstalments, setInstalments } from "./instalments.service.js";

export const instalmentsRouter = Router();

const read = requirePermission(PERMISSION.FEES_READ);
const manage = requirePermission(PERMISSION.FEES_MANAGE);

const yearQuery = z.object({ academicYearId: z.uuid() });
const planInput = z.object({
  academicYearId: z.uuid(),
  items: z
    .array(
      z.object({
        dueOn: z.string().refine(isRealDate, "Use a real date as YYYY-MM-DD"),
        amount: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, "Enter an amount like 1500.50"),
      }).strict(),
    )
    .min(1)
    .max(MAX_INSTALMENTS),
}).strict();

instalmentsRouter.get("/:studentId", read, async (req, res) => {
  const { academicYearId } = parseOrThrow(yearQuery, req.query);
  res.json(await getInstalments(req.tenant.id, req.params.studentId, academicYearId));
});

instalmentsRouter.put("/:studentId", manage, async (req, res) => {
  const input = parseOrThrow(planInput, req.body);
  res.json(await setInstalments(req.tenant.id, req.session.userId, req.params.studentId, input.academicYearId, input.items));
});
