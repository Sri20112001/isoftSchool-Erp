import { z } from "zod";
import { isRealDate } from "../../lib/validate.js";

const optional = (schema) => schema.optional().nullable().transform((v) => (v ? v : null));

// What a parent may send from the public form. Staff review it before anything is decided.
export const onlineApplicationInput = z
  .object({
    classId: z.uuid(),
    academicYearId: z.uuid().optional().nullable(),
    applicantName: z.string().trim().min(2).max(200),
    dateOfBirth: z.string().refine(isRealDate, "Use a real date as YYYY-MM-DD"),
    guardianName: optional(z.string().trim().min(2).max(200)),
    guardianPhone: optional(z.string().trim().regex(/^$|^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number")),
    applicantEmail: optional(z.email().max(254).transform((v) => v.toLowerCase())),
  })
  .strict();
