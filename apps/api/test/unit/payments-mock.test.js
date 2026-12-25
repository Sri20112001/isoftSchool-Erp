// The mock provider has the same shape as a real gateway, so the signature and parsing rules tested here
// are the ones a real adapter must also meet. No database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMockProvider } from "../../src/modules/payments/providers/mock.js";

const secret = "x".repeat(32);
const provider = createMockProvider({ secret });
const body = Buffer.from(JSON.stringify({ id: "evt_1", type: "payment.captured", order_id: "ord_1", payment_id: "pay_1", amount_paise: 150050 }));

test("accepts a body signed with the shared secret", () => {
  assert.equal(provider.verifySignature(body, provider.signBody(body)), true);
});

test("rejects a changed body, a wrong secret and a missing signature", () => {
  const sig = provider.signBody(body);
  const tampered = Buffer.from(body.toString().replace("150050", "1"));
  assert.equal(provider.verifySignature(tampered, sig), false);
  const other = createMockProvider({ secret: "y".repeat(32) }).signBody(body);
  assert.equal(provider.verifySignature(body, other), false);
  assert.equal(provider.verifySignature(body, undefined), false);
  assert.equal(provider.verifySignature(body, "short"), false);
});

test("parses a captured event into paise as BigInt", () => {
  const e = provider.parseEvent(body);
  assert.equal(e.eventId, "evt_1");
  assert.equal(e.providerOrderId, "ord_1");
  assert.equal(e.paymentId, "pay_1");
  assert.equal(e.amountPaise, 150050n);
});

test("payment id is optional and malformed bodies throw", () => {
  const noPay = Buffer.from(JSON.stringify({ id: "evt_2", type: "payment.failed", order_id: "ord_1", amount_paise: 1 }));
  assert.equal(provider.parseEvent(noPay).paymentId, null);
  assert.throws(() => provider.parseEvent(Buffer.from('{"id":"","type":"x"}')));
  assert.throws(() => provider.parseEvent(Buffer.from("not json")));
});
