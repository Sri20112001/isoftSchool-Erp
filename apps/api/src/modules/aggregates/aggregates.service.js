import { prisma } from "../../db/prisma.js";
import { withTenant } from "../../db/with-tenant.js";
import { formatMoney, moneyFromDb } from "../../lib/money.js";
import { notFound } from "../../lib/public-id.js";

/**
 * Recomputes one school's totals for its current year and stores them in school_aggregates.
 * Only totals are stored, never student rows, so the group dashboard cannot reach student data.
 */
export async function refreshAggregates(tenantId, now = new Date()) {
  return withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: BigInt(tenantId) } });
    const year = await tx.academicYear.findFirst({ where: { isCurrent: true } });

    let collections = 0n;
    let outstanding = 0n;
    let admitted = 0;
    if (year) {
      const charges = await tx.feeCharge.aggregate({ where: { academicYearId: year.id }, _sum: { amount: true } });
      const entries = await tx.feeAdjustment.aggregate({ where: { academicYearId: year.id }, _sum: { amount: true } });
      const receipts = await tx.receipt.aggregate({
        where: { academicYearId: year.id, voidedAt: null },
        _sum: { amount: true },
      });
      collections = moneyFromDb(receipts._sum.amount ?? 0);
      outstanding = moneyFromDb(charges._sum.amount ?? 0) + moneyFromDb(entries._sum.amount ?? 0) - collections;
      admitted = await tx.admissionApplication.count({ where: { academicYearId: year.id, status: "admitted" } });
    }

    const values = {
      organisationId: tenant.organisationId ?? null,
      collections: formatMoney(collections),
      outstanding: formatMoney(outstanding),
      admittedCount: admitted,
      refreshedAt: now,
    };
    await tx.schoolAggregate.upsert({
      where: { tenantId: BigInt(tenantId) },
      update: values,
      create: { tenantId: BigInt(tenantId), ...values },
    });
    return values;
  });
}

/**
 * The group dashboard. Reads the narrow platform function, which returns totals for an organisation only
 * when the user is an owner of it. A non-owner gets the same 404 as a group that does not exist.
 */
export async function groupSummary(userId, orgCode) {
  const rows = await prisma.$queryRaw`SELECT * FROM platform.group_summary(${BigInt(userId)}, ${orgCode})`;
  if (rows.length === 0) throw notFound("Group");
  const r = rows[0];
  return {
    organisation: r.organisation_code,
    schoolsReporting: Number(r.schools),
    collections: r.collections,
    outstanding: r.outstanding,
    admitted: Number(r.admitted),
    refreshedAt: r.refreshed_at ? new Date(r.refreshed_at).toISOString() : null,
  };
}
