import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { translateDbError } from "../../lib/db-errors.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { formatMoney, moneyFromDb, parseMoney, parseSignedMoney } from "../../lib/money.js";
import { enqueueReceiptNotifications } from "../notifications/notifications.service.js";
import { requestHash } from "../../lib/idempotency.js";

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

export async function yearOrThrow(tx, publicId) {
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
export async function lockStudent(tx, studentId) {
  await tx.$queryRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;
}

/**
 * Everything that moves a student's balance for one year, in paise:
 * charges, adjustments and waivers (signed, so a waiver lowers the balance), and live receipts.
 */
async function ledgerTotals(tx, studentId, academicYearId) {
  const charged = await tx.feeCharge.aggregate({ where: { studentId, academicYearId }, _sum: { amount: true } });
  const entries = await tx.feeAdjustment.aggregate({ where: { studentId, academicYearId }, _sum: { amount: true } });
  const paid = await tx.receipt.aggregate({
    where: { studentId, academicYearId, voidedAt: null },
    _sum: { amount: true },
  });
  const c = moneyFromDb(charged._sum.amount ?? 0);
  const a = moneyFromDb(entries._sum.amount ?? 0);
  const p = moneyFromDb(paid._sum.amount ?? 0);
  return { charged: c, entries: a, paid: p, outstanding: c + a - p };
}

export async function outstandingPaise(tx, studentId, academicYearId) {
  return (await ledgerTotals(tx, studentId, academicYearId)).outstanding;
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
    const adjustments = await tx.feeAdjustment.findMany({
      where: { studentId: student.id, academicYearId: year.id },
      include: { feeHead: true },
      orderBy: { createdAt: "asc" },
    });
    const receipts = await tx.receipt.findMany({
      where: { studentId: student.id, academicYearId: year.id },
      orderBy: { receiptSeq: "asc" },
    });
    const totals = await ledgerTotals(tx, student.id, year.id);
    const waived = adjustments
      .filter((a) => a.kind === "waiver")
      .reduce((sum, a) => sum + moneyFromDb(a.amount), 0n);
    const adjusted = adjustments
      .filter((a) => a.kind === "adjustment")
      .reduce((sum, a) => sum + moneyFromDb(a.amount), 0n);

    return {
      student: { id: student.publicId, studentCode: student.studentCode, fullName: student.fullName },
      academicYear: year.code,
      charges: charges.map((c) => ({ feeHead: presentHead(c.feeHead), amount: money(c.amount) })),
      adjustments: adjustments.map(presentEntry),
      receipts: receipts.map(presentReceipt),
      totals: {
        charged: formatMoney(totals.charged),
        adjustments: formatMoney(adjusted),
        waived: formatMoney(-waived),
        paid: formatMoney(totals.paid),
        outstanding: formatMoney(totals.outstanding),
      },
    };
  });
}

const presentEntry = (a) => ({
  id: a.publicId,
  kind: a.kind,
  feeHead: a.feeHead ? presentHead(a.feeHead) : undefined,
  amount: money(a.amount),
  reason: a.reason,
  createdAt: a.createdAt.toISOString(),
});

/**
 * Adds an adjustment (signed) or a waiver (forgives an amount) as a ledger entry.
 * Refused if it would take the fee head or the student's total below zero.
 */
