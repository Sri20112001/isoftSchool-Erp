import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { translateDbError } from "../../lib/db-errors.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { formatMoney, moneyFromDb, parseMoney } from "../../lib/money.js";

const money = (decimal) => formatMoney(moneyFromDb(decimal));

const presentHead = (h) => ({ id: h.publicId, code: h.code, name: h.name });

const presentReceipt = (r) => ({
  id: r.publicId,
  receiptNo: r.receiptNo,
  academicYear: r.academicYear,
  amount: money(r.amount),
  mode: r.mode,
  reference: r.reference,
  createdAt: r.createdAt.toISOString(),
  voidedAt: r.voidedAt ? r.voidedAt.toISOString() : null,
  voidReason: r.voidReason,
});

async function yearOrThrow(tx, publicId) {
  const year = await tx.academicYear.findUnique({
    where: { publicId: requirePublicId(publicId, "Academic year") },
  });
  if (!year) throw notFound("Academic year");
  return year;
}

/**
 * Locks the student row until the transaction ends. Two payments for one student
 * then run one after the other, so each sees the balance the other left behind.
 */
async function lockStudent(tx, studentId) {
  await tx.$queryRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;
}

/** Charges less non-voided receipts for one student and year, in paise. */
async function outstandingPaise(tx, studentId, academicYearId) {
  const charged = await tx.feeCharge.aggregate({
    where: { studentId, academicYearId },
    _sum: { amount: true },
  });
  const paid = await tx.receipt.aggregate({
    where: { studentId, academicYearId, voidedAt: null },
    _sum: { amount: true },
  });
  return moneyFromDb(charged._sum.amount ?? 0) - moneyFromDb(paid._sum.amount ?? 0);
}

/**
 * Next receipt number for a school and year. The upsert takes a row lock inside
 * the transaction, so a rolled-back receipt gives its number back: no gaps.
 */
async function nextReceiptSeq(tx, tenantId, academicYear) {
  const row = await tx.receiptCounter.upsert({
    where: { tenantId_academicYear: { tenantId: BigInt(tenantId), academicYear } },
    create: { tenantId: BigInt(tenantId), academicYear, lastValue: 1n },
    update: { lastValue: { increment: 1n } },
  });
  return row.lastValue;
}

// ---- Fee heads -------------------------------------------------------------

export async function listFeeHeads(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.feeHead.findMany({ orderBy: { code: "asc" } });
    return rows.map(presentHead);
  });
}

export async function createFeeHead(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    let head;
    try {
      head = await tx.feeHead.create({ data: { tenantId: BigInt(tenantId), code: input.code, name: input.name } });
    } catch (err) {
      translateDbError(err, { conflict: "A fee head with that code already exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "fee_head.create", entity: "fee_head", entityId: head.id, detail: { code: head.code },
    });
    return presentHead(head);
  });
}

// ---- Fee plans -------------------------------------------------------------

export async function listPlans(tenantId, academicYearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, academicYearPublicId);
    const rows = await tx.feePlan.findMany({
      where: { academicYearId: year.id },
      include: { feeHead: true, schoolClass: true },
      orderBy: [{ schoolClass: { ordinal: "asc" } }, { feeHead: { code: "asc" } }],
    });
    return rows.map((r) => ({
      classId: r.schoolClass.publicId,
      className: r.schoolClass.name,
      feeHeadId: r.feeHead.publicId,
      feeHead: r.feeHead.name,
      amount: money(r.amount),
    }));
  });
}

/** Sets the amounts for one class in one year. Charges already generated are not changed. */
export async function upsertPlan(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, input.academicYearId);
    const cls = await tx.schoolClass.findUnique({ where: { publicId: requirePublicId(input.classId, "Class") } });
    if (!cls) throw notFound("Class");

    for (const item of input.items) {
      const head = await tx.feeHead.findUnique({ where: { publicId: requirePublicId(item.feeHeadId, "Fee head") } });
      if (!head) throw notFound("Fee head");
      const amount = formatMoney(parseMoney(item.amount));
      await tx.feePlan.upsert({
        where: {
          tenantId_academicYearId_classId_feeHeadId: {
            tenantId: BigInt(tenantId), academicYearId: year.id, classId: cls.id, feeHeadId: head.id,
          },
        },
        create: { tenantId: BigInt(tenantId), academicYearId: year.id, classId: cls.id, feeHeadId: head.id, amount },
        update: { amount },
      });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "fee_plan.upsert", entity: "class", entityId: cls.id,
      detail: { academicYear: year.code, class: cls.name, heads: input.items.length },
    });
    return { classId: cls.publicId, items: input.items.length };
  });
}

// ---- Charges ---------------------------------------------------------------

/**
 * Creates one charge per active enrolled student per plan line for the year.
 * Safe to run again: existing charges are skipped. Students whose class has no plan are counted, not charged.
 */
