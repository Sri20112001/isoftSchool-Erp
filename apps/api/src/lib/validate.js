import { AppError } from "./errors.js";
import { ERROR_CODE } from "../constants/platform.js";

/** Parses with a zod schema or throws a 400 that names the first failing field. */
export function parseOrThrow(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join(".");
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, field ? `${field}: ${issue.message}` : issue.message);
  }
  return result.data;
}

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isRealDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Date column (UTC midnight) to YYYY-MM-DD. */
export const dateOnly = (d) => (d ? d.toISOString().slice(0, 10) : null);

/** Parses a YYYY-MM-DD string into a Date for a DATE column. */
export const toDateColumn = (s) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
