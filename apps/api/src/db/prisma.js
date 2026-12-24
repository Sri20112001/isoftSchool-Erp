import { PrismaClient } from "@prisma/client";

// One client per process. DATABASE_URL points at the restricted runtime role.
export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});
