-- Phase 5: parent portal links, instalments, notification outbox, school aggregates, organisation owners.
-- Hand-written to match prisma/schema.prisma. Run as erp_owner.

-- A portal payment can expire if the parent never completes it. Its settlement fields are unchanged.
ALTER TABLE "payment_orders" DROP CONSTRAINT "payment_orders_status_check";
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_status_check"
  CHECK ("status" IN ('created', 'paid', 'needs_review', 'expired'));

-- A parent (or guardian) account linked to one of the school's students.
CREATE TABLE "guardian_links" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "guardian_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guardian_links_unique" UNIQUE ("tenant_id", "user_id", "student_id")
);
CREATE INDEX "guardian_links_tenant_id_user_id_idx" ON "guardian_links"("tenant_id", "user_id");
ALTER TABLE "guardian_links" ADD CONSTRAINT "guardian_links_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "guardian_links" ADD CONSTRAINT "guardian_links_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT;
ALTER TABLE "guardian_links" ADD CONSTRAINT "guardian_links_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;

-- A payment plan: the year's outstanding split into dated instalments.
CREATE TABLE "instalments" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "seq" INTEGER NOT NULL,
    "due_on" DATE NOT NULL,
    "amount" NUMERIC(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "instalments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "instalments_seq_positive" CHECK ("seq" > 0),
    CONSTRAINT "instalments_amount_positive" CHECK ("amount" > 0),
    CONSTRAINT "instalments_unique_seq" UNIQUE ("tenant_id", "student_id", "academic_year_id", "seq")
);
ALTER TABLE "instalments" ADD CONSTRAINT "instalments_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "instalments" ADD CONSTRAINT "instalments_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "instalments" ADD CONSTRAINT "instalments_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;

-- Outbox: messages queued in the same transaction as the event that caused them, sent by the worker.
CREATE TABLE "notifications" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "recipient" VARCHAR(254) NOT NULL,
    "template" VARCHAR(60) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_channel_check" CHECK ("channel" IN ('email', 'whatsapp')),
    CONSTRAINT "notifications_status_check" CHECK ("status" IN ('queued', 'sent', 'failed')),
    CONSTRAINT "notifications_attempts_check" CHECK ("attempts" >= 0),
    CONSTRAINT "notifications_recipient_check" CHECK (char_length("recipient") >= 4),
    CONSTRAINT "notifications_sent_consistent" CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL))
);
CREATE INDEX "notifications_queue_idx" ON "notifications"("status", "channel", "next_attempt_at");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");

-- Per-school totals for the group dashboard. Written by the worker, read only through platform.group_summary.
CREATE TABLE "school_aggregates" (
    "tenant_id" BIGINT NOT NULL,
    "organisation_id" BIGINT,
    "collections" NUMERIC(18,2) NOT NULL DEFAULT 0,
    "outstanding" NUMERIC(18,2) NOT NULL DEFAULT 0,
    "admitted_count" INTEGER NOT NULL DEFAULT 0,
    "refreshed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "school_aggregates_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "school_aggregates_admitted_check" CHECK ("admitted_count" >= 0)
);
ALTER TABLE "school_aggregates" ADD CONSTRAINT "school_aggregates_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "school_aggregates" ADD CONSTRAINT "school_aggregates_org_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT;
CREATE INDEX "school_aggregates_organisation_id_idx" ON "school_aggregates"("organisation_id");

-- Who may see a group's dashboard. Not tenant-scoped: an organisation can span schools.
CREATE TABLE "organisation_memberships" (
    "organisation_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "role" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "organisation_memberships_pkey" PRIMARY KEY ("organisation_id", "user_id"),
    CONSTRAINT "organisation_memberships_role_check" CHECK ("role" = 'owner')
);
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_org_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT;
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT;

-- Row-level security on the new tenant tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['guardian_links', 'instalments', 'notifications', 'school_aggregates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, DELETE ON guardian_links TO erp_app;
GRANT SELECT, INSERT, DELETE ON instalments TO erp_app;
GRANT SELECT, INSERT, UPDATE ON notifications TO erp_app;
GRANT SELECT, INSERT, UPDATE ON school_aggregates TO erp_app;
GRANT SELECT ON organisation_memberships TO erp_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app;
GRANT SELECT ON organisations TO erp_resolver;

-- The group summary. Returns nothing unless the user is an owner of the organisation, so a non-member
-- learns nothing, not even that the group exists. It returns totals only, never student rows.
CREATE OR REPLACE FUNCTION platform.group_summary(p_user_id bigint, p_org_code text)
RETURNS TABLE (organisation_code text, schools bigint, collections text, outstanding text, admitted bigint, refreshed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_org bigint;
BEGIN
  SELECT o.id INTO v_org
  FROM organisations o
  JOIN organisation_memberships om ON om.organisation_id = o.id
  WHERE o.code = p_org_code AND om.user_id = p_user_id;

  IF v_org IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p_org_code,
         count(*)::bigint,
         COALESCE(sum(a.collections), 0)::text,
         COALESCE(sum(a.outstanding), 0)::text,
         COALESCE(sum(a.admitted_count), 0)::bigint,
         min(a.refreshed_at)
  FROM school_aggregates a
  WHERE a.organisation_id = v_org;
END
$$;
ALTER FUNCTION platform.group_summary(bigint, text) OWNER TO erp_resolver;
REVOKE ALL ON FUNCTION platform.group_summary(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.group_summary(bigint, text) TO erp_app;
GRANT SELECT ON school_aggregates, organisation_memberships TO erp_resolver;