export async function generateCharges(tenantId, actorUserId, academicYearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, academicYearPublicId);
    const plans = await tx.feePlan.findMany({
      where: { academicYearId: year.id, amount: { gt: 0 } },
    });
    const byClass = new Map();
    for (const p of plans) {
      const key = String(p.classId);
      if (!byClass.has(key)) byClass.set(key, []);
      byClass.get(key).push(p);
    }

    const enrolments = await tx.enrollment.findMany({
      where: { academicYearId: year.id, student: { status: "active" } },
      include: { section: true },
    });

    const data = [];
    let withoutPlan = 0;
    for (const e of enrolments) {
      const lines = byClass.get(String(e.section.classId));
      if (!lines) {
        withoutPlan += 1;
        continue;
      }
      for (const p of lines) {
        data.push({
          tenantId: BigInt(tenantId),
          studentId: e.studentId,
          academicYearId: year.id,
          feeHeadId: p.feeHeadId,
          amount: p.amount,
        });
      }
    }

    const result = data.length ? await tx.feeCharge.createMany({ data, skipDuplicates: true }) : { count: 0 };
    await writeAudit(tx, {
      tenantId, actorUserId, action: "fee_charges.generate", entity: "academic_year", entityId: year.id,
      detail: { academicYear: year.code, created: result.count, enrolments: enrolments.length, enrolmentsWithoutPlan: withoutPlan },
    });
    return { created: result.count, enrolments: enrolments.length, enrolmentsWithoutPlan: withoutPlan };
  });
}

// ---- Student ledger --------------------------------------------------------

export async function getStudentFees(tenantId, studentPublicId, academicYearPublicId) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(studentPublicId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, academicYearPublicId);

    const charges = await tx.feeCharge.findMany({
      where: { studentId: student.id, academicYearId: year.id },
      include: { feeHead: true },
      orderBy: { feeHead: { code: "asc" } },
    });
    const receipts = await tx.receipt.findMany({
      where: { studentId: student.id, academicYearId: year.id },
      orderBy: { receiptSeq: "asc" },
    });

    const charged = charges.reduce((sum, c) => sum + moneyFromDb(c.amount), 0n);
    const paid = receipts
      .filter((r) => !r.voidedAt)
      .reduce((sum, r) => sum + moneyFromDb(r.amount), 0n);

    return {
      student: { id: student.publicId, studentCode: student.studentCode, fullName: student.fullName },
      academicYear: year.code,
      charges: charges.map((c) => ({ feeHead: presentHead(c.feeHead), amount: money(c.amount) })),
      receipts: receipts.map(presentReceipt),
      totals: {
        charged: formatMoney(charged),
        paid: formatMoney(paid),
        outstanding: formatMoney(charged - paid),
      },
    };
  });
}

// ---- Receipts --------------------------------------------------------------

export async function collectPayment(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(input.studentId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, input.academicYearId);

    await lockStudent(tx, student.id);
    const outstanding = await outstandingPaise(tx, student.id, year.id);
    const amount = parseMoney(input.amount);

    if (outstanding <= 0n) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Nothing is outstanding for this student and year");
    }
    if (amount > outstanding) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Amount is more than the outstanding ${formatMoney(outstanding)}`);
    }

    const seq = await nextReceiptSeq(tx, tenantId, year.code);
    const receipt = await tx.receipt.create({
      data: {
        tenantId: BigInt(tenantId),
        academicYear: year.code,
        receiptSeq: seq,
        receiptNo: `RC/${year.code}/${String(seq).padStart(6, "0")}`,
        amount: formatMoney(amount),
        studentId: student.id,
        academicYearId: year.id,
        mode: input.mode,
        reference: input.reference ?? null,
      },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "receipt.create", entity: "receipt", entityId: receipt.id,
      detail: { receiptNo: receipt.receiptNo, amount: formatMoney(amount), mode: input.mode },
    });
    return presentReceipt(receipt);
  });
}

/** Voids a receipt. Receipts are never deleted, so their numbers stay accounted for. */
export async function voidReceipt(tenantId, actorUserId, receiptPublicId, reason) {
  return withTenant(tenantId, async (tx) => {
    const found = await tx.receipt.findUnique({ where: { publicId: requirePublicId(receiptPublicId, "Receipt") } });
    if (!found) throw notFound("Receipt");

    await lockStudent(tx, found.studentId);
    // Read again under the lock: another request may have voided it while this one waited.
    const receipt = await tx.receipt.findUnique({ where: { id: found.id } });
    if (receipt.voidedAt) throw new AppError(409, ERROR_CODE.CONFLICT, "Receipt is already void");

    const updated = await tx.receipt.update({
      where: { id: receipt.id },
      data: { voidedAt: new Date(), voidReason: reason },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "receipt.void", entity: "receipt", entityId: receipt.id,
      detail: { receiptNo: receipt.receiptNo, amount: money(receipt.amount), reason },
    });
    return presentReceipt(updated);
  });
}
