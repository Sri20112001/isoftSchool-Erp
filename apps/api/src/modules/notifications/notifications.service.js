import { withTenant } from "../../db/with-tenant.js";
import { BATCH_SIZE, LEASE_MINUTES } from "../../constants/notifications.js";
import { formatMoney, moneyFromDb } from "../../lib/money.js";
import { configuredChannels, senderFor } from "./channels.js";
import { nextAttemptAt, renderTemplate, shouldGiveUp } from "./notify.rules.js";

/**
 * Queues the receipt message for each linked parent (email) and for the guardian phone (WhatsApp).
 * Runs inside the payment's transaction, so a receipt and its messages commit or roll back together.
 */
export async function enqueueReceiptNotifications(tx, tenantId, { receipt, student }) {
  const tenant = await tx.tenant.findUnique({ where: { id: BigInt(tenantId) } });
  const links = await tx.guardianLink.findMany({ where: { studentId: student.id } });
  const parents = links.length
    ? await tx.user.findMany({ where: { id: { in: links.map((l) => l.userId) } } })
    : [];
  const payload = {
    schoolName: tenant.name,
    studentName: student.fullName,
    receiptNo: receipt.receiptNo,
    amount: formatMoney(moneyFromDb(receipt.amount)),
    mode: receipt.mode,
  };
  for (const parent of parents) {
    await tx.notification.create({
      data: { tenantId: BigInt(tenantId), channel: "email", recipient: parent.email, template: "receipt.created", payload },
    });
  }
  if (student.guardianPhone) {
    await tx.notification.create({
      data: { tenantId: BigInt(tenantId), channel: "whatsapp", recipient: student.guardianPhone, template: "receipt.created", payload },
    });
  }
}

/**
 * Sends one school's queued messages for every channel that has a sender.
 * Claiming leases each row (attempts up, next attempt pushed out) inside a short transaction, so no lock is
 * held while sending. A crashed worker's rows come back after the lease. Returns counts.
 */
export async function dispatchTenant(tenantId, now = new Date()) {
  const summary = { sent: 0, retried: 0, failed: 0 };
  for (const channel of configuredChannels()) {
    const sender = senderFor(channel);
    const claimed = await withTenant(tenantId, async (tx) => {
      const rows = await tx.$queryRaw`
        SELECT id, recipient, template, payload, attempts FROM notifications
        WHERE status = 'queued' AND channel = ${channel} AND next_attempt_at <= now()
        ORDER BY id LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED`;
      for (const r of rows) {
        await tx.notification.update({
          where: { id: r.id },
          data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + LEASE_MINUTES * 60_000) },
        });
      }
      return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
    });

    for (const row of claimed) {
      try {
        const message = renderTemplate(row.template, row.payload);
        await sender.send({ recipient: row.recipient, ...message });
        await withTenant(tenantId, (tx) =>
          tx.notification.update({ where: { id: row.id }, data: { status: "sent", sentAt: new Date(), lastError: null } }),
        );
        summary.sent += 1;
      } catch (err) {
        const message = String(err?.message ?? err).slice(0, 300);
        // A template that cannot be rendered will never succeed, so it stops at once.
        const permanent = message.startsWith("Unknown notification template") || message.includes(" is missing ");
        const giveUp = permanent || shouldGiveUp(row.attempts);
        await withTenant(tenantId, (tx) =>
          tx.notification.update({
            where: { id: row.id },
            data: giveUp
              ? { status: "failed", lastError: message }
              : { nextAttemptAt: nextAttemptAt(row.attempts, now), lastError: message },
          }),
        );
        if (giveUp) summary.failed += 1;
        else summary.retried += 1;
      }
    }
  }
  return summary;
}
