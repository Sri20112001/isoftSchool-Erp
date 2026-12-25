import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { parseOrThrow } from "../../lib/validate.js";
import { env } from "../../config/env.js";
import { SIGNUP_WINDOW_MS, SIGNUP_MAX } from "../../constants/signup.js";
import { isValidSchoolCode, passwordProblem, verificationLink } from "./signup.rules.js";
import { signupSchool, verifySchoolEmail } from "./signup.service.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";

// Platform routes: no school yet, so no host-based lookup.
export const signupRouter = Router();

const limiter = rateLimit({
  windowMs: SIGNUP_WINDOW_MS,
  limit: SIGNUP_MAX,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: ERROR_CODE.RATE_LIMITED, message: "Too many sign-up attempts. Try again later." } },
});

const signupInput = z.object({
  code: z.string().trim().toLowerCase(),
  schoolName: z.string().trim().min(2).max(200),
  adminName: z.string().trim().min(2).max(200),
  email: z.email().max(254),
  password: z.string(),
}).superRefine((v, ctx) => {
  if (!isValidSchoolCode(v.code)) {
    ctx.addIssue({ code: "custom", path: ["code"], message: "School code must be 2 to 32 letters, digits or hyphens, and not reserved" });
  }
  const problem = passwordProblem(v.password);
  if (problem) ctx.addIssue({ code: "custom", path: ["password"], message: problem });
});

signupRouter.post("/signup", limiter, async (req, res) => {
  const input = parseOrThrow(signupInput, req.body);
  const created = await signupSchool(input);

  // Email sending is not configured yet. The link is shown only in mock mode, which production refuses.
  const body = { ok: true, code: created.code, status: created.status };
  if (env.NOTIFY_MOCK_ENABLED) {
    body.devVerifyUrl = verificationLink(env.APP_ORIGIN, created.token);
  }
  res.status(201).json(body);
});

signupRouter.post("/signup/verify", limiter, async (req, res) => {
  const body = parseOrThrow(z.object({ token: z.string().min(20).max(200) }), req.body);
  const result = await verifySchoolEmail(body.token);
  if (!result) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "This verification link is invalid or has expired");
  }
  res.json({ ok: true, code: result.code, trialEndsAt: result.trialEndsAt });
});
