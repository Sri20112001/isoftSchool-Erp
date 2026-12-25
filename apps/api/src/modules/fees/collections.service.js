import { withTenant } from "../../db/with-tenant.js";
import { formatMoney, moneyFromDb } from "../../lib/money.js";
import { schoolDayBounds } from "../../lib/school-time.js";
import { summariseCollections } from "./collections.rules.js";

/**
 * The day's collections for one school. Totals only: no student names or receipt details.
 * A school day runs from midnight in the school's offset. Amounts are the receipts still live.
 */
export async function dailyCollections(tenantId, isoDate) {
  const { start, end } = schoolDayBounds(isoDate);
  return withTenant(tenantId, async (tx) => {
    const live = await tx.receipt.findMany({
      where: { createdAt: { gte: start, lt: end }, voidedAt: null },
      select: { mode: true, amount: true },
    });
    const voided = await tx.receipt.findMany({
      where: { voidedAt: { gte: start, lt: end } },
      select: { amount: true },
    });
    const s = summariseCollections(
      live.map((r) => ({ mode: r.mode, paise: moneyFromDb(r.amount) })),
      voided.map((r) => ({ paise: moneyFromDb(r.amount) })),
    );
    return {
      date: isoDate,
      byMode: s.byMode.map((e) => ({ mode: e.mode, count: e.count, amount: formatMoney(e.paise) })),
      total: { count: s.total.count, amount: formatMoney(s.total.paise) },
      voided: { count: s.voided.count, amount: formatMoney(s.voided.paise) },
    };
  });
}
