import { Router } from "express";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import {
  adjustmentInput,
  collectInput,
  feeHeadInput,
  generateInput,
  planInput,
  voidInput,
  waiverInput,
  yearQuery,
} from "./fees.schemas.js";
import { getSchoolForPrint } from "../school/school-profile.service.js";
import * as svc from "./fees.service.js";
import { requireIdempotencyKey } from "../../lib/idempotency.js";
import { renderReceiptPdf } from "./receipt-pdf.js";
import { z } from "zod";
import { renderFeeStructurePdf } from "./fee-structure-pdf.js";
import { dailyCollections } from "./collections.service.js";
import { sendFeeReminders } from "./reminders.service.js";
import { todayIn } from "../../lib/school-time.js";
import { isRealDate } from "../../lib/validate.js";
import { DEFAULT_TIME_ZONE } from "../../constants/school.js";

export const feesRouter = Router();

const read = requirePermission(PERMISSION.FEES_READ);
const collect = requirePermission(PERMISSION.FEES_COLLECT);
const manage = requirePermission(PERMISSION.FEES_MANAGE);
const actor = (req) => req.session.userId;

feesRouter.get("/heads", read, async (req, res) => {
  res.json({ items: await svc.listFeeHeads(req.tenant.id) });
});

feesRouter.post("/heads", manage, async (req, res) => {
  const input = parseOrThrow(feeHeadInput, req.body);
  res.status(201).json(await svc.createFeeHead(req.tenant.id, actor(req), input));
});

feesRouter.get("/plans", read, async (req, res) => {
  const q = parseOrThrow(yearQuery, req.query);
  res.json({ items: await svc.listPlans(req.tenant.id, q.academicYearId) });
});

feesRouter.post("/plans", manage, async (req, res) => {
  const input = parseOrThrow(planInput, req.body);
  res.json(await svc.upsertPlan(req.tenant.id, actor(req), input));
});

feesRouter.post("/charges/generate", manage, async (req, res) => {
  const input = parseOrThrow(generateInput, req.body);
  res.json(await svc.generateCharges(req.tenant.id, actor(req), input.academicYearId));
});

feesRouter.get("/students/:studentId", read, async (req, res) => {
  const q = parseOrThrow(yearQuery, req.query);
  res.json(await svc.getStudentFees(req.tenant.id, req.params.studentId, q.academicYearId));
});

feesRouter.post("/receipts", collect, async (req, res) => {
  const key = requireIdempotencyKey(req);
  const input = parseOrThrow(collectInput, req.body);
  const { receipt, replayed } = await svc.collectPayment(req.tenant.id, actor(req), input, key);
  res.setHeader("Idempotent-Replayed", replayed ? "true" : "false");
  res.status(replayed ? 200 : 201).json(receipt);
});

feesRouter.get("/receipts/:id/pdf", read, async (req, res) => {
  const { receipt, student, logo } = await svc.getReceiptForPrint(req.tenant.id, req.params.id);
  const pdf = await renderReceiptPdf({ school: await getSchoolForPrint(req.tenant.id), receipt, student, logo });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${receipt.receiptNo.replace(/\//g, "-")}.pdf"`);
  res.send(pdf);
});

feesRouter.post("/receipts/:id/void", manage, async (req, res) => {
  const input = parseOrThrow(voidInput, req.body);
  res.json(await svc.voidReceipt(req.tenant.id, actor(req), req.params.id, input.reason));
});

feesRouter.post("/students/:studentId/adjustments", manage, async (req, res) => {
  const input = parseOrThrow(adjustmentInput, req.body);
  res.status(201).json(await svc.addAdjustment(req.tenant.id, actor(req), req.params.studentId, input));
});

feesRouter.post("/students/:studentId/waivers", manage, async (req, res) => {
  const input = parseOrThrow(waiverInput, req.body);
  res.status(201).json(await svc.addWaiver(req.tenant.id, actor(req), req.params.studentId, input));
});

const structureQuery = z.object({ academicYearId: z.uuid(), classId: z.uuid() });
feesRouter.get("/structure/pdf", read, async (req, res) => {
  const q = parseOrThrow(structureQuery, req.query);
  const { structure, logo } = await svc.feeStructureForPrint(req.tenant.id, q.academicYearId, q.classId);
  const pdf = await renderFeeStructurePdf({ school: await getSchoolForPrint(req.tenant.id), ...structure, logo });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="fee-structure-${structure.className.replace(/\s+/g, "-")}-${structure.academicYear}.pdf"`);
  res.send(pdf);
});

const dailyQuery = z.object({
  date: z.string().refine(isRealDate, "Use a real date as YYYY-MM-DD").optional(),
});
feesRouter.get("/collections/daily", read, async (req, res) => {
  const q = parseOrThrow(dailyQuery, req.query);
  res.json(await dailyCollections(req.tenant.id, q.date ?? todayIn(DEFAULT_TIME_ZONE)));
});

const reminderInput = z.object({ academicYearId: z.uuid(), dryRun: z.boolean().default(true) }).strict();
feesRouter.post("/reminders", manage, async (req, res) => {
  const input = parseOrThrow(reminderInput, req.body);
  res.json(await sendFeeReminders(req.tenant.id, req.session.userId, input));
});

