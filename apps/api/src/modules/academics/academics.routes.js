import { Router } from "express";
import { requirePermission } from "../../middleware/policy.js";
import { PERMISSION } from "../../constants/permissions.js";
import { parseOrThrow } from "../../lib/validate.js";
import { academicYearInput, classInput, sectionInput, subjectInput } from "./academics.schemas.js";
import * as svc from "./academics.service.js";

export const academicsRouter = Router();

const read = requirePermission(PERMISSION.ACADEMICS_READ);
const manage = requirePermission(PERMISSION.ACADEMICS_MANAGE);
const actor = (req) => req.session.userId;

academicsRouter.get("/years", read, async (req, res) => {
  res.json({ items: await svc.listAcademicYears(req.tenant.id) });
});

academicsRouter.post("/years", manage, async (req, res) => {
  const input = parseOrThrow(academicYearInput, req.body);
  res.status(201).json(await svc.createAcademicYear(req.tenant.id, actor(req), input));
});

academicsRouter.post("/years/:id/make-current", manage, async (req, res) => {
  res.json(await svc.makeCurrentAcademicYear(req.tenant.id, actor(req), req.params.id));
});

academicsRouter.get("/classes", read, async (req, res) => {
  res.json({ items: await svc.listClasses(req.tenant.id) });
});

academicsRouter.post("/classes", manage, async (req, res) => {
  const input = parseOrThrow(classInput, req.body);
  res.status(201).json(await svc.createClass(req.tenant.id, actor(req), input));
});

academicsRouter.post("/classes/:id/sections", manage, async (req, res) => {
  const input = parseOrThrow(sectionInput, req.body);
  res.status(201).json(await svc.createSection(req.tenant.id, actor(req), req.params.id, input));
});

academicsRouter.get("/subjects", read, async (req, res) => {
  res.json({ items: await svc.listSubjects(req.tenant.id) });
});

academicsRouter.post("/subjects", manage, async (req, res) => {
  const input = parseOrThrow(subjectInput, req.body);
  res.status(201).json(await svc.createSubject(req.tenant.id, actor(req), input));
});
