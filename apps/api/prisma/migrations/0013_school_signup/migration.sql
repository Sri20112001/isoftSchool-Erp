-- Self-service school signup with email verification and a free trial.
-- Run as erp_owner.

-- Accounts must verify their email before they can sign in. Accounts created before this
-- migration are treated as verified, so nobody is locked out.
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMPTZ(6);
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;

-- A school starts as pending_verification and is unreachable until its admin verifies the email.
-- trial_ends_at NULL means no trial limit (schools provisioned by hand before this migration).
ALTER TABLE "tenants" ADD COLUMN "trial_ends_at" TIMESTAMPTZ(6);
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_status_check"
  CHECK ("status" IN ('pending_verification', 'active', 'suspended'));

CREATE TABLE "email_verifications" (
  "id"          BIGSERIAL PRIMARY KEY,
  "tenant_id"   BIGINT NOT NULL,
  "user_id"     BIGINT NOT NULL,
  "token_hash"  CHAR(64) NOT NULL,
  "expires_at"  TIMESTAMPTZ(6) NOT NULL,
  "used_at"     TIMESTAMPTZ(6),
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "email_verifications_token_key" UNIQUE ("token_hash"),
  CONSTRAINT "email_verifications_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id"),
  CONSTRAINT "email_verifications_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")
);
-- Only the functions below touch this table. The runtime role gets no direct access.
REVOKE ALL ON "email_verifications" FROM PUBLIC;

-- The tenant lookup now also returns the trial end, so the access gate can read it.
DROP FUNCTION IF EXISTS resolve_tenant_by_code(text);
CREATE FUNCTION resolve_tenant_by_code(p_code text)
RETURNS TABLE (id bigint, code text, name text, status text, trial_ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT t.id, t.code, t.name, t.status, t.trial_ends_at FROM tenants t WHERE t.code = p_code
$$;
REVOKE ALL ON FUNCTION resolve_tenant_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_tenant_by_code(text) TO erp_app;

-- Creates a pending school, its first admin and the verification token in one transaction.
-- Returns no rows when the email already has an account. Duplicate codes raise unique_violation.
CREATE OR REPLACE FUNCTION platform.signup_school(
  p_code text, p_name text, p_email text, p_full_name text, p_password_hash text,
  p_modules text, p_token_hash text, p_expires_at timestamptz)
RETURNS TABLE (tenant_id bigint, user_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_tenant bigint;
  v_user bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RETURN;
  END IF;

  INSERT INTO tenants (public_id, code, name, status)
  VALUES (gen_random_uuid(), p_code, p_name, 'pending_verification')
  RETURNING id INTO v_tenant;

  INSERT INTO users (public_id, email, full_name, password_hash, status)
  VALUES (gen_random_uuid(), p_email, p_full_name, p_password_hash, 'active')
  RETURNING id INTO v_user;

  INSERT INTO memberships (tenant_id, user_id, role_code)
  VALUES (v_tenant, v_user, 'admin');

  INSERT INTO entitlements (tenant_id, module_code, enabled)
  SELECT v_tenant, m, true FROM unnest(string_to_array(p_modules, ',')) AS m;

  INSERT INTO email_verifications (tenant_id, user_id, token_hash, expires_at)
  VALUES (v_tenant, v_user, p_token_hash, p_expires_at);

  INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, detail)
  VALUES (v_tenant, NULL, 'school.signed_up', 'tenant', v_tenant::text,
          jsonb_build_object('code', p_code));

  RETURN QUERY SELECT v_tenant, v_user;
END;
$$;
ALTER FUNCTION platform.signup_school(text, text, text, text, text, text, text, timestamptz) OWNER TO erp_resolver;
REVOKE ALL ON FUNCTION platform.signup_school(text, text, text, text, text, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.signup_school(text, text, text, text, text, text, text, timestamptz) TO erp_app;

-- Consumes a verification token once: verifies the account, activates the school and starts the trial.
-- Returns no rows for an unknown, used or expired token.
CREATE OR REPLACE FUNCTION platform.verify_school_email(p_token_hash text, p_trial_days integer)
RETURNS TABLE (tenant_id bigint, code text, trial_ends_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_row email_verifications%ROWTYPE;
  v_trial_end timestamptz := now() + make_interval(days => p_trial_days);
BEGIN
  SELECT * INTO v_row FROM email_verifications
  WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE email_verifications SET used_at = now() WHERE id = v_row.id;
  UPDATE users SET email_verified_at = now() WHERE id = v_row.user_id AND email_verified_at IS NULL;

  RETURN QUERY
  UPDATE tenants t SET status = 'active', trial_ends_at = v_trial_end
  WHERE t.id = v_row.tenant_id AND t.status = 'pending_verification'
  RETURNING t.id, t.code::text, t.trial_ends_at;
END;
$$;
ALTER FUNCTION platform.verify_school_email(text, integer) OWNER TO erp_resolver;
REVOKE ALL ON FUNCTION platform.verify_school_email(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.verify_school_email(text, integer) TO erp_app;

-- The functions run as erp_resolver (BYPASSRLS), so they need these privileges and no more.
GRANT SELECT, INSERT, UPDATE ON tenants, users, memberships, entitlements, audit_log, email_verifications TO erp_resolver;
GRANT USAGE ON SEQUENCE tenants_id_seq, users_id_seq, memberships_id_seq, audit_log_id_seq, email_verifications_id_seq TO erp_resolver;
