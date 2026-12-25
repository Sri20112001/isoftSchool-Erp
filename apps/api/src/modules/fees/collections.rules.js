// Pure rules for the daily collection summary. Money is BigInt paise; the caller formats it.
// Every mode a receipt can have, including online payments from the portal.
export const SUMMARY_MODES = Object.freeze(["cash", "bank", "upi", "cheque", "card", "online"]);

/**
 * liveRows: [{ mode, paise }] for receipts created on the day and not voided since.
 * voidedRows: [{ paise }] for receipts voided on the day, whenever they were created.
 * Voided amounts are reported apart from the total, so an office can see what was reversed.
 */
export function summariseCollections(liveRows, voidedRows) {
  const byMode = new Map(SUMMARY_MODES.map((m) => [m, { mode: m, count: 0, paise: 0n }]));
  for (const r of liveRows) {
    const entry = byMode.get(r.mode) ?? { mode: r.mode, count: 0, paise: 0n };
    entry.count += 1;
    entry.paise += r.paise;
    byMode.set(r.mode, entry);
  }
  const modes = [...byMode.values()];
  const total = modes.reduce((acc, e) => ({ count: acc.count + e.count, paise: acc.paise + e.paise }), { count: 0, paise: 0n });
  const voided = voidedRows.reduce((acc, r) => ({ count: acc.count + 1, paise: acc.paise + r.paise }), { count: 0, paise: 0n });
  return { byMode: modes, total, voided };
}
