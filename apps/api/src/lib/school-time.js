import { SCHOOL_UTC_OFFSET } from "../constants/school.js";

/** Today's date (YYYY-MM-DD) in a time zone. Business dates are computed here, never from the server's zone. */
export function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Adds whole days to a YYYY-MM-DD date, in UTC so no local zone can shift it. */
export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The instants a school day starts and ends, for a YYYY-MM-DD date in the school's fixed offset. */
export function schoolDayBounds(isoDate, offset = SCHOOL_UTC_OFFSET) {
  const start = new Date(`${isoDate}T00:00:00${offset}`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}