async function addLedgerEntry(tenantId, actorUserId, studentPublicId, input, kind) {
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(studentPublicId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, input.academicYearId);
    const head = await tx.feeHead.findUnique({ where: { publicId: requirePublicId(input.feeHeadId, "Fee head") } });
    if (!head) throw notFound("Fee head");

    await lockStudent(tx, student.id);

    const chargeCount = await tx.feeCharge.count({
      where: { studentId: student.id, academicYearId: year.id, feeHeadId: head.id },
    });
    if (chargeCount === 0) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `No ${head.name} charge exists for this student and year`);
    }

    const delta = kind === "waiver" ? -parseMoney(input.amount) : parseSignedMoney(input.amount);

    const headCharged = await tx.feeCharge.aggregate({
      where: { studentId: student.id, academicYearId: year.id, feeHeadId: head.id },
      _sum: { amount: true },
    });
    const headEntries = await tx.feeAdjustment.aggregate({
      where: { studentId: student.id, academicYearId: year.id, feeHeadId: head.id },
      _sum: { amount: true },
    });
    const headNet = moneyFromDb(headCharged._sum.amount ?? 0) + moneyFromDb(headEntries._sum.amount ?? 0);
    if (headNet + delta < 0n) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `${head.name} would go below zero; it is ${formatMoney(headNet)} now`);
    }

    const totals = await ledgerTotals(tx, student.id, year.id);
    if (totals.outstanding + delta < 0n) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `The balance would go below zero; it is ${formatMoney(totals.outstanding)} now`);
    }

    let entry;
    try {
      entry = await tx.feeAdjustment.create({
        data: {
          tenantId: BigInt(tenantId),
          studentId: student.id,
          academicYearId: year.id,
          feeHeadId: head.id,
          kind,
          amount: formatMoney(delta),
          reason: input.reason,
          createdById: BigInt(actorUserId),
        },
        include: { feeHead: true },
      });
    } catch (err) {
      translateDbError(err, { notFound: "The user recording this entry no longer exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: `fee_${kind}.create`, entity: "student", entityId: student.id,
      detail: { academicYear: year.code, feeHead: head.code, amount: formatMoney(delta), reason: input.reason },
    });
    return presentEntry(entry);
  });
}

export const addAdjustment = (tenantId, actorUserId, studentPublicId, input) =>
  addLedgerEntry(tenantId, actorUserId, studentPublicId, input, "adjustment");

export const addWaiver = (tenantId, actorUserId, studentPublicId, input) =>
  addLedgerEntry(tenantId, actorUserId, studentPublicId, input, "waiver");

// ---- Receipts --------------------------------------------------------------

/**
 * Records a payment inside the caller's transaction. Used by the counter and by the payment webhook,
 * so both follow the same rules. Throws AppError before any write when it refuses, so a caller can
 * handle the refusal and keep its transaction. Returns { receipt, replayed }.
 */
