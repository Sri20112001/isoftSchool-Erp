import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { DEFAULT_TIME_ZONE } from "../../constants/school.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { dateOnly, toDateColumn } from "../../lib/validate.js";
import { formatMoney, moneyFromDb, parseMoney } from "../../lib/money.js";
import { todayIn } from "../../lib/school-time.js";
import { lockStudent, outstandingPaise, paidPaise, yearOrThrow } from "./fees.service.js";
import { instalmentStatus, validateSchedule } from "./instalments.rules.js";

/** The year's balance, what has been paid, and each instalment's status. Used by staff and by the parent portal. */
export async function duesFor(tx, student, year) {
  const outstanding = await outstandingPaise(tx, student.id, year.id);
  const paid = await paidPaise(tx, student.id, year.id);
  const rows = await tx.instalment.findMany({
    where: { studentId: student.id, academicYearId: year.id },
    orderBy: { seq: "asc" },
  });
  const schedule = rows.map((r) => ({ seq: r.seq, dueOn: dateOnly(r.dueOn), amountPaise: moneyFromDb(r.amount) }));
  const statuses = instalmentStatus(schedule, paid, todayIn(DEFAULT_TIME_ZONE));
  return {
    academicYear: year.code,
    outstanding: formatMoney(outstanding),
    paid: formatMoney(paid),
    instalments: statuses.map((s) => ({
      seq: s.seq,
      dueOn: s.dueOn,
      amount: formatMoney(s.amountPaise),
      status: s.status,
      graceUntil: s.graceUntil,
    })),
  };
}

export async function getInstalments(tenantId, studentPublicId, yearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(studentPublicId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, yearPublicId);
    return duesFor(tx, student, year);
  });
}

/** Replaces a student's plan for a year. The plan must add up to the year's current outstanding balance. */
export async function setInstalments(tenantId, actorUserId, studentPublicId, yearPublicId, items) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(studentPublicId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, yearPublicId);
    await lockStudent(tx, student.id);

    const outstanding = await outstandingPaise(tx, student.id, year.id);
    const parsed = items.map((i) => ({ dueOn: i.dueOn, amountPaise: parseMoney(i.amount) }));
    const errors = validateSchedule(parsed, outstanding);
    if (errors.length > 0) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, errors[0], { details: errors });
    }

    await tx.instalment.deleteMany({ where: { studentId: student.id, academicYearId: year.id } });
    await tx.instalment.createMany({
      data: parsed.map((p, i) => ({
        tenantId: BigInt(tenantId),
        studentId: student.id,
        academicYearId: year.id,
        seq: i + 1,
        dueOn: toDateColumn(p.dueOn),
        amount: formatMoney(p.amountPaise),
      })),
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "instalments.set", entity: "student", entityId: student.id,
      detail: { academicYear: year.code, count: parsed.length },
    });
    return duesFor(tx, student, year);
  });
}
