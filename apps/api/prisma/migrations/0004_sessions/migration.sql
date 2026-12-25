-- Session store for express-session via connect-pg-simple.
-- Sessions are not tenant-owned: a session identifies a user, and each request
-- resolves the school separately and checks that user's membership there.
CREATE TABLE "session" (
    "sid" VARCHAR NOT NULL COLLATE "default",
    "sess" JSON NOT NULL,
    "expire" TIMESTAMP(6) NOT NULL,
    CONSTRAINT "session_pkey" PRIMARY KEY ("sid")
);
CREATE INDEX "IDX_session_expire" ON "session" ("expire");
GRANT SELECT, INSERT, UPDATE, DELETE ON "session" TO erp_app;
