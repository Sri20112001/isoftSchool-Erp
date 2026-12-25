import { z } from "zod";
import { isRealDate } from "../../lib/validate.js";

const isoDate = z.string().refine(isRealDate, "Use a real date in the form 2000-05-31");
const optionalText = (max) => z.string().trim().max(max).optional().nullable();
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 ()-]{5,19}$/, "Enter a phone number with 6 to 20 digits")
  .optional()
  .nullable();

export const STUDENT_STATUSES = Object.freeze(["active", "left", "graduated"]);

export const studentCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]{0,39}$/, "Letters, digits, / _ or - (max 40)");

export const studentInput = z
  .object({
    studentCode,
    fullName: z.string().trim().min(1).max(200),
    dateOfBirth: isoDate.optional().nullable(),
    guardianName: optionalText(200),
    guardianPhone: phone,
  })
  .strict();

export const studentUpdate = studentInput
  .omit({ studentCode: true })
  .partial()
  .extend({ status: z.enum(STUDENT_STATUSES).optional() })
  .strict();

export const enrollmentInput = z
  .object({
    academicYearId: z.uuid(),
    sectionId: z.uuid(),
    rollNo: z.number().int().min(1).max(9999).optional().nullable(),
  })
  .strict();

export const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  academicYearId: z.uuid().optional(),
  sectionId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** One row of a bulk import. Class, section and year must come together or not at all. */
export const importRow = studentInput
  .extend({
    academicYearCode: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    className: z.string().trim().min(1).max(60).optional(),
    sectionName: z.string().trim().min(1).max(20).optional(),
    rollNo: z.coerce.number().int().min(1).max(9999).optional(),
    // Amount owed at the start of the year, from the old system. Stored as a charge under OPENING.
    openingBalance: z
      .string()
      .trim()
      .regex(/^\d{1,13}(\.\d{1,2})?$/, "Opening balance must be a positive amount like 1500.50")
      .optional(),
  })
  .refine(
    (r) => !r.className || (r.academicYearCode && r.sectionName),
    { message: "className needs academicYearCode and sectionName", path: ["className"] },
  )
  .refine((r) => !r.rollNo || r.className, { message: "rollNo needs a class", path: ["rollNo"] })
  .refine((r) => r.openingBalance === undefined || r.academicYearCode, {
    message: "openingBalance needs academicYearCode",
    path: ["openingBalance"],
  });
