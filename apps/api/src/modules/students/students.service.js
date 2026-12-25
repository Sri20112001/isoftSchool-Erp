import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { translateDbError } from "../../lib/db-errors.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { dateOnly, toDateColumn } from "../../lib/validate.js";
import { formatMoney, moneyFromDb, parseMoney } from "../../lib/money.js";
import { MAX_IMPORT_ROWS, validateImportRows } from "./students.import.js";

const presentStudent = (s) => ({
  id: s.publicId,
  studentCode: s.studentCode,
  fullName: s.fullName,
  dateOfBirth: dateOnly(s.dateOfBirth),
  guardianName: s.guardianName,
  guardianPhone: s.guardianPhone,
  status: s.status,
  createdAt: s.createdAt.toISOString(),
});

const presentEnrollment = (e) => ({
  id: e.publicId,
  academicYear: e.academicYear.code,
  className: e.section.schoolClass.name,
  sectionName: e.section.name,
  rollNo: e.rollNo,
});

export async function listStudents(tenantId, query) {
  const where = {};
  if (query.status) where.status = query.status;
  if (query.q) {
    where.OR = [
      { fullName: { contains: query.q, mode: "insensitive" } },
      { studentCode: { contains: query.q, mode: "insensitive" } },
    ];
  }
  if (query.academicYearId || query.sectionId) {
    where.enrollments = {
      some: {
        ...(query.academicYearId ? { academicYear: { publicId: query.academicYearId } } : {}),
        ...(query.sectionId ? { section: { publicId: query.sectionId } } : {}),
      },
    };
  }
  const skip = (query.page - 1) * query.pageSize;
  return withTenant(tenantId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.student.findMany({ where, orderBy: { fullName: "asc" }, skip, take: query.pageSize }),
      tx.student.count({ where }),
    ]);
    return { items: rows.map(presentStudent), page: query.page, pageSize: query.pageSize, total };
  });
}

export async function getStudent(tenantId, publicId) {
  const id = requirePublicId(publicId, "Student");
  return withTenant(tenantId, async (tx) => {
    const s = await tx.student.findUnique({
      where: { publicId: id },
      include: {
        enrollments: {
          include: { academicYear: true, section: { include: { schoolClass: true } } },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!s) throw notFound("Student");
    return { ...presentStudent(s), enrollments: s.enrollments.map(presentEnrollment) };
  });
}

export async function createStudent(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    let s;
    try {
      s = await tx.student.create({
        data: {
          tenantId: BigInt(tenantId),
          studentCode: input.studentCode,
          fullName: input.fullName,
          dateOfBirth: toDateColumn(input.dateOfBirth),
          guardianName: input.guardianName ?? null,
          guardianPhone: input.guardianPhone ?? null,
        },
      });
    } catch (err) {
      translateDbError(err, { conflict: "A student with that code already exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "student.create", entity: "student", entityId: s.id,
      detail: { studentCode: s.studentCode },
    });
    return presentStudent(s);
  });
}

export async function updateStudent(tenantId, actorUserId, publicId, input) {
  const id = requirePublicId(publicId, "Student");
  return withTenant(tenantId, async (tx) => {
    const current = await tx.student.findUnique({ where: { publicId: id } });
    if (!current) throw notFound("Student");
    const data = {};
    if (input.fullName !== undefined) data.fullName = input.fullName;
    if (input.dateOfBirth !== undefined) data.dateOfBirth = toDateColumn(input.dateOfBirth);
    if (input.guardianName !== undefined) data.guardianName = input.guardianName;
    if (input.guardianPhone !== undefined) data.guardianPhone = input.guardianPhone;
    if (input.status !== undefined) data.status = input.status;
    const s = await tx.student.update({ where: { id: current.id }, data });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "student.update", entity: "student", entityId: s.id,
      detail: { fields: Object.keys(data) },
    });
    return presentStudent(s);
  });
}

export async function enrollStudent(tenantId, actorUserId, studentPublicId, input) {
  const studentId = requirePublicId(studentPublicId, "Student");
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: studentId } });
    if (!student) throw notFound("Student");
    if (student.status !== "active") {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Only active students can be enrolled");
    }
    const year = await tx.academicYear.findUnique({ where: { publicId: requirePublicId(input.academicYearId, "Academic year") } });
    if (!year) throw notFound("Academic year");
    const section = await tx.section.findUnique({
      where: { publicId: requirePublicId(input.sectionId, "Section") },
      include: { schoolClass: true },
    });
    if (!section) throw notFound("Section");

    let e;
    try {
      e = await tx.enrollment.create({
        data: {
          tenantId: BigInt(tenantId),
          academicYearId: year.id,
          studentId: student.id,
          sectionId: section.id,
          rollNo: input.rollNo ?? null,
        },
        include: { academicYear: true, section: { include: { schoolClass: true } } },
      });
    } catch (err) {
      translateDbError(err, { conflict: "Already enrolled this year, or that roll number is taken in the section" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "enrollment.create", entity: "enrollment", entityId: e.id,
      detail: { academicYear: year.code, class: section.schoolClass.name, section: section.name },
    });
    return presentEnrollment(e);
  });
}

class DryRunRollback extends Error {}

const OPENING_CODE = "OPENING";

