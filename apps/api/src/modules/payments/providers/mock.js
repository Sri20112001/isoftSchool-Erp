import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const event = z.object({
  id: z.string().min(1).max(120),
  type: z.string().min(1).max(60),
  order_id: z.string().min(1).max(120),
  payment_id: z.string().min(1).max(120).optional(),
  amount_paise: z.number().int().positive(),
});

/**
 * A stand-in gateway with the same shape as a real one: signed webhooks, an order id per payment,
 * and events with ids. Used by tests and local work. Refused in production by config.
 */
export function createMockProvider({ secret }) {
  const sign = (rawBody) => createHmac("sha256", secret).update(rawBody).digest("hex");
  return Object.freeze({
    name: "mock",
    async createOrder() {
      return { providerOrderId: `mock_order_${randomUUID()}` };
    },
    verifySignature(rawBody, signature) {
      if (typeof signature !== "string") return false;
      const expected = Buffer.from(sign(rawBody), "utf8");
      const given = Buffer.from(signature, "utf8");
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
    parseEvent(rawBody) {
      const e = event.parse(JSON.parse(rawBody.toString("utf8")));
      return {
        eventId: e.id,
        type: e.type,
        providerOrderId: e.order_id,
        paymentId: e.payment_id ?? null,
        amountPaise: BigInt(e.amount_paise),
      };
    },
    /** Test helper: the signature a real gateway would send for this body. */
    signBody: sign,
  });
}
