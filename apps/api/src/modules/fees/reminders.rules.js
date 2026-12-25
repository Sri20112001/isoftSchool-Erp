// Pure rules for fee reminders. Decides, per student, whether a reminder is sent and why not.

/**
 * overdueAmountPaise: the total of instalments past their grace period (BigInt paise).
 * Returns { action: "queue" | "skip", reason }.
 */
export function decideReminder({ overdueAmountPaise, hasContact, alreadySentToday }) {
  if (overdueAmountPaise <= 0n) return { action: "skip", reason: "not_overdue" };
  if (!hasContact) return { action: "skip", reason: "no_contact" };
  if (alreadySentToday) return { action: "skip", reason: "already_sent_today" };
  return { action: "queue", reason: "overdue" };
}
