import { z } from "zod";
import { parseMoney, parseSignedMoney } from "../../lib/money.js";

export const PAYMENT_MODES = Object.freeze(["cash", "bank", "upi", "cheque", "card"]);

const money = z
  .string()
  .trim()
  .refine((v) => parseMoney(v) !== null, "Enter an amount like 1500 or 1500.50");
const positiveMoney = money.refine((v) => parseMoney(v) > 0n, "Must be more than zero");

export const feeHeadInput = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/, "Letters, digits or hyphens only"),
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export const planInput = z
  .object({
    academicYearId: z.uuid(),
    classId: z.uuid(),
    items: z
      .array(z.object({ feeHeadId: z.uuid(), amount: money }).strict())
      .min(1)
      .max(50),
  })
  .strict()
  .refine((p) => new Set(p.items.map((i) => i.feeHeadId)).size === p.items.length, {
    message: "each fee head may appear once",
    path: ["items"],
  });

export const yearQuery = z.object({ academicYearId: z.uuid() });

export const generateInput = z.object({ academicYearId: z.uuid() }).strict();

export const collectInput = z
  .object({
    studentId: z.uuid(),
    academicYearId: z.uuid(),
    amount: positiveMoney,
    mode: z.enum(PAYMENT_MODES),
    reference: z.string().trim().min(1).max(60).optional().nullable(),
  })
  .strict()
  .refine((c) => c.mode === "cash" || (c.reference && c.reference.length > 0), {
    message: "Bank, UPI, cheque and card payments need a reference (UTR, cheque number or transaction id)",
    path: ["reference"],
  });

export const voidInput = z.object({ reason: z.string().trim().min(3).max(200) }).strict();

const reason = z.string().trim().min(3, "Give a reason of at least 3 characters").max(200);

// An adjustment may be positive (more owed) or negative (less owed); zero changes nothing.
export const adjustmentInput = z
  .object({
    academicYearId: z.uuid(),
    feeHeadId: z.uuid(),
    amount: z
      .string()
      .trim()
      .refine((v) => parseSignedMoney(v) !== null, "Enter an amount like 500, -500 or 250.50")
      .refine((v) => parseSignedMoney(v) !== 0n, "Amount cannot be zero"),
    reason,
  })
  .strict();

// A waiver forgives an amount, so it is entered as a positive number and stored as negative.
export const waiverInput = z
  .object({
    academicYearId: z.uuid(),
    feeHeadId: z.uuid(),
    amount: positiveMoney,
    reason,
  })
  .strict();
