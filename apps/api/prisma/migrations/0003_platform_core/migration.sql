-- Phase 1: users, organisations, memberships, entitlements, audit log.
-- Hand-written to match prisma/schema.prisma. Verify with prisma migrate diff.

CREATE TABLE "organisations" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "organisations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "users" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "full_name" VARCHAR(200) NOT NULL,
    "password_hash" VARCHAR(100),
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "tenants" ADD COLUMN "organisation_id" BIGINT;

CREATE TABLE "memberships" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "role_code" VARCHAR(32) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "entitlements" (
    "tenant_id" BIGINT NOT NULL,
    "module_code" VARCHAR(64) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "entitlements_pkey" PRIMARY KEY ("tenant_id","module_code")
);

CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT,
    "actor_user_id" BIGINT,
    "action" VARCHAR(100) NOT NULL,
    "entity" VARCHAR(64),
    "entity_id" VARCHAR(64),
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organisations_public_id_key" ON "organisations"("public_id");
CREATE UNIQUE INDEX "organisations_code_key" ON "organisations"("code");
CREATE UNIQUE INDEX "users_public_id_key" ON "users"("public_id");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "memberships_tenant_id_user_id_key" ON "memberships"("tenant_id", "user_id");

ALTER TABLE "tenants" ADD CONSTRAINT "tenants_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant-owned tables from this migration: enabled, forced, one policy each.
-- audit_log rows with a NULL tenant_id are global; the runtime role cannot see or write them.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships', 'entitlements', 'audit_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

-- Lists a user's active schools without a tenant context, so the switcher can show them.
-- Returns only school identity and the user's own role there.
CREATE OR REPLACE FUNCTION platform.list_memberships_for_user(p_user_id bigint)
RETURNS TABLE (tenant_id bigint, tenant_code text, tenant_name text, role_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT t.id, t.code, t.name, m.role_code
  FROM memberships m
  JOIN tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id AND m.status = 'active' AND t.status = 'active'
$$;
-- Owned by erp_resolver (BYPASSRLS), so the lookup sees memberships without a tenant context.
-- Requires prisma/roles.sql to have been run once as a superuser.
ALTER FUNCTION platform.list_memberships_for_user(bigint) OWNER TO erp_resolver;
REVOKE ALL ON FUNCTION platform.list_memberships_for_user(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.list_memberships_for_user(bigint) TO erp_app;
GRANT SELECT ON memberships, tenants TO erp_resolver;

GRANT SELECT, INSERT, UPDATE, DELETE ON memberships, entitlements, audit_log TO erp_app;
GRANT SELECT, INSERT, UPDATE ON users, organisations TO erp_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app;
