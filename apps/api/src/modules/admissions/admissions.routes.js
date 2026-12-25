import { Router } from "express";
import { z } from "zod";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow, isRealDate } from "../../lib/validate.js";
import { studentCode } from "../students/students.schemas.js";
import * as svc from "./admissions.service.js";

export const admissionsRouter = Router();

const read = requirePermission(PERMISSION.ADMISSIONS_READ);
const manage = requirePermission(PERMISSION.ADMISSIONS_MANAGE);
const actor = (req) => req.session.userId;

const seatInput = z.object({
  academicYearId: z.uuid(),
  classId: z.uuid(),
  seats: z.number().int().min(0).max(10000),
}).strict();

const applyInput = z.object({
  academicYearId: z.uuid(),
  classId: z.uuid(),
  applicantName: z.string().trim().min(2).max(200),
  dateOfBirth: z.string().refine(isRealDate, "Use a real date as YYYY-MM-DD").optional().nullable(),
  guardianName: z.string().trim().max(200).optional().nullable(),
  guardianPhone: z.string().trim().max(20).optional().nullable(),
}).strict();

const decisionInput = z.object({ note: z.string().trim().max(200).optional().nullable() }).strict();

const admitInput = z.object({
  studentCode,
  sectionId: z.uuid(),
  rollNo: z.number().int().min(1).max(9999).optional().nullable(),
}).strict();

const listQuery = z.object({
  academicYearId: z.uuid().optional(),
  classId: z.uuid().optional(),
  status: z.enum(["applied", "admitted", "rejected", "withdrawn"]).optional(),
});

admissionsRouter.get("/seats", read, async (req, res) => {
  const yearId = z.uuid().parse(req.query.academicYearId);
  res.json({ items: await svc.seatSummary(req.tenant.id, yearId) });
});

admissionsRouter.put("/seats", manage, async (req, res) => {
  res.json(await svc.setSeats(req.tenant.id, actor(req), parseOrThrow(seatInput, req.body)));
});

admissionsRouter.get("/applications", read, async (req, res) => {
  res.json(await svc.listApplications(req.tenant.id, parseOrThrow(listQuery, req.query)));
});

// Walk-in: the office enters the applicant in person.
admissionsRouter.post("/applications", manage, async (req, res) => {
  res.status(201).json(await svc.applyWalkIn(req.tenant.id, actor(req), parseOrThrow(applyInput, req.body)));
});

admissionsRouter.post("/applications/:id/reject", manage, async (req, res) => {
  const { note } = parseOrThrow(decisionInput, req.body);
  res.json(await svc.decideApplication(req.tenant.id, actor(req), req.params.id, "rejected", note));
});

admissionsRouter.post("/applications/:id/withdraw", manage, async (req, res) => {
  const { note } = parseOrThrow(decisionInput, req.body);
  res.json(await svc.decideApplication(req.tenant.id, actor(req), req.params.id, "withdrawn", note));
});

admissionsRouter.post("/applications/:id/admit", manage, async (req, res) => {
  const input = parseOrThrow(admitInput, req.body);
  res.status(201).json(await svc.admitApplicant(req.tenant.id, actor(req), req.params.id, input));
});
