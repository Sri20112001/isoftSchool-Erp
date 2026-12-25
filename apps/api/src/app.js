import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { AppError } from "./lib/errors.js";
import { ERROR_CODE } from "./constants/platform.js";
import { resolveTenant } from "./middleware/tenant.js";
import { sessionMiddleware } from "./middleware/session.js";
import { loadMembership } from "./middleware/membership.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { tenantRouter } from "./modules/tenant/tenant.routes.js";
import { academicsRouter } from "./modules/academics/academics.routes.js";
import { studentsRouter } from "./modules/students/students.routes.js";
import { feesRouter } from "./modules/fees/fees.routes.js";
import { admissionsRouter } from "./modules/admissions/admissions.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { handleWebhook } from "./modules/payments/payments.service.js";
import { instalmentsRouter } from "./modules/fees/instalments.routes.js";
import { portalRouter } from "./modules/portal/portal.routes.js";
import { publicAdmissionsRouter } from "./modules/admissions/public-admissions.routes.js";
import { groupsRouter } from "./modules/groups/groups.routes.js";
import { signupRouter } from "./modules/signup/signup.routes.js";
import { requireActiveAccess } from "./middleware/access.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false); // set to the proxy hop count when a reverse proxy is in front

  app.use(helmet());

  // Payment webhooks. Mounted before express.json so the raw bytes are kept for the signature check.
  // No school subdomain: the school is found from the provider's order id.
  app.post(
    "/api/v1/webhooks/payments/:provider",
    express.raw({ type: "*/*", limit: "64kb" }),
    async (req, res, next) => {
      try {
        res.json(await handleWebhook(req.params.provider, req.body, req.get("x-payment-signature")));
      } catch (err) {
        next(err);
      }
    },
  );

  // Group dashboards span schools, so they run before the school-scoped router and need no school.
  app.use("/api/v1/groups", sessionMiddleware, groupsRouter);

  app.use(express.json({ limit: "100kb" }));

  // Public: no school required.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Platform routes: signup and email verification. No school exists yet, so no host lookup.
  app.use("/api/v1/platform", signupRouter);

  // Everything below needs a resolved, active school.
  const api = express.Router();
  api.use(sessionMiddleware);
  api.use(resolveTenant({ baseDomain: env.PLATFORM_BASE_DOMAIN }));
  api.use(loadMembership);
  // Basic CSRF guard: state-changing requests must be JSON. A cross-site form cannot send
  // application/json without a CORS preflight, which this API does not allow.
  api.use((req, _res, next) => {
    if (WRITE_METHODS.has(req.method) && !req.is("application/json")) {
      return next(new AppError(415, ERROR_CODE.UNSUPPORTED_MEDIA_TYPE, "Send application/json"));
    }
    next();
  });
  api.use(requireActiveAccess);
  api.use("/auth", authRouter);
  api.use(tenantRouter);
  api.use("/academics", academicsRouter);
  api.use("/students", studentsRouter);
  api.use("/fees/instalments", instalmentsRouter);
  api.use("/fees", feesRouter);
  api.use("/public/admissions", publicAdmissionsRouter);
  api.use("/admissions", admissionsRouter);
  api.use("/payments", paymentsRouter);
  api.use("/portal", portalRouter);
  app.use("/api/v1", api);

  app.use((_req, _res, next) => {
    next(new AppError(404, ERROR_CODE.NOT_FOUND, "Not found"));
  });

  // Maps client errors by their own status and reports unexpected errors as 500.
  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      const body = { error: { code: err.code, message: err.message } };
      if (err.details !== undefined) body.error.details = err.details;
      res.status(err.status).json(body);
      return;
    }
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: ERROR_CODE.BAD_REQUEST, message: "Malformed JSON" } });
      return;
    }
    if (err?.type === "entity.too.large") {
      res.status(413).json({ error: { code: ERROR_CODE.PAYLOAD_TOO_LARGE, message: "Request body too large" } });
      return;
    }
    console.error({ err, path: req.path });
    res.status(500).json({ error: { code: ERROR_CODE.INTERNAL, message: "Internal error" } });
  });

  return app;
}
