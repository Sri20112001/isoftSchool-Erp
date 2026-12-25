// Pure rules for the notification outbox: retry timing and message templates.
import { BACKOFF_MINUTES, MAX_ATTEMPTS } from "../../constants/notifications.js";

/** When the next attempt may run, after `attempts` tries so far. */
export function nextAttemptAt(attempts, now = new Date()) {
  const idx = Math.min(Math.max(attempts - 1, 0), BACKOFF_MINUTES.length - 1);
  return new Date(now.getTime() + BACKOFF_MINUTES[idx] * 60_000);
}

export const shouldGiveUp = (attempts) => attempts >= MAX_ATTEMPTS;

// The fields each template needs. A message with a missing field is refused rather than sent half-written.
const REQUIRED_FIELDS = Object.freeze({
  "receipt.created": ["schoolName", "studentName", "receiptNo", "amount", "mode"],
  "fees.reminder": ["schoolName", "studentName", "outstanding", "overdueAmount"],
});

const TEMPLATE_RENDERERS = Object.freeze({
  "receipt.created": (p) => ({
    subject: `Fee receipt ${p.receiptNo} from ${p.schoolName}`,
    body: `${p.schoolName} received Rs. ${p.amount} for ${p.studentName} (${p.mode}). Receipt number ${p.receiptNo}. You can download it from the parent portal.`,
  }),
  "fees.reminder": (p) => ({
    subject: `Fee reminder for ${p.studentName} from ${p.schoolName}`,
    body: `${p.studentName} has overdue fees at ${p.schoolName}. Overdue: Rs. ${p.overdueAmount} of Rs. ${p.outstanding} outstanding for the year. Pay through the parent portal.`,
  }),
});

/** Renders a template to { subject, body }. An unknown template or missing field throws, so it is never sent half-written. */
export function renderTemplate(template, payload) {
  const render = TEMPLATE_RENDERERS[template];
  if (!render) throw new Error(`Unknown notification template: ${template}`);
  for (const key of REQUIRED_FIELDS[template]) {
    if (typeof payload?.[key] !== "string" || payload[key].length === 0) {
      throw new Error(`Template ${template} is missing ${key}`);
    }
  }
  return render(payload);
}
