import { Router } from "express";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import { z } from "zod";
import { createPaymentOrder, getPaymentOrder } from "./payments.service.js";
import { requireIdempotencyKey } from "../../lib/idempotency.js";

export const paymentsRouter = Router();

const orderInput = z.object({
  provider: z.enum(["mock", "razorpay", "cashfree", "payu"]),
  studentId: z.uuid(),
  academicYearId: z.uuid(),
  amount: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, "Enter an amount like 1500.50"),
}).strict();

paymentsRouter.post("/orders", requirePermission(PERMISSION.FEES_COLLECT), async (req, res) => {
  const key = requireIdempotencyKey(req);
  const input = parseOrThrow(orderInput, req.body);
  res.status(201).json(await createPaymentOrder(req.tenant.id, req.session.userId, input.provider, input, key));
});

paymentsRouter.get("/orders/:id", requirePermission(PERMISSION.FEES_READ), async (req, res) => {
  res.json(await getPaymentOrder(req.tenant.id, req.params.id));
});
