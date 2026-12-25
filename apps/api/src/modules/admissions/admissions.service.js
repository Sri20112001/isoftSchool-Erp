import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { translateDbError } from "../../lib/db-errors.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { dateOnly, toDateColumn } from "../../lib/validate.js";
import { yearOrThrow } from "../fees/fees.service.js";

const presentApplication = (a) => ({
  id: a.publicId,
  applicantName: a.applicantName,
  dateOfBirth: dateOnly(a.dateOfBirth),
  guardianName: a.guardianName,
  guardianPhone: a.guardianPhone,
  status: a.status,
  decisionNote: a.decisionNote,
  decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
  createdAt: a.createdAt.toISOString(),
  source: a.source,
  applicantEmail: a.applicantEmail ?? null,
});

async function classOrThrow(tx, publicId) {
  const c = await tx.schoolClass.findUnique({ where: { publicId: requirePublicId(publicId, "Class") } });
  if (!c) throw notFound("Class");
  return c;
}

/** Sets how many seats a class offers in a year. Zero closes the class to new admissions. */
export async function setSeats(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, input.academicYearId);
    const cls = await classOrThrow(tx, input.classId);
    const seat = await tx.admissionSeat.upsert({
      where: { tenantId_academicYearId_classId: { tenantId: BigInt(tenantId), academicYearId: year.id, classId: cls.id } },
      update: { seats: input.seats },
      create: { tenantId: BigInt(tenantId), academicYearId: year.id, classId: cls.id, seats: input.seats },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "admission_seats.set", entity: "admission_seat", entityId: seat.id,
      detail: { seats: input.seats },
    });
    return { academicYearId: input.academicYearId, classId: input.classId, seats: seat.seats };
  });
}

/** Seats, admitted count and seats left for every class in a year. */
export async function seatSummary(tenantId, academicYearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, academicYearPublicId);
    const classes = await tx.schoolClass.findMany({ orderBy: { name: "asc" } });
    const seats = await tx.admissionSeat.findMany({ where: { academicYearId: year.id } });
    const admitted = await tx.admissionApplication.groupBy({
      by: ["classId"],
      where: { academicYearId: year.id, status: "admitted" },
      _count: { _all: true },
    });
    const seatByClass = new Map(seats.map((s) => [s.classId, s.seats]));
    const admittedByClass = new Map(admitted.map((r) => [r.classId, r._count._all]));
    return classes.map((c) => {
      const total = seatByClass.get(c.id) ?? 0;
      const used = admittedByClass.get(c.id) ?? 0;
      return { classId: c.publicId, className: c.name, seats: total, admitted: used, left: Math.max(total - used, 0) };
    });
  });
}

export async function applyWalkIn(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, input.academicYearId);
    const cls = await classOrThrow(tx, input.classId);
    const app = await tx.admissionApplication.create({
      data: {
        tenantId: BigInt(tenantId),
        academicYearId: year.id,
        classId: cls.id,
        applicantName: input.applicantName,
        dateOfBirth: toDateColumn(input.dateOfBirth),
        guardianName: input.guardianName ?? null,
        guardianPhone: input.guardianPhone ?? null,
      },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "admission.apply", entity: "admission_application", entityId: app.id,
      detail: { classId: input.classId },
    });
    return presentApplication(app);
  });
}

export async function listApplications(tenantId, query) {
  return withTenant(tenantId, async (tx) => {
    const where = {};
    if (query.academicYearId) where.academicYearId = (await yearOrThrow(tx, query.academicYearId)).id;
    if (query.classId) where.classId = (await classOrThrow(tx, query.classId)).id;
    if (query.status) where.status = query.status;
    const rows = await tx.admissionApplication.findMany({ where, orderBy: { id: "asc" }, take: 200 });
    return { items: rows.map(presentApplication) };
  });
}

async function applicationOrThrow(tx, publicId) {
  const a = await tx.admissionApplication.findUnique({ where: { publicId: requirePublicId(publicId, "Application") } });
  if (!a) throw notFound("Application");
  return a;
}

