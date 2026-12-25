import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE, } from "../../constants/platform.js";
import { ROLE } from "../../constants/permissions.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { yearOrThrow, feeStructureFor } from "../fees/fees.service.js";
import { duesFor } from "../fees/instalments.service.js";
import { createPaymentOrder } from "../payments/payments.service.js";

/**
 * A parent sees a student only through a guardian link. A student they are not linked to gets the same
 * 404 as a student that does not exist, so the response never reveals which children the school has.
 */
async function linkedStudent(tx, userId, studentPublicId) {
  const student = await tx.student.findUnique({ where: { publicId: requirePublicId(studentPublicId, "Student") } });
  if (!student) throw notFound("Student");
  const link = await tx.guardianLink.findFirst({ where: { userId: BigInt(userId), studentId: student.id } });
  if (!link) throw notFound("Student");
  return student;
}

export async function listLinkedStudents(tenantId, userId) {
  return withTenant(tenantId, async (tx) => {
    const links = await tx.guardianLink.findMany({ where: { userId: BigInt(userId) } });
    if (links.length === 0) return { items: [] };
    const students = await tx.student.findMany({
      where: { id: { in: links.map((l) => l.studentId) } },
      orderBy: { fullName: "asc" },
    });
    return {
      items: students.map((s) => ({ id: s.publicId, studentCode: s.studentCode, fullName: s.fullName, status: s.status })),
    };
  });
}

export async function getDues(tenantId, userId, studentPublicId, yearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const student = await linkedStudent(tx, userId, studentPublicId);
    const year = yearPublicId
      ? await yearOrThrow(tx, yearPublicId)
      : await tx.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) return { academicYear: null, outstanding: "0.00", paid: "0.00", instalments: [] };
    return duesFor(tx, student, year);
  });
}

/** Starts an online payment for a linked student. The amount is checked against that student's balance. */
export async function startPortalPayment(tenantId, userId, studentPublicId, input, idempotencyKey) {
  await withTenant(tenantId, (tx) => linkedStudent(tx, userId, studentPublicId));
  return createPaymentOrder(
    tenantId,
    userId,
    input.provider,
    { studentId: studentPublicId, academicYearId: input.academicYearId, amount: input.amount },
    idempotencyKey,
  );
}

/** Throws the same 404 as a missing receipt unless the receipt belongs to a linked student. */
export async function assertReceiptForParent(tenantId, userId, receiptPublicId) {
  return withTenant(tenantId, async (tx) => {
    const receipt = await tx.receipt.findUnique({ where: { publicId: requirePublicId(receiptPublicId, "Receipt") } });
    if (!receipt) throw notFound("Receipt");
    const link = await tx.guardianLink.findFirst({ where: { userId: BigInt(userId), studentId: receipt.studentId } });
    if (!link) throw notFound("Receipt");
    return true;
  });
}

/**
 * Staff link a parent account to a student. The account must already exist. A school membership with the
 * parent role is created if there is none; an existing membership with another role is refused.
 */
export async function linkGuardian(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(input.studentId, "Student") } });
    if (!student) throw notFound("Student");
    const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "No account exists for that email yet. The parent must have an account first.");
    }
    const membership = await tx.membership.findFirst({ where: { userId: user.id } });
    if (membership && membership.roleCode !== ROLE.PARENT) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "That account already has a different role at this school");
    }
    if (!membership) {
      await tx.membership.create({ data: { tenantId: BigInt(tenantId), userId: user.id, roleCode: ROLE.PARENT } });
    }
    const existing = await tx.guardianLink.findFirst({ where: { userId: user.id, studentId: student.id } });
    if (!existing) {
      await tx.guardianLink.create({ data: { tenantId: BigInt(tenantId), userId: user.id, studentId: student.id } });
      await writeAudit(tx, {
        tenantId, actorUserId, action: "guardian.link", entity: "student", entityId: student.id,
        detail: { email: user.email },
      });
    }
    return { studentId: student.publicId, email: user.email, linked: !existing };
  });
}

/** The fee structure for the class a linked student is enrolled in for the year. */
export async function feeStructureForChild(tenantId, userId, studentPublicId, yearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const student = await linkedStudent(tx, userId, studentPublicId);
    const year = yearPublicId
      ? await yearOrThrow(tx, yearPublicId)
      : await tx.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw notFound("Academic year");
    const enrollment = await tx.enrollment.findFirst({ where: { studentId: student.id, academicYearId: year.id } });
    if (!enrollment) throw notFound("Enrollment");
    const section = await tx.section.findUnique({ where: { id: enrollment.sectionId } });
    const schoolClass = await tx.schoolClass.findUnique({ where: { id: section.classId } });
    const structure = await feeStructureFor(tx, year, schoolClass);
    const logo = await tx.schoolLogo.findUnique({ where: { tenantId: BigInt(tenantId) } });
    return { structure, logo: logo ? { contentType: logo.contentType, data: Buffer.from(logo.data) } : null };
  });
}

