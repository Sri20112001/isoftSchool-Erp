import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authenticateForSchool } from "./auth.service.js";
import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";
import { LOGIN_RATE_MAX, LOGIN_RATE_WINDOW_MS, SESSION_COOKIE } from "../../constants/auth.js";
import { listMembershipsForUser } from "../memberships/memberships.service.js";
import { prisma } from "../../db/prisma.js";
import { sessionCookieOptions } from "../../middleware/session.js";

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: LOGIN_RATE_WINDOW_MS,
  limit: LOGIN_RATE_MAX,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." } },
});

const loginBody = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
});

const INVALID = () => new AppError(401, ERROR_CODE.UNAUTHENTICATED, "Invalid email or password");

authRouter.post("/login", loginLimiter, async (req, res) => {
  const body = loginBody.safeParse(req.body);
  if (!body.success) throw INVALID();

  const auth = await authenticateForSchool(body.data.email, body.data.password, req.tenant.id);
  if (!auth) throw INVALID();

  // Rotate the session id on login to prevent session fixation.
  await new Promise((resolve, reject) =>
    req.session.regenerate((err) => (err ? reject(err) : resolve())),
  );
  req.session.userId = String(auth.userId);
  res.json({ ok: true });
});

authRouter.post("/logout", (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
    res.json({ ok: true });
  });
});

authRouter.get("/me", async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) throw new AppError(401, ERROR_CODE.UNAUTHENTICATED, "Sign in required");
  const user = await prisma.user.findUnique({
    where: { id: BigInt(userId) },
    select: { email: true, fullName: true, status: true },
  });
  if (!user || user.status !== "active") throw new AppError(401, ERROR_CODE.UNAUTHENTICATED, "Sign in required");
  res.json({
    user: { email: user.email, fullName: user.fullName },
    schools: await listMembershipsForUser(userId),
  });
});
