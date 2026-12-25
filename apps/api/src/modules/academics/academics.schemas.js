import { z } from "zod";
import { isRealDate } from "../../lib/validate.js";

const isoDate = z.string().refine(isRealDate, "Use a real date in the form 2026-04-01");
const name = (max) => z.string().trim().min(1).max(max);

export const academicYearInput = z
  .object({
    code: z.string().regex(/^\d{4}-\d{2}$/, "Use the form 2026-27"),
    startsOn: isoDate,
    endsOn: isoDate,
    isCurrent: z.boolean().optional().default(false),
  })
  .strict()
  .refine((d) => d.endsOn > d.startsOn, { message: "must be after startsOn", path: ["endsOn"] })
  .refine((d) => {
    const [first, second] = d.code.split("-");
    return d.startsOn.startsWith(first) && Number(d.endsOn.slice(2, 4)) === Number(second);
  }, { message: "does not match the start and end dates", path: ["code"] });

export const classInput = z
  .object({
    name: name(60),
    ordinal: z.number().int().min(1).max(99),
  })
  .strict();

export const sectionInput = z.object({ name: name(20) }).strict();

export const subjectInput = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/, "Letters, digits or hyphens only"),
    name: name(120),
  })
  .strict();
