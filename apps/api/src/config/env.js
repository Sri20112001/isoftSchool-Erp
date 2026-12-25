import { z } from "zod";

// Example values (EXAMPLE-, CHANGE-ME) and obvious placeholders must never boot.
const PLACEHOLDER = /^EXAMPLE-|CHANGE-ME|REPLACE/i;
const ALL_ZERO_KEY = /^0+$/;

const boolFromString = z.enum(["true", "false"]).transform((v) => v === "true");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_ORIGIN: z
      .url()
      .refine((v) => /^https?:\/\//.test(v), "APP_ORIGIN must be an http or https origin"),
    PLATFORM_BASE_DOMAIN: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "PLATFORM_BASE_DOMAIN must be a bare domain, e.g. erp.example.in"),
    DATABASE_URL: z.url(),
    DATABASE_ADMIN_URL: z.url().optional(),
    SESSION_SECRET: z
      .string()
      .min(32, "SESSION_SECRET must be at least 32 characters")
      .refine((v) => !PLACEHOLDER.test(v), "SESSION_SECRET is a placeholder; generate one with openssl"),
    ENCRYPTION_KEY: z
      .string()
      .length(64, "ENCRYPTION_KEY must be 32 bytes as 64 hex characters")
      .regex(/^[0-9a-f]+$/i, "ENCRYPTION_KEY must be hex")
      .refine((v) => !ALL_ZERO_KEY.test(v), "ENCRYPTION_KEY must not be all zeros")
      .refine((v) => !PLACEHOLDER.test(v), "ENCRYPTION_KEY is a placeholder"),
    COOKIE_SECURE: boolFromString.default("false"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    // Mock payment provider, for tests and local work only. Refused in production.
    PAYMENT_MOCK_ENABLED: boolFromString.default("false"),
    PAYMENT_MOCK_SECRET: z.string().min(32, "PAYMENT_MOCK_SECRET must be at least 32 characters").optional(),
    // Mock notification channels (email, WhatsApp) that record messages in memory. Tests and local work only.
    NOTIFY_MOCK_ENABLED: boolFromString.default("false"),
  })
  .superRefine((env, ctx) => {
    if (env.PAYMENT_MOCK_ENABLED && !env.PAYMENT_MOCK_SECRET) {
      ctx.addIssue({ code: "custom", path: ["PAYMENT_MOCK_SECRET"], message: "PAYMENT_MOCK_SECRET is required when the mock provider is enabled" });
    }
    if (env.NODE_ENV === "production") {
      if (env.COOKIE_SECURE !== true) {
        ctx.addIssue({ code: "custom", path: ["COOKIE_SECURE"], message: "COOKIE_SECURE must be true in production" });
      }
      if (env.NOTIFY_MOCK_ENABLED) {
        ctx.addIssue({ code: "custom", path: ["NOTIFY_MOCK_ENABLED"], message: "The mock notification channels cannot be enabled in production" });
      }
      if (env.PAYMENT_MOCK_ENABLED) {
        ctx.addIssue({ code: "custom", path: ["PAYMENT_MOCK_ENABLED"], message: "The mock payment provider cannot be enabled in production" });
      }
      if (env.APP_ORIGIN.startsWith("http://")) {
        ctx.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "APP_ORIGIN must use https in production" });
      }
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
