import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { AppError } from "./lib/errors.js";
import { ERROR_CODE } from "./constants/platform.js";
import { resolveTenant } from "./middleware/tenant.js";
import { tenantRouter } from "./modules/tenant/tenant.routes.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false); // set to the proxy hop count when a reverse proxy is in front

  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));

  // Public: no school required.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Everything below needs a resolved, active school.
  const api = express.Router();
  api.use(resolveTenant({ baseDomain: env.PLATFORM_BASE_DOMAIN }));
  api.use(tenantRouter);
  app.use("/api/v1", api);

  app.use((_req, _res, next) => {
    next(new AppError(404, ERROR_CODE.NOT_FOUND, "Not found"));
  });

  // Maps client errors by their own status (malformed JSON, oversized body)
  // and reports only unexpected errors as 500.
  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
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
