import { createHash } from "node:crypto";
import { AppError } from "./errors.js";
import { ERROR_CODE } from "../constants/platform.js";

const KEY = /^[A-Za-z0-9._:-]{8,80}$/;

/** Reads the Idempotency-Key header. Required on endpoints that move money. */
export function requireIdempotencyKey(req) {
  const key = req.get("idempotency-key");
  if (!key || !KEY.test(key)) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "Send an Idempotency-Key header of 8 to 80 letters, digits or . _ : -");
  }
  return key;
}

/** Stable hash of a validated request body, with keys sorted, so the same payment always hashes the same. */
export function requestHash(body) {
  const canonical = JSON.stringify(Object.keys(body).sort().map((k) => [k, body[k] ?? null]));
  return createHash("sha256").update(canonical).digest("hex");
}
