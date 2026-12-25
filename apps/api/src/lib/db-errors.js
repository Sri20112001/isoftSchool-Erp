import { AppError } from "./errors.js";
import { ERROR_CODE } from "../constants/platform.js";

/**
 * Turns Prisma constraint failures into client errors. Anything else is rethrown.
 * P2002 = unique violation, P2003 = foreign key violation.
 */
export function translateDbError(err, { conflict, notFound } = {}) {
  if (err?.code === "P2002") {
    throw new AppError(409, ERROR_CODE.CONFLICT, conflict || "Already exists");
  }
  if (err?.code === "P2003") {
    throw new AppError(422, ERROR_CODE.UNPROCESSABLE, notFound || "Referenced record does not exist");
  }
  throw err;
}
