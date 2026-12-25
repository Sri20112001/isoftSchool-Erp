// Pure rules for the notification outbox: retry timing and message templates.
import { BACKOFF_MINUTES, MAX_ATTEMPTS } from "../../constants/notifications.js";

/** When the next attempt may run, after `attempts` tries so far. */
export function nextAttemptAt(attempts, now = new Date()) {
  const idx = Math.min(Math.max(attempts - 1, 0), BACKOFF_MINUTES.length - 1);
  return new Date(now.getTime() + BACKOFF_MINUTES[idx] * 60_000);
}

export const shouldGiveUp = (attempts) => attempts >= MAX_ATTEMPTS;

const TEMPLATE_RENDERERS = Object.freeze({
  "receipt.created": (p) => ({
    subject: `Fee receipt ${p.receiptNo} from ${p.schoolName}`,
    body: `${p.schoolName} received Rs. ${p.amount} for ${p.studentName} (${p.mode}). Receipt number ${p.receiptNo}. You can download it from the parent portal.`,
  }),
});

/** Renders a template to { subject, body }. An unknown template or missing field throws, so it is never sent half-written. */
export function renderTemplate(template, payload) {
  const render = TEMPLATE_RENDERERS[template];
  if (!render) throw new Error(`Unknown notification template: ${template}`);
  for (const key of ["schoolName", "studentName", "receiptNo", "amount", "mode"]) {
    if (typeof payload?.[key] !== "string" || payload[key].length === 0) {
      throw new Error(`Template ${template} is missing ${key}`);
    }
  }
  return render(payload);
}
