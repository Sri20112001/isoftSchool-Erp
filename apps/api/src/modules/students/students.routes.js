import { Router } from "express";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import {
  enrollmentInput,
  listQuery,
  studentInput,
  studentUpdate,
} from "./students.schemas.js";
import * as svc from "./students.service.js";

export const studentsRouter = Router();

const read = requirePermission(PERMISSION.STUDENTS_READ);
const write = requirePermission(PERMISSION.STUDENTS_WRITE);
const actor = (req) => req.session.userId;

studentsRouter.get("/", read, async (req, res) => {
  const query = parseOrThrow(listQuery, req.query);
  res.json(await svc.listStudents(req.tenant.id, query));
});

// Defined before /:id so "import" is never read as a student id.
// Defaults to a dry run. Send ?dryRun=false to commit.
studentsRouter.post("/import", write, async (req, res) => {
  const dryRun = req.query.dryRun !== "false";
  const rows = req.body?.rows;
  res.json(await svc.importStudents(req.tenant.id, actor(req), rows, { dryRun }));
});

studentsRouter.post("/", write, async (req, res) => {
  const input = parseOrThrow(studentInput, req.body);
  res.status(201).json(await svc.createStudent(req.tenant.id, actor(req), input));
});

studentsRouter.get("/:id", read, async (req, res) => {
  res.json(await svc.getStudent(req.tenant.id, req.params.id));
});

studentsRouter.patch("/:id", write, async (req, res) => {
  const input = parseOrThrow(studentUpdate, req.body);
  res.json(await svc.updateStudent(req.tenant.id, actor(req), req.params.id, input));
});

studentsRouter.post("/:id/enrollments", write, async (req, res) => {
  const input = parseOrThrow(enrollmentInput, req.body);
  res.status(201).json(await svc.enrollStudent(req.tenant.id, actor(req), req.params.id, input));
});
