import { importRow } from "./students.schemas.js";

/**
 * Checks every row of a bulk import without touching the database. Reports all
 * problems at once so the office can fix the file in one pass. Pure function.
 */
export function validateImportRows(rawRows) {
  const errors = [];
  const rows = [];
  const codes = new Map();
  const rolls = new Map();

  rawRows.forEach((raw, index) => {
    const row = index + 1;
    const parsed = importRow.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue.path.join(".");
      errors.push({ row, message: field ? `${field}: ${issue.message}` : issue.message });
      return;
    }
    const data = parsed.data;

    if (codes.has(data.studentCode)) {
      errors.push({ row, message: `studentCode ${data.studentCode} repeats row ${codes.get(data.studentCode)}` });
    } else {
      codes.set(data.studentCode, row);
    }

    if (data.rollNo) {
      const key = [data.academicYearCode, data.className, data.sectionName, data.rollNo]
        .map((v) => String(v).toLowerCase())
        .join("|");
      if (rolls.has(key)) {
        errors.push({ row, message: `roll ${data.rollNo} in ${data.className} ${data.sectionName} repeats row ${rolls.get(key)}` });
      } else {
        rolls.set(key, row);
      }
    }

    rows.push({ row, ...data });
  });

  return { ok: errors.length === 0, errors, rows };
}

export const MAX_IMPORT_ROWS = 500;