/** Sets a student's opening balance for a year. Refused if the figure changes once payments or adjustments exist. */
async function applyOpeningBalance(tx, tenantId, student, year, paise, rowNo) {
  const head = await tx.feeHead.upsert({
    where: { tenantId_code: { tenantId, code: OPENING_CODE } },
    create: { tenantId, code: OPENING_CODE, name: "Opening balance" },
    update: {},
  });
  const amount = formatMoney(paise);
  const key = {
    tenantId_studentId_academicYearId_feeHeadId: {
      tenantId, studentId: student.id, academicYearId: year.id, feeHeadId: head.id,
    },
  };
  const existing = await tx.feeCharge.findUnique({ where: key });
  if (!existing) {
    await tx.feeCharge.create({
      data: { tenantId, studentId: student.id, academicYearId: year.id, feeHeadId: head.id, amount },
    });
    return;
  }
  if (moneyFromDb(existing.amount) === paise) return;
  const movements =
    (await tx.receipt.count({ where: { studentId: student.id, academicYearId: year.id } })) +
    (await tx.feeAdjustment.count({ where: { studentId: student.id, academicYearId: year.id } }));
  if (movements > 0) {
    throw new AppError(
      409,
      ERROR_CODE.CONFLICT,
      `Row ${rowNo}: opening balance differs from the stored one, and this student already has payments or adjustments this year`,
    );
  }
  await tx.feeCharge.update({ where: { id: existing.id }, data: { amount } });
}

/**
 * Imports students, enrolments and opening balances as one transaction. Any failure rolls back the
 * whole file. With dryRun the transaction always rolls back, so the counts show what a real run would do.
 * The response reconciles the file's opening balances with the ledger after the import.
 */
export async function importStudents(tenantId, actorUserId, rawRows, { dryRun }) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "rows must be a non-empty array");
  }
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, `Import at most ${MAX_IMPORT_ROWS} rows at a time`);
  }
  const plan = validateImportRows(rawRows);
  if (!plan.ok) {
    throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "The file has errors", { details: plan.errors });
  }

  const summary = { students: { created: 0, updated: 0 }, enrollments: { created: 0, updated: 0 } };
  let fileTotal = 0n;
  let openingRows = 0;
  const pairs = [];
  let ledgerTotal = 0n;

  try {
    await withTenant(tenantId, async (tx) => {
      const tid = BigInt(tenantId);
      for (const row of plan.rows) {
        const data = {
          fullName: row.fullName,
          dateOfBirth: toDateColumn(row.dateOfBirth),
          guardianName: row.guardianName ?? null,
          guardianPhone: row.guardianPhone ?? null,
        };
        const existing = await tx.student.findUnique({
          where: { tenantId_studentCode: { tenantId: tid, studentCode: row.studentCode } },
        });
        let student;
        if (existing) {
          student = await tx.student.update({ where: { id: existing.id }, data });
          summary.students.updated += 1;
        } else {
          student = await tx.student.create({ data: { ...data, tenantId: tid, studentCode: row.studentCode } });
          summary.students.created += 1;
        }

        let year = null;
        if (row.academicYearCode) {
          year = await tx.academicYear.findUnique({
            where: { tenantId_code: { tenantId: tid, code: row.academicYearCode } },
          });
          if (!year) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Row ${row.row}: unknown academic year ${row.academicYearCode}`);
        }

        if (row.openingBalance !== undefined) {
          const paise = parseMoney(row.openingBalance);
          if (paise > 0n) {
            await applyOpeningBalance(tx, tid, student, year, paise, row.row);
            fileTotal += paise;
            openingRows += 1;
            pairs.push([student.id, year.id]);
          }
        }

        if (!row.className) continue;
        const cls = await tx.schoolClass.findFirst({
          where: { name: { equals: row.className, mode: "insensitive" } },
        });
        if (!cls) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Row ${row.row}: unknown class ${row.className}`);
        const section = await tx.section.findFirst({
          where: { classId: cls.id, name: { equals: row.sectionName, mode: "insensitive" } },
        });
        if (!section) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Row ${row.row}: unknown section ${row.sectionName} in ${row.className}`);

        const enrollKey = {
          tenantId_academicYearId_studentId: { tenantId: tid, academicYearId: year.id, studentId: student.id },
        };
        const enrollData = { sectionId: section.id, rollNo: row.rollNo ?? null };
        try {
          const found = await tx.enrollment.findUnique({ where: enrollKey });
          if (found) {
            await tx.enrollment.update({ where: { id: found.id }, data: enrollData });
            summary.enrollments.updated += 1;
          } else {
            await tx.enrollment.create({
              data: { ...enrollData, tenantId: tid, academicYearId: year.id, studentId: student.id },
            });
            summary.enrollments.created += 1;
          }
        } catch (err) {
          if (err?.code === "P2002") {
            throw new AppError(409, ERROR_CODE.CONFLICT, `Row ${row.row}: roll ${row.rollNo} is already used in ${row.className} ${row.sectionName}`);
          }
          throw err;
        }
      }

      // Reconcile: sum the OPENING charges actually in the ledger for the rows this file touched.
      for (const [studentId, academicYearId] of pairs) {
        const sum = await tx.feeCharge.aggregate({
          where: { studentId, academicYearId, feeHead: { code: OPENING_CODE } },
          _sum: { amount: true },
        });
        ledgerTotal += moneyFromDb(sum._sum.amount ?? 0);
      }

      if (dryRun) throw new DryRunRollback();
      await writeAudit(tx, {
        tenantId, actorUserId, action: "students.import", entity: "student",
        detail: { rows: plan.rows.length, ...summary, openingRows, openingTotal: formatMoney(fileTotal) },
      });
    });
  } catch (err) {
    if (!(err instanceof DryRunRollback)) throw err;
  }

  const openingBalance = {
    rows: openingRows,
    fileTotal: formatMoney(fileTotal),
    ledgerTotal: formatMoney(ledgerTotal),
    reconciled: fileTotal === ledgerTotal,
  };
  return { dryRun: Boolean(dryRun), rows: plan.rows.length, ...summary, openingBalance };
}
