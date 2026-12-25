import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSignedMoney, formatMoney } from "../../src/lib/money.js";
import { adjustmentInput, waiverInput } from "../../src/modules/fees/fees.schemas.js";

const yearId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const headId = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const base = { academicYearId: yearId, feeHeadId: headId, reason: "Sibling discount" };

test("signed money allows a leading minus and nothing else odd", () => {
  assert.equal(parseSignedMoney("-500"), -50000n);
  assert.equal(parseSignedMoney("250.5"), 25050n);
  assert.equal(parseSignedMoney("--5"), null);
  assert.equal(parseSignedMoney("-"), null);
  assert.equal(formatMoney(parseSignedMoney("-1.50")), "-1.50");
});

test("an adjustment may raise or lower a charge, but not be zero", () => {
  assert.equal(adjustmentInput.safeParse({ ...base, amount: "-1500" }).success, true);
  assert.equal(adjustmentInput.safeParse({ ...base, amount: "750" }).success, true);
  assert.equal(adjustmentInput.safeParse({ ...base, amount: "0" }).success, false);
  assert.equal(adjustmentInput.safeParse({ ...base, amount: "-0.00" }).success, false);
});

test("a waiver is positive on input; a negative waiver is refused", () => {
  assert.equal(waiverInput.safeParse({ ...base, amount: "6000" }).success, true);
  assert.equal(waiverInput.safeParse({ ...base, amount: "-6000" }).success, false);
  assert.equal(waiverInput.safeParse({ ...base, amount: "0" }).success, false);
});

test("every adjustment and waiver needs a real reason", () => {
  assert.equal(adjustmentInput.safeParse({ ...base, reason: "x" }).success, false);
  assert.equal(adjustmentInput.safeParse({ ...base, reason: "   " }).success, false);
  assert.equal(waiverInput.safeParse({ ...base, reason: "" }).success, false);
});
