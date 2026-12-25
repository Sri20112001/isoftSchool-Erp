import { z } from "zod";

const optionalText = (max) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const schoolProfileInput = z
  .object({
    address: optionalText(500),
    phone: z
      .string()
      .trim()
      .regex(/^$|^\+?[0-9 ()-]{7,20}$/, "Enter a phone number with 7 to 20 digits, spaces, brackets or dashes")
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    email: z.email().max(254).optional().nullable().transform((v) => (v ? v.toLowerCase() : null)),
    registrationNo: optionalText(60),
  })
  .strict();
