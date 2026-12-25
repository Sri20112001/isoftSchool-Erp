// Background worker: expires unpaid portal payments, sends queued messages, and refreshes school totals.
// Runs the same codebase as the API. Start it with `npm run worker`.
import { fileURLToPath } from "node:url";
import { prisma } from "./db/prisma.js";
import { dispatchTenant } from "./modules/notifications/notifications.service.js";
import { refreshAggregates } from "./modules/aggregates/aggregates.service.js";
import { expireStaleOrders } from "./modules/payments/payments.service.js";
import { WORKER_INTERVAL_MS, AGGREGATE_EVERY_RUNS } from "./constants/worker.js";

let runs = 0;

/** One pass over every active school. A failure in one school is logged and does not stop the others. */
export async function runOnce(now = new Date()) {
  runs += 1;
  const refreshTotals = runs % AGGREGATE_EVERY_RUNS === 1;
  const tenants = await prisma.tenant.findMany({ where: { status: "active" }, select: { id: true } });
  const report = [];
  for (const t of tenants) {
    const id = String(t.id);
    try {
      const expired = await expireStaleOrders(id, now);
      const messages = await dispatchTenant(id, now);
      if (refreshTotals) await refreshAggregates(id, now);
      report.push({ tenant: id, expired, ...messages });
    } catch (err) {
      console.error({ msg: "worker: school pass failed", tenant: id, error: String(err?.message ?? err) });
    }
  }
  return report;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  let stopping = false;
  const stop = async () => {
    stopping = true;
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  while (!stopping) {
    try {
      await runOnce();
    } catch (err) {
      console.error({ msg: "worker: pass failed", error: String(err?.message ?? err) });
    }
    await new Promise((resolve) => setTimeout(resolve, WORKER_INTERVAL_MS));
  }
}
