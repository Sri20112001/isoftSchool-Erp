import { Router } from "express";
import { z } from "zod";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import { requireIdempotencyKey } from "../../lib/idempotency.js";
import { getReceiptForPrint } from "../fees/fees.service.js";
import { renderReceiptPdf } from "../fees/receipt-pdf.js";
import { renderFeeStructurePdf } from "../fees/fee-structure-pdf.js";
import { getSchoolForPrint } from "../school/school-profile.service.js";
import * as svc from "./portal.service.js";

export const portalRouter = Router();

const read = requirePermission(PERMISSION.PORTAL_READ);
const pay = requirePermission(PERMISSION.PORTAL_PAY);
const manage = requirePermission(PERMISSION.MEMBERS_MANAGE);
const userId = (req) => req.session.userId;

const duesQuery = z.object({ academicYearId: z.uuid().optional() });
const paymentInput = z.object({
  provider: z.enum(["mock", "razorpay", "cashfree", "payu"]),
  academicYearId: z.uuid(),
  amount: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, "Enter an amount like 1500.50"),
}).strict();
const linkInput = z.object({ studentId: z.uuid(), email: z.email().max(254) }).strict();

portalRouter.get("/students", read, async (req, res) => {
  res.json(await svc.listLinkedStudents(req.tenant.id, userId(req)));
});

portalRouter.get("/students/:id/dues", read, async (req, res) => {
  const query = parseOrThrow(duesQuery, req.query);
  res.json(await svc.getDues(req.tenant.id, userId(req), req.params.id, query.academicYearId));
});

portalRouter.post("/students/:id/payments", pay, async (req, res) => {
  const key = requireIdempotencyKey(req);
  const input = parseOrThrow(paymentInput, req.body);
  res.status(201).json(await svc.startPortalPayment(req.tenant.id, userId(req), req.params.id, input, key));
});

portalRouter.get("/receipts/:id/pdf", read, async (req, res) => {
  await svc.assertReceiptForParent(req.tenant.id, userId(req), req.params.id);
  const { receipt, student, logo } = await getReceiptForPrint(req.tenant.id, req.params.id);
  const pdf = await renderReceiptPdf({ school: await getSchoolForPrint(req.tenant.id), receipt, student, logo });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${receipt.receiptNo.replace(/\//g, "-")}.pdf"`);
  res.send(pdf);
});

portalRouter.get("/students/:id/fee-structure/pdf", read, async (req, res) => {
  const query = parseOrThrow(duesQuery, req.query);
  const { structure, logo } = await svc.feeStructureForChild(req.tenant.id, userId(req), req.params.id, query.academicYearId);
  const pdf = await renderFeeStructurePdf({ school: await getSchoolForPrint(req.tenant.id), ...structure, logo });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="fee-structure-${structure.className.replace(/\s+/g, "-")}-${structure.academicYear}.pdf"`);
  res.send(pdf);
});

// Staff only: links a parent account to a student.
portalRouter.post("/links", manage, async (req, res) => {
  const input = parseOrThrow(linkInput, req.body);
  res.status(201).json(await svc.linkGuardian(req.tenant.id, userId(req), input));
});
