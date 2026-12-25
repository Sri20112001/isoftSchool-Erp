// Self-service signup. TRIAL_DAYS is a placeholder until the trial length is confirmed.
export const TRIAL_DAYS = 14;
export const VERIFY_TOKEN_HOURS = 48;
// After the trial ends, a school can still read its data for this many days before everything locks.
export const READ_GRACE_DAYS = 30;
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
export const SIGNUP_MAX = 5;
export const PASSWORD_MIN = 10;
// bcrypt only uses the first 72 bytes, so longer passwords are refused rather than silently cut.
export const PASSWORD_MAX_BYTES = 72;
// Codes become subdomains, so these are kept for the platform itself.
export const RESERVED_CODES = Object.freeze([
  "www", "api", "app", "admin", "platform", "mail", "support", "status", "static", "cdn", "billing",
]);