export async function decideApplication(tenantId, actorUserId, publicId, status, note) {
  return withTenant(tenantId, async (tx) => {
    const a = await applicationOrThrow(tx, publicId);
    if (a.status !== "applied") {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Only applications with status applied can be ${status}`);
    }
    const updated = await tx.admissionApplication.update({
      where: { id: a.id },
      data: { status, decisionNote: note ?? null, decidedAt: new Date(), decidedBy: BigInt(actorUserId) },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: `admission.${status}`, entity: "admission_application", entityId: a.id,
    });
    return presentApplication(updated);
  });
}

/**
 * Admits an applicant: creates the student and enrols them in a section of the class. The seat row is
 * locked first, so two admissions for the same class cannot both take the last seat.
 */
export async function admitApplicant(tenantId, actorUserId, publicId, input) {
  return withTenant(tenantId, async (tx) => {
    const a = await applicationOrThrow(tx, publicId);
    if (a.status !== "applied") throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Only applied applications can be admitted");

    const [seatRow] = await tx.$queryRaw`
      SELECT seats FROM admission_seats
      WHERE academic_year_id = ${a.academicYearId} AND class_id = ${a.classId}
      FOR UPDATE`;
    if (!seatRow) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "No seats are set for this class and year");

    const admittedCount = await tx.admissionApplication.count({
      where: { academicYearId: a.academicYearId, classId: a.classId, status: "admitted" },
    });
    if (admittedCount >= seatRow.seats) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "No seats left in this class");

    const section = await tx.section.findUnique({
      where: { publicId: requirePublicId(input.sectionId, "Section") },
      include: { schoolClass: true },
    });
    if (!section) throw notFound("Section");
    if (section.classId !== a.classId) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "That section belongs to a different class");

    let student;
    try {
      student = await tx.student.create({
        data: {
          tenantId: BigInt(tenantId),
          studentCode: input.studentCode,
          fullName: a.applicantName,
          dateOfBirth: a.dateOfBirth,
          guardianName: a.guardianName,
          guardianPhone: a.guardianPhone,
        },
      });
      await tx.enrollment.create({
        data: {
          tenantId: BigInt(tenantId),
          academicYearId: a.academicYearId,
          studentId: student.id,
          sectionId: section.id,
          rollNo: input.rollNo ?? null,
        },
      });
    } catch (err) {
      translateDbError(err, { conflict: "That student code or roll number is already in use" });
    }

    const updated = await tx.admissionApplication.update({
      where: { id: a.id },
      data: { status: "admitted", studentId: student.id, decidedAt: new Date(), decidedBy: BigInt(actorUserId) },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "admission.admit", entity: "admission_application", entityId: a.id,
      detail: { studentCode: input.studentCode },
    });
    return { application: presentApplication(updated), studentId: student.publicId };
  });
}

/**
 * An online application from the school's public form. Only classes with seats left in the year accept
 * one. A second pending application for the same child, class and year is refused by the database.
 */
export async function applyOnline(tenantId, input) {
  return withTenant(tenantId, async (tx) => {
    const year = input.academicYearId
      ? await yearOrThrow(tx, input.academicYearId)
      : await tx.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Admissions are not open: no current academic year");
    const cls = await classOrThrow(tx, input.classId);

    const seat = await tx.admissionSeat.findUnique({
      where: { tenantId_academicYearId_classId: { tenantId: BigInt(tenantId), academicYearId: year.id, classId: cls.id } },
    });
    const admitted = await tx.admissionApplication.count({
      where: { academicYearId: year.id, classId: cls.id, status: "admitted" },
    });
    if (!seat || seat.seats - admitted <= 0) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Admissions are not open for this class");
    }

    let app;
    try {
      app = await tx.admissionApplication.create({
        data: {
          tenantId: BigInt(tenantId),
          academicYearId: year.id,
          classId: cls.id,
          applicantName: input.applicantName,
          dateOfBirth: toDateColumn(input.dateOfBirth),
          guardianName: input.guardianName,
          guardianPhone: input.guardianPhone,
          applicantEmail: input.applicantEmail,
          source: "online",
        },
      });
    } catch (err) {
      translateDbError(err, { conflict: "An application for this child is already waiting for review" });
    }
    return { id: app.publicId, status: app.status, submittedAt: app.createdAt.toISOString() };
  });
}

