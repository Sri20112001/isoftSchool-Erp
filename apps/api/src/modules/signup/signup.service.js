import { prisma } from "../../db/prisma.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { DEFAULT_MODULES } from "../../constants/modules.js";
import { TRIAL_DAYS, VERIFY_TOKEN_HOURS } from "../../constants/signup.js";
import { hashPassword } from "../../auth/password.js";
import { newVerificationToken, hashToken } from "./signup.rules.js";

// Postgres unique_violation. Prisma may report it on the raw error or under its own code.
function isUniqueViolation(err) {
  return err?.code === "23505" || err?.meta?.code === "23505" || err?.code === "P2002";
}

/**
 * Creates a pending school and its admin, and returns the verification token.
 * The school stays unreachable until the admin verifies the email.
 */
export async function signupSchool({ code, schoolName, adminName, email, password }, now = new Date()) {
  const passwordHash = await hashPassword(password);
  const { token, tokenHash } = newVerificationToken();
  const expiresAt = new Date(now.getTime() + VERIFY_TOKEN_HOURS * 3600000);
  const normalisedEmail = email.trim().toLowerCase();

  let rows;
  try {
    rows = await prisma.$queryRaw`
      SELECT * FROM platform.signup_school(
        ${code}, ${schoolName}, ${normalisedEmail}, ${adminName}, ${passwordHash},
        ${DEFAULT_MODULES.join(",")}, ${tokenHash}, ${expiresAt}::timestamptz)`;
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, ERROR_CODE.CONFLICT, "That school code is already taken");
    throw err;
  }

  if (rows.length !== 1) {
    throw new AppError(409, ERROR_CODE.CONFLICT, "An account with this email already exists");
  }
  return { code, status: "pending_verification", token, expiresAt };
}

/**
 * Consumes a verification token. Activates the school and starts the trial.
 * Returns null for an unknown, used or expired token.
 */
export async function verifySchoolEmail(token, now = new Date()) {
  void now; // the database clock decides expiry, so the app and database cannot disagree
  const rows = await prisma.$queryRaw`
    SELECT * FROM platform.verify_school_email(${hashToken(token)}, ${TRIAL_DAYS})`;
  if (rows.length !== 1) return null;
  return { code: rows[0].code, trialEndsAt: rows[0].trial_ends_at };
}
