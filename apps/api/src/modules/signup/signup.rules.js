// Pure rules for signup and access. No database or Prisma imports, so they can be unit tested alone.
import { createHash, randomBytes } from "node:crypto";
import { RESERVED_CODES, PASSWORD_MIN, PASSWORD_MAX_BYTES, READ_GRACE_DAYS } from "../../constants/signup.js";

const CODE_PATTERN = /^[a-z0-9-]{2,32}$/;

export function isValidSchoolCode(code) {
  return CODE_PATTERN.test(code) && !code.startsWith("-") && !code.endsWith("-") && !RESERVED_CODES.includes(code);
}

export function passwordProblem(password) {
  if (typeof password !== "string") return "Password is required";
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters`;
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) return "Password is too long";
  return null;
}

// Access is decided from the trial end. A null trial end means no trial limit (hand-provisioned schools).
// States: unlimited | trial | read_only (writes refused, reads allowed) | locked (everything refused).
export function accessState(trialEndsAt, now = new Date(), graceDays = READ_GRACE_DAYS) {
  if (trialEndsAt == null) return "unlimited";
  const end = new Date(trialEndsAt).getTime();
  const t = now.getTime();
  if (t < end) return "trial";
  if (t < end + graceDays * 86400000) return "read_only";
  return "locked";
}

export function isWriteAllowed(state) {
  return state === "unlimited" || state === "trial";
}

export function isReadAllowed(state) {
  return state !== "locked";
}

// The verification token is random and only its hash is stored, so a leaked table cannot verify anyone.
export function newVerificationToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function verificationLink(origin, token) {
  return `${origin.replace(/\/+$/, "")}/verify-email?token=${encodeURIComponent(token)}`;
}
