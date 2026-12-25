import { test } from "node:test";
import assert from "node:assert/strict";
import { decideReminder } from "../../src/modules/fees/reminders.rules.js";
import { renderTemplate } from "../../src/modules/notifications/notify.rules.js";

test("a reminder is queued only for an overdue student with a contact and none sent today", () => {
  assert.deepEqual(decideReminder({ overdueAmountPaise: 500000n, hasContact: true, alreadySentToday: false }), { action: "queue", reason: "overdue" });
  assert.equal(decideReminder({ overdueAmountPaise: 0n, hasContact: true, alreadySentToday: false }).reason, "not_overdue");
  assert.equal(decideReminder({ overdueAmountPaise: 500000n, hasContact: false, alreadySentToday: false }).reason, "no_contact");
  assert.equal(decideReminder({ overdueAmountPaise: 500000n, hasContact: true, alreadySentToday: true }).reason, "already_sent_today");
});

test("the reminder message is rendered from its payload, and missing fields are refused", () => {
  const payload = { schoolName: "APCV", studentName: "Asha", outstanding: "18000.00", overdueAmount: "6000.00" };
  const { subject, body } = renderTemplate("fees.reminder", payload);
  assert.match(subject, /Fee reminder for Asha/);
  assert.match(body, /Overdue: Rs\. 6000\.00 of Rs\. 18000\.00/);
  assert.throws(() => renderTemplate("fees.reminder", { ...payload, overdueAmount: undefined }), /missing overdueAmount/);
});
