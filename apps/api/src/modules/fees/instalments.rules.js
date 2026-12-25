// Pure rules for instalment plans. No database, so they are unit-tested directly.
import { MAX_INSTALMENTS, GRACE_DAYS } from "../../constants/instalments.js";
import { addDays } from "../../lib/school-time.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// JavaScript rolls 2027-02-30 over to March, so a date counts as real only if it survives a round trip.
const isRealIsoDate = (v) => ISO_DATE.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v;

/**
 * Checks a proposed plan against the year's outstanding balance (in paise, as BigInt).
 * items: [{ dueOn: "YYYY-MM-DD", amountPaise: BigInt }] in seq order.
 * Returns a list of problems. An empty list means the plan is valid.
 */
export function validateSchedule(items, outstandingPaise) {
  const errors = [];
  if (items.length < 1) errors.push("A plan needs at least one instalment");
  if (items.length > MAX_INSTALMENTS) errors.push(`A plan can have at most ${MAX_INSTALMENTS} instalments`);
  let sum = 0n;
  items.forEach((item, i) => {
    if (!isRealIsoDate(item.dueOn)) {
      errors.push(`Instalment ${i + 1} needs a real due date`);
    }
    if (typeof item.amountPaise !== "bigint" || item.amountPaise <= 0n) {
      errors.push(`Instalment ${i + 1} must be more than zero`);
    }
    if (i > 0 && ISO_DATE.test(item.dueOn) && ISO_DATE.test(items[i - 1].dueOn) && item.dueOn < items[i - 1].dueOn) {
      errors.push(`Instalment ${i + 1} is due before instalment ${i}`);
    }
    if (typeof item.amountPaise === "bigint") sum += item.amountPaise;
  });
  if (errors.length === 0 && sum !== outstandingPaise) {
    errors.push("The instalments must add up to the amount outstanding for the year");
  }
  return errors;
}

/**
 * Status of each instalment given the total paid so far for the year. Payments are not tied to a
 * particular instalment: the plan is covered from the first instalment onwards, so an instalment is
 * paid once the cumulative paid amount reaches the cumulative due amount up to it.
 * items: [{ seq, dueOn, amountPaise }] sorted by seq. Returns [{ seq, dueOn, amountPaise, status, graceUntil }].
 */
export function instalmentStatus(items, paidPaise, today) {
  let running = 0n;
  return items.map((item) => {
    running += item.amountPaise;
    const graceUntil = addDays(item.dueOn, GRACE_DAYS);
    let status;
    if (paidPaise >= running) status = "paid";
    else if (today > graceUntil) status = "overdue";
    else status = "due";
    return { seq: item.seq, dueOn: item.dueOn, amountPaise: item.amountPaise, status, graceUntil };
  });
}