export async function recordPayment(tx, tenantId, actorUserId, input, idempotencyKey, { settlingOrderId = null } = {}) {
  const hash = requestHash(input);
  const student = await tx.student.findUnique({ where: { publicId: requirePublicId(input.studentId, "Student") } });
  if (!student) throw notFound("Student");
  const year = await yearOrThrow(tx, input.academicYearId);

  await lockStudent(tx, student.id);

  if (idempotencyKey) {
    const prior = await tx.idempotencyKey.findUnique({
      where: { tenantId_key: { tenantId: BigInt(tenantId), key: idempotencyKey } },
    });
    if (prior) {
      if (prior.requestHash !== hash) {
        throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "This Idempotency-Key was used for a different payment");
      }
      return { receipt: prior.response, replayed: true };
    }
  }

  const outstanding = await outstandingPaise(tx, student.id, year.id);
  const amount = parseMoney(input.amount);

  if (outstanding <= 0n) {
    throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "Nothing is outstanding for this student and year");
  }
  if (amount > outstanding) {
    throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Amount is more than the outstanding ${formatMoney(outstanding)}`);
  }
  if (input.reference && input.mode !== "cash") {
    const dup = await tx.receipt.findFirst({ where: { reference: input.reference, voidedAt: null } });
    if (dup) throw new AppError(409, ERROR_CODE.CONFLICT, "That bank or instrument reference is already recorded");
  }

  // A portal payment still in progress holds the ledger, so the counter cannot take money the parent is paying.
  const pending = await tx.paymentOrder.count({
    where: {
      studentId: student.id,
      academicYearId: year.id,
      status: "created",
      ...(settlingOrderId ? { id: { not: settlingOrderId } } : {}),
    },
  });
  if (pending > 0) {
    throw new AppError(409, ERROR_CODE.CONFLICT, "An online payment is pending for this student. Try again once it settles or expires.");
  }

  const seq = await nextReceiptSeq(tx, tenantId, year.code);
  let receipt;
  try {
    receipt = await tx.receipt.create({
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
  } catch (err) {
    translateDbError(err, { conflict: "That bank or instrument reference is already recorded" });
  }

  const presented = presentReceipt(receipt);
  await enqueueReceiptNotifications(tx, tenantId, { receipt, student });
  if (idempotencyKey) {
    await tx.idempotencyKey.create({
      data: {
        tenantId: BigInt(tenantId),
        key: idempotencyKey,
        scope: "receipt.create",
        requestHash: hash,
        response: presented,
      },
    });
  }
  await writeAudit(tx, {
    tenantId, actorUserId, action: "receipt.create", entity: "receipt", entityId: receipt.id,
    detail: { receiptNo: receipt.receiptNo, amount: formatMoney(amount), mode: input.mode },
  });
  return { receipt: presented, replayed: false };
}

/**
 * Records a payment at the counter. With an idempotency key, a repeat of the same request returns the
 * first receipt and records nothing new. The key is stored in the same transaction as the receipt.
 */
export function collectPayment(tenantId, actorUserId, input, idempotencyKey) {
  return withTenant(tenantId, (tx) => recordPayment(tx, tenantId, actorUserId, input, idempotencyKey));
}

/** Receipt data for the PDF: the receipt, the student, and the school's logo if one is set. */
export async function getReceiptForPrint(tenantId, receiptPublicId) {
  return withTenant(tenantId, async (tx) => {
    const receipt = await tx.receipt.findUnique({ where: { publicId: requirePublicId(receiptPublicId, "Receipt") } });
    if (!receipt) throw notFound("Receipt");
    const student = await tx.student.findUnique({ where: { id: receipt.studentId } });
    const logo = await tx.schoolLogo.findUnique({ where: { tenantId: BigInt(tenantId) } });
    return {
      receipt: presentReceipt(receipt),
      student: { studentCode: student.studentCode, fullName: student.fullName },
      logo: logo ? { contentType: logo.contentType, data: Buffer.from(logo.data) } : null,
    };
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

/** Amount received so far for a student and year, in paise. Voided receipts do not count. */
export async function paidPaise(tx, studentId, academicYearId) {
  const r = await tx.receipt.aggregate({ where: { studentId, academicYearId, voidedAt: null }, _sum: { amount: true } });
  return moneyFromDb(r._sum.amount ?? 0);
}

/**
 * The fee structure for one class in one year: each fee head with its amount, and the total.
 * Amounts come from the fee plans. Returns plain strings so the caller can print them directly.
 */
export async function feeStructureFor(tx, academicYear, schoolClass) {
  const plans = await tx.feePlan.findMany({
    where: { academicYearId: academicYear.id, classId: schoolClass.id },
    include: { feeHead: true },
    orderBy: { feeHead: { code: "asc" } },
  });
  const lines = plans.map((p) => ({
    code: p.feeHead.code,
    name: p.feeHead.name,
    paise: moneyFromDb(p.amount),
  }));
  const totalPaise = lines.reduce((sum, l) => sum + l.paise, 0n);
  return {
    academicYear: academicYear.code,
    className: schoolClass.name,
    lines: lines.map((l) => ({ code: l.code, name: l.name, amount: formatMoney(l.paise) })),
    total: formatMoney(totalPaise),
  };
}

/** Fee structure and the school logo, for printing. */
export async function feeStructureForPrint(tenantId, academicYearPublicId, classPublicId) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, academicYearPublicId);
    const schoolClass = await tx.schoolClass.findUnique({ where: { publicId: requirePublicId(classPublicId, "Class") } });
    if (!schoolClass) throw notFound("Class");
    const structure = await feeStructureFor(tx, year, schoolClass);
    const logo = await tx.schoolLogo.findUnique({ where: { tenantId: BigInt(tenantId) } });
    return { structure, logo: logo ? { contentType: logo.contentType, data: Buffer.from(logo.data) } : null };
  });
}

