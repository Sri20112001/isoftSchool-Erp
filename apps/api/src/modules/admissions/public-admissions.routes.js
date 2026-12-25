import { Router } from "express";
import rateLimit from "express-rate-limit";
import { parseOrThrow } from "../../lib/validate.js";
import { ONLINE_APPLY_MAX, ONLINE_APPLY_WINDOW_MS } from "../../constants/admissions.js";
import { onlineApplicationInput } from "./public-admissions.schemas.js";
import { applyOnline } from "./admissions.service.js";

// No sign-in: the school comes from the host name, as for every school route.
export const publicAdmissionsRouter = Router();

const applyLimiter = rateLimit({
  windowMs: ONLINE_APPLY_WINDOW_MS,
  limit: ONLINE_APPLY_MAX,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "RATE_LIMITED", message: "Too many applications from this network. Try again later." } },
});

publicAdmissionsRouter.post("/applications", applyLimiter, async (req, res) => {
  const input = parseOrThrow(onlineApplicationInput, req.body);
  res.status(201).json(await applyOnline(req.tenant.id, input));
});
