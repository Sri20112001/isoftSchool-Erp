import { test } from "node:test";
import assert from "node:assert/strict";
import { collectInput, planInput } from "../../src/modules/fees/fees.schemas.js";

const yearId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const classId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const headA = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const headB = "9b2e0c1e-3f4a-4d5b-8c6d-7e8f9a0b1c2d";
const studentId = "d9428888-122b-11e1-b85c-61cd3cbb3210";

test("a plan line needs a real amount, not a float", () => {
  assert.equal(planInput.safeParse({ academicYearId: yearId, classId, items: [{ feeHeadId: headA, amount: "12000.00" }] }).success, true);
  assert.equal(planInput.safeParse({ academicYearId: yearId, classId, items: [{ feeHeadId: headA, amount: 12000.5 }] }).success, false);
  assert.equal(planInput.safeParse({ academicYearId: yearId, classId, items: [{ feeHeadId: headA, amount: "12.345" }] }).success, false);
});

test("a fee head may appear only once in a plan", () => {
  const r = planInput.safeParse({
    academicYearId: yearId, classId,
    items: [{ feeHeadId: headA, amount: "100" }, { feeHeadId: headA, amount: "200" }],
  });
  assert.equal(r.success, false);
  assert.equal(planInput.safeParse({
    academicYearId: yearId, classId,
    items: [{ feeHeadId: headA, amount: "100" }, { feeHeadId: headB, amount: "200" }],
  }).success, true);
});

test("a receipt must be positive, in a known mode, and for a known student", () => {
  const base = { studentId, academicYearId: yearId, mode: "cash" };
  assert.equal(collectInput.safeParse({ ...base, amount: "500" }).success, true);
  assert.equal(collectInput.safeParse({ ...base, amount: "0" }).success, false);
  assert.equal(collectInput.safeParse({ ...base, amount: "-5" }).success, false);
  assert.equal(collectInput.safeParse({ ...base, amount: "500", mode: "crypto" }).success, false);
  assert.equal(collectInput.safeParse({ ...base, amount: "500", studentId: "not-a-uuid" }).success, false);
});

test("unknown fields are refused so nothing slips past validation", () => {
  assert.equal(collectInput.safeParse({
    studentId, academicYearId: yearId, amount: "500", mode: "cash", receiptNo: "RC/x/1",
  }).success, false);
});
