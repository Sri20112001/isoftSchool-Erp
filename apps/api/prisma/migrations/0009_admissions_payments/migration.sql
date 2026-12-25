-- Phase 4: walk-in admissions, payment orders and exactly-once webhook processing.
-- Hand-written to match prisma/schema.prisma. Run as erp_owner.

-- Online fee payments are recorded with mode 'online'. A (tenant_id, id) key lets orders point at receipts.
CREATE UNIQUE INDEX "receipts_tenant_id_id_key" ON "receipts"("tenant_id", "id");
ALTER TABLE "receipts" DROP CONSTRAINT "receipts_mode_check";
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_mode_check"
  CHECK ("mode" IN ('cash', 'bank', 'upi', 'cheque', 'card', 'online'));

-- Seats offered per class and year.
CREATE TABLE "admission_seats" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "seats" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admission_seats_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admission_seats_nonnegative" CHECK ("seats" >= 0)
);
CREATE UNIQUE INDEX "admission_seats_tenant_id_year_class_key" ON "admission_seats"("tenant_id", "academic_year_id", "class_id");
ALTER TABLE "admission_seats" ADD CONSTRAINT "admission_seats_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "admission_seats" ADD CONSTRAINT "admission_seats_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "admission_seats" ADD CONSTRAINT "admission_seats_class_fkey" FOREIGN KEY ("tenant_id", "class_id") REFERENCES "classes"("tenant_id", "id") ON DELETE RESTRICT;

-- Applications. An admitted application points at the student it created.
CREATE TABLE "admission_applications" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "applicant_name" VARCHAR(200) NOT NULL,
    "date_of_birth" DATE,
    "guardian_name" VARCHAR(200),
    "guardian_phone" VARCHAR(20),
    "status" VARCHAR(20) NOT NULL DEFAULT 'applied',
    "student_id" BIGINT,
    "decision_note" VARCHAR(200),
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admission_applications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admission_applications_status_check" CHECK ("status" IN ('applied', 'admitted', 'rejected', 'withdrawn')),
    CONSTRAINT "admission_applications_admitted_has_student" CHECK (("status" = 'admitted') = ("student_id" IS NOT NULL)),
    CONSTRAINT "admission_applications_name_required" CHECK (char_length(btrim("applicant_name")) >= 2)
);
CREATE UNIQUE INDEX "admission_applications_public_id_key" ON "admission_applications"("public_id");
CREATE UNIQUE INDEX "admission_applications_tenant_id_id_key" ON "admission_applications"("tenant_id", "id");
CREATE INDEX "admission_applications_tenant_id_year_class_idx" ON "admission_applications"("tenant_id", "academic_year_id", "class_id", "status");
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_class_fkey" FOREIGN KEY ("tenant_id", "class_id") REFERENCES "classes"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT;

-- Payment orders: a fee payment started online, waiting for the provider to confirm it.
CREATE TABLE "payment_orders" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "provider_order_id" VARCHAR(120) NOT NULL,
    "amount" NUMERIC(18,2) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'created',
    "receipt_id" BIGINT,
    "review_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ(6),
    CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_orders_status_check" CHECK ("status" IN ('created', 'paid', 'needs_review')),
    CONSTRAINT "payment_orders_amount_positive" CHECK ("amount" > 0),
    CONSTRAINT "payment_orders_settled_consistent" CHECK (("status" = 'created') = ("settled_at" IS NULL))
);
CREATE UNIQUE INDEX "payment_orders_public_id_key" ON "payment_orders"("public_id");
CREATE UNIQUE INDEX "payment_orders_provider_order_key" ON "payment_orders"("provider", "provider_order_id");
CREATE UNIQUE INDEX "payment_orders_tenant_id_id_key" ON "payment_orders"("tenant_id", "id");
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_receipt_fkey" FOREIGN KEY ("tenant_id", "receipt_id") REFERENCES "receipts"("tenant_id", "id") ON DELETE RESTRICT;

-- Every webhook event the provider sends, recorded once. A repeat is detected by (provider, event_id).
CREATE TABLE "payment_events" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "event_id" VARCHAR(120) NOT NULL,
    "event_type" VARCHAR(60) NOT NULL,
    "provider_order_id" VARCHAR(120) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_events_provider_event_key" ON "payment_events"("provider", "event_id");
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");

-- Row-level security on the new tenant tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['admission_seats', 'admission_applications', 'payment_orders', 'payment_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

-- Grants. Events are append-only. Orders change only in their settlement fields.
GRANT SELECT, INSERT, UPDATE, DELETE ON admission_seats TO erp_app;
GRANT SELECT, INSERT, UPDATE ON admission_applications TO erp_app;
GRANT SELECT, INSERT ON payment_events TO erp_app;
GRANT SELECT, INSERT ON payment_orders TO erp_app;
GRANT UPDATE ("status", "receipt_id", "review_reason", "settled_at") ON payment_orders TO erp_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app;

-- A webhook arrives with no school in its host name, so it finds the school from the provider's order id.
-- Runs as the BYPASSRLS resolver role, as platform.list_memberships_for_user does; it returns only a tenant id.
CREATE OR REPLACE FUNCTION platform.resolve_payment_order_tenant(p_provider text, p_order_id text)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT o.tenant_id FROM payment_orders o WHERE o.provider = p_provider AND o.provider_order_id = p_order_id
$$;
ALTER FUNCTION platform.resolve_payment_order_tenant(text, text) OWNER TO erp_resolver;
REVOKE ALL ON FUNCTION platform.resolve_payment_order_tenant(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.resolve_payment_order_tenant(text, text) TO erp_app;
GRANT SELECT ON payment_orders TO erp_resolver;
