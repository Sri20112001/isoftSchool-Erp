import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { DEFAULT_TIME_ZONE } from "../../constants/school.js";
import { formatMoney, parseMoney } from "../../lib/money.js";
import { schoolDayBounds, todayIn } from "../../lib/school-time.js";
import { yearOrThrow } from "./fees.service.js";
import { duesFor } from "./instalments.service.js";
import { decideReminder } from "./reminders.rules.js";

/**
 * Queues an overdue-fee reminder for each student with an overdue instalment in the year.
 * Goes to each linked parent by email and to the guardian phone. A student gets at most one reminder per
 * school day. With dryRun (the default) nothing is queued: the report shows what would be sent.
 */
export async function sendFeeReminders(tenantId, actorUserId, { academicYearId, dryRun }) {
  return withTenant(tenantId, async (tx) => {
    const year = await yearOrThrow(tx, academicYearId);
    const tenant = await tx.tenant.findUnique({ where: { id: BigInt(tenantId) } });
    const today = schoolDayBounds(todayIn(DEFAULT_TIME_ZONE));

    const planned = await tx.instalment.findMany({
      where: { academicYearId: year.id },
      distinct: ["studentId"],
      select: { studentId: true },
    });

    const report = { dryRun, considered: 0, queued: 0, skipped: { not_overdue: 0, no_contact: 0, already_sent_today: 0 }, students: [] };

    for (const { studentId } of planned) {
      report.considered += 1;
      const student = await tx.student.findUnique({ where: { id: studentId } });
      const dues = await duesFor(tx, student, year);
      const overdueAmountPaise = dues.instalments
        .filter((i) => i.status === "overdue")
        .reduce((sum, i) => sum + parseMoney(i.amount), 0n);

      const links = await tx.guardianLink.findMany({ where: { studentId: student.id } });
      const parents = links.length ? await tx.user.findMany({ where: { id: { in: links.map((l) => l.userId) } } }) : [];
      const emails = parents.map((p) => p.email);
      const phones = student.guardianPhone ? [student.guardianPhone] : [];
      const recipients = [...emails, ...phones];

      const alreadySentToday = recipients.length
        ? (await tx.notification.count({
            where: { template: "fees.reminder", recipient: { in: recipients }, createdAt: { gte: today.start, lt: today.end } },
          })) > 0
        : false;

      const decision = decideReminder({ overdueAmountPaise, hasContact: recipients.length > 0, alreadySentToday });
      if (decision.action === "skip") {
        report.skipped[decision.reason] += 1;
        continue;
      }

      const payload = {
        schoolName: tenant.name,
        studentName: student.fullName,
        outstanding: dues.outstanding,
        overdueAmount: formatMoney(overdueAmountPaise),
      };
      if (!dryRun) {
        for (const email of emails) {
          await tx.notification.create({ data: { tenantId: BigInt(tenantId), channel: "email", recipient: email, template: "fees.reminder", payload } });
        }
        for (const phone of phones) {
          await tx.notification.create({ data: { tenantId: BigInt(tenantId), channel: "whatsapp", recipient: phone, template: "fees.reminder", payload } });
        }
      }
      report.queued += 1;
      report.students.push({ student: student.publicId, overdue: payload.overdueAmount, recipients: recipients.length });
    }

    if (!dryRun) {
      await writeAudit(tx, {
        tenantId, actorUserId, action: "fees.reminders_sent", entity: "academic_year", entityId: year.id,
        detail: { queued: report.queued, considered: report.considered },
      });
    }
    return report;
  });
}
