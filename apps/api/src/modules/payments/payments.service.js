import { createHash } from "node:crypto";
import { prisma } from "../../db/prisma.js";
import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { formatMoney, moneyFromDb, parseMoney } from "../../lib/money.js";
import { outstandingPaise, recordPayment, yearOrThrow, lockStudent } from "../fees/fees.service.js";
import { getProvider } from "./providers/index.js";
import { ORDER_EXPIRY_MINUTES } from "../../constants/payments.js";

const presentOrder = (o) => ({
  id: o.publicId,
  provider: o.provider,
  providerOrderId: o.providerOrderId,
  amount: formatMoney(moneyFromDb(o.amount)),
  status: o.status,
  reviewReason: o.reviewReason,
  createdAt: o.createdAt.toISOString(),
});

/** The webhook idempotency key: a fixed-length hash of the provider and event id, so it always fits the key format. */
const webhookKey = (provider, eventId) =>
  `wh-${createHash("sha256").update(`${provider}:${eventId}`).digest("hex").slice(0, 40)}`;

/** Starts an online payment for a student's outstanding fees. The provider confirms it later by webhook. */
export async function createPaymentOrder(tenantId, actorUserId, providerName, input, idempotencyKey) {
  const provider = getProvider(providerName);
  if (!provider) throw new AppError(400, ERROR_CODE.BAD_REQUEST, `Payment provider ${providerName} is not enabled`);
  const amount = parseMoney(input.amount);
  return withTenant(tenantId, async (tx) => {
    const student = await tx.student.findUnique({ where: { publicId: requirePublicId(input.studentId, "Student") } });
    if (!student) throw notFound("Student");
    const year = await yearOrThrow(tx, input.academicYearId);
    await lockStudent(tx, student.id);

    // A repeated request with the same key returns the order it created the first time.
    const hash = createHash("sha256").update(JSON.stringify([input.provider, input.studentId, input.academicYearId, input.amount])).digest("hex");
    const prior = await tx.idempotencyKey.findUnique({ where: { tenantId_key: { tenantId: BigInt(tenantId), key: idempotencyKey } } });
    if (prior) {
      if (prior.requestHash !== hash) throw new AppError(422, ERROR_CODE.UNPROCESSABLE, "This Idempotency-Key was used for a different order");
      return prior.response;
    }

    const outstanding = await outstandingPaise(tx, student.id, year.id);
    if (outstanding <= 0n || amount > outstanding) {
      throw new AppError(422, ERROR_CODE.UNPROCESSABLE, `Amount must be between 0.01 and the outstanding ${formatMoney(outstanding < 0n ? 0n : outstanding)}`);
    }
    const { providerOrderId } = await provider.createOrder({ amountPaise: amount });
    const order = await tx.paymentOrder.create({
      data: {
        tenantId: BigInt(tenantId),
        studentId: student.id,
        academicYearId: year.id,
        provider: provider.name,
        providerOrderId,
        amount: formatMoney(amount),
      },
    });
    const presented = presentOrder(order);
    await tx.idempotencyKey.create({
      data: { tenantId: BigInt(tenantId), key: idempotencyKey, scope: "payment_order.create", requestHash: hash, response: presented },
    });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "payment_order.create", entity: "payment_order", entityId: order.id,
      detail: { provider: provider.name, amount: formatMoney(amount) },
    });
    return presented;
  });
}

export async function getPaymentOrder(tenantId, orderPublicId) {
  return withTenant(tenantId, async (tx) => {
    const order = await tx.paymentOrder.findUnique({ where: { publicId: requirePublicId(orderPublicId, "Payment order") } });
    if (!order) throw notFound("Payment order");
    return presentOrder(order);
  });
}

/**
 * Handles one webhook delivery. The signature is checked first. Then the school is found from the order,
 * and the event and its effect are written in one transaction. A repeated event finds its id already
 * recorded and does nothing, so each payment is recorded once however often the provider retries.
 */
export async function handleWebhook(providerName, rawBody, signature) {
  const provider = getProvider(providerName);
  if (!provider) throw notFound("Payment provider");
  if (!provider.verifySignature(rawBody, signature)) {
    throw new AppError(401, ERROR_CODE.UNAUTHENTICATED, "Invalid webhook signature");
  }

  let event;
  try {
    event = provider.parseEvent(rawBody);
  } catch {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "Malformed webhook body");
  }

  const [found] = await prisma.$queryRaw`SELECT platform.resolve_payment_order_tenant(${provider.name}, ${event.providerOrderId}) AS tenant_id`;
  if (!found?.tenant_id) return { status: "ignored", reason: "unknown order" };
  const tenantId = found.tenant_id;

  return withTenant(tenantId, async (tx) => {
    const recorded = await tx.$executeRaw`
      INSERT INTO payment_events (tenant_id, provider, event_id, event_type, provider_order_id)
      VALUES (${tenantId}, ${provider.name}, ${event.eventId}, ${event.type}, ${event.providerOrderId})
      ON CONFLICT (provider, event_id) DO NOTHING`;
    if (recorded === 0) return { status: "duplicate" };
    if (event.type !== "payment.captured") return { status: "recorded" };

    const order = await tx.paymentOrder.findUnique({
      where: { provider_providerOrderId: { provider: provider.name, providerOrderId: event.providerOrderId } },
    });
    // Expired orders can still settle: money the provider captured is never dropped.
    if (order.status === "paid" || order.status === "needs_review") return { status: "already_settled" };

    if (moneyFromDb(order.amount) !== event.amountPaise) {
      await tx.paymentOrder.update({
        where: { id: order.id },
        data: { status: "needs_review", reviewReason: "Captured amount differs from the order", settledAt: new Date() },
      });
      return { status: "needs_review" };
    }

    const student = await tx.student.findUnique({ where: { id: order.studentId } });
    const year = await tx.academicYear.findUnique({ where: { id: order.academicYearId } });
    try {
      const { receipt } = await recordPayment(
        tx, tenantId, null,
        {
          studentId: student.publicId,
          academicYearId: year.publicId,
          amount: formatMoney(event.amountPaise),
          mode: "online",
          // A payment id is normally present. The event id is a stable fallback so the reference rule holds.
          reference: event.paymentId ?? event.eventId,
        },
        webhookKey(provider.name, event.eventId),
        { settlingOrderId: order.id },
      );
      const receiptRow = await tx.receipt.findUnique({ where: { publicId: receipt.id } });
      await tx.paymentOrder.update({
        where: { id: order.id },
        data: { status: "paid", receiptId: receiptRow.id, settledAt: new Date() },
      });
      return { status: "paid", receiptNo: receipt.receiptNo };
    } catch (err) {
      // The payment cannot be applied as it stands (for example, the balance was paid another way).
      // Keep the money on record for an office review instead of failing the webhook forever.
      if (err instanceof AppError && (err.status === 422 || err.status === 409)) {
        await tx.paymentOrder.update({
          where: { id: order.id },
          data: { status: "needs_review", reviewReason: err.message.slice(0, 200), settledAt: new Date() },
        });
        return { status: "needs_review" };
      }
      throw err;
    }
  });
}

/** Marks orders that were never paid as expired, so they stop holding the student's ledger. */
export async function expireStaleOrders(tenantId, now = new Date()) {
  const cutoff = new Date(now.getTime() - ORDER_EXPIRY_MINUTES * 60_000);
  return withTenant(tenantId, async (tx) => {
    const r = await tx.paymentOrder.updateMany({
      where: { status: "created", createdAt: { lt: cutoff } },
      data: { status: "expired", settledAt: now },
    });
    return r.count;
  });
}
