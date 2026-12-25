import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import pg from "pg";
import { env } from "../config/env.js";
import { SESSION_COOKIE, SESSION_IDLE_MS } from "../constants/auth.js";

const PgStore = connectPgSimple(session);

// Session store uses its own small pool as the runtime role. Tenant data never goes through it.
const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });

export const sessionCookieOptions = Object.freeze({
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: "lax",
  maxAge: SESSION_IDLE_MS,
  // One login across a school group's subdomains in production.
  domain: env.NODE_ENV === "production" ? `.${env.PLATFORM_BASE_DOMAIN}` : undefined,
});

export const sessionMiddleware = session({
  store: new PgStore({
    pool,
    tableName: "session",
    createTableIfMissing: false,
    // Tests must exit cleanly, so the background prune timer is off there.
    pruneSessionInterval: env.NODE_ENV === "test" ? false : 60,
  }),
  name: SESSION_COOKIE,
  secret: env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: env.NODE_ENV === "production",
  cookie: sessionCookieOptions,
});

export async function closeSessionStore() {
  await pool.end();
}
