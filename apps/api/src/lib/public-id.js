import { AppError } from "./errors.js";
import { ERROR_CODE } from "../constants/platform.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value) => typeof value === "string" && UUID.test(value);

/** Rejects anything that is not a UUID before it reaches the database. */
export function requirePublicId(value, label = "Record") {
  if (!isUuid(value)) {
    throw new AppError(404, ERROR_CODE.NOT_FOUND, `${label} not found`);
  }
  return value.toLowerCase();
}

export function notFound(label = "Record") {
  return new AppError(404, ERROR_CODE.NOT_FOUND, `${label} not found`);
}
