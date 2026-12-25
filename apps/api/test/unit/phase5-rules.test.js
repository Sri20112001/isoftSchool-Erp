// Pure Phase 5 rules: instalment plans, grace periods, school-zone dates, retry timing and templates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSchedule, instalmentStatus } from "../../src/modules/fees/instalments.rules.js";
import { todayIn, addDays } from "../../src/lib/school-time.js";
import { nextAttemptAt, renderTemplate, shouldGiveUp } from "../../src/modules/notifications/notify.rules.js";

const item = (dueOn, amountPaise) => ({ dueOn, amountPaise });

test("a plan must add up to the outstanding balance", () => {
  assert.deepEqual(validateSchedule([item("2027-01-10", 100n), item("2027-02-10", 100n)], 200n), []);
  assert.match(validateSchedule([item("2027-01-10", 100n)], 200n)[0], /add up/);
});

test("due dates must not go backwards and amounts must be positive", () => {
  const errs = validateSchedule([item("2027-02-10", 100n), item("2027-01-10", 100n)], 200n);
  assert.ok(errs.some((e) => /due before/.test(e)));
  const zero = validateSchedule([item("2027-01-10", 0n)], 0n);
  assert.ok(zero.some((e) => /more than zero/.test(e)));
});

test("a plan has between one and twelve instalments and real dates", () => {
  assert.ok(validateSchedule([], 0n).length > 0);
  const many = Array.from({ length: 13 }, (_, i) => item(`2027-01-${String(i + 1).padStart(2, "0")}`, 1n));
  assert.ok(validateSchedule(many, 13n).some((e) => /at most 12/.test(e)));
  assert.ok(validateSchedule([item("2027-02-30", 100n)], 100n).some((e) => /real due date/.test(e)));
});

test("an instalment is paid once cumulative payments reach its cumulative due", () => {
  const plan = [
    { seq: 1, dueOn: "2027-01-10", amountPaise: 100n },
    { seq: 2, dueOn: "2027-02-10", amountPaise: 100n },
  ];
  const [a, b] = instalmentStatus(plan, 100n, "2027-02-01");
  assert.equal(a.status, "paid");
  assert.equal(b.status, "due");
});

test("an unpaid instalment becomes overdue only after the grace period", () => {
  const plan = [{ seq: 1, dueOn: "2027-01-10", amountPaise: 100n }];
  assert.equal(instalmentStatus(plan, 0n, "2027-01-17")[0].status, "due");
  assert.equal(instalmentStatus(plan, 0n, "2027-01-18")[0].status, "overdue");
});

test("school dates follow the school's zone, not UTC", () => {
  const instant = new Date("2026-12-24T20:00:00Z"); // 01:30 on 25 Dec in India
  assert.equal(todayIn("Asia/Kolkata", instant), "2026-12-25");
  assert.equal(todayIn("UTC", instant), "2026-12-24");
  assert.equal(addDays("2027-01-31", 1), "2027-02-01");
});

test("retries back off and then give up", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  assert.equal(nextAttemptAt(1, now).getTime() - now.getTime(), 60_000);
  assert.equal(nextAttemptAt(99, now).getTime() - now.getTime(), 240 * 60_000);
  assert.equal(shouldGiveUp(4), false);
  assert.equal(shouldGiveUp(5), true);
});

test("the receipt message is rendered from its payload, and a missing field is refused", () => {
  const payload = { schoolName: "APCV", studentName: "Asha", receiptNo: "RC/2026-27/000001", amount: "500.00", mode: "cash" };
  const { subject, body } = renderTemplate("receipt.created", payload);
  assert.match(subject, /RC\/2026-27\/000001/);
  assert.match(body, /Rs\. 500\.00/);
  assert.throws(() => renderTemplate("receipt.created", { ...payload, amount: undefined }), /missing amount/);
  assert.throws(() => renderTemplate("nope", payload), /Unknown notification template/);
});
