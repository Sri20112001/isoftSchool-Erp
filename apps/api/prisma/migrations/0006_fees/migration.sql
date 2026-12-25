-- Phase 3: fee heads, fee plans, charges, and receipts with payment, void and gap-free numbering.
-- Hand-written to match prisma/schema.prisma. Run as erp_owner.
-- Amounts are NUMERIC(18,2). Receipts are never deleted; a void is recorded on the row.

CREATE TABLE "fee_heads" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fee_heads_pkey" PRIMARY KEY ("id")
);

-- Amount per class, per year, per fee head.
CREATE TABLE "fee_plans" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "fee_head_id" BIGINT NOT NULL,
    "amount" NUMERIC(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fee_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fee_plans_amount_nonnegative" CHECK ("amount" >= 0)
);

-- One charge per student, year and fee head. Generation is idempotent because of this key.
CREATE TABLE "fee_charges" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "fee_head_id" BIGINT NOT NULL,
    "amount" NUMERIC(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fee_charges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fee_charges_amount_positive" CHECK ("amount" > 0)
);

-- Receipts gain the payer, year, mode and void fields.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM receipts) THEN
    RAISE EXCEPTION 'receipts must be empty before migration 0006 (no writer existed before Phase 3)';
  END IF;
END $$;

ALTER TABLE "receipts"
  ADD COLUMN "student_id" BIGINT NOT NULL,
  ADD COLUMN "academic_year_id" BIGINT NOT NULL,
  ADD COLUMN "mode" VARCHAR(20) NOT NULL,
  ADD COLUMN "reference" VARCHAR(60),
  ADD COLUMN "voided_at" TIMESTAMPTZ(6),
  ADD COLUMN "void_reason" VARCHAR(200),
  ADD CONSTRAINT "receipts_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "receipts_mode_check" CHECK ("mode" IN ('cash', 'bank', 'upi', 'cheque', 'card')),
  ADD CONSTRAINT "receipts_void_reason_required" CHECK ("voided_at" IS NULL OR "void_reason" IS NOT NULL);

-- Public ids
CREATE UNIQUE INDEX "fee_heads_public_id_key" ON "fee_heads"("public_id");
CREATE UNIQUE INDEX "fee_plans_public_id_key" ON "fee_plans"("public_id");
CREATE UNIQUE INDEX "fee_charges_public_id_key" ON "fee_charges"("public_id");

-- Natural keys and composite-FK targets
CREATE UNIQUE INDEX "fee_heads_tenant_id_code_key" ON "fee_heads"("tenant_id", "code");
CREATE UNIQUE INDEX "fee_heads_tenant_id_id_key" ON "fee_heads"("tenant_id", "id");
CREATE UNIQUE INDEX "fee_plans_tenant_id_year_class_head_key" ON "fee_plans"("tenant_id", "academic_year_id", "class_id", "fee_head_id");
CREATE UNIQUE INDEX "fee_charges_tenant_id_student_year_head_key" ON "fee_charges"("tenant_id", "student_id", "academic_year_id", "fee_head_id");
CREATE INDEX "receipts_tenant_id_student_year_idx" ON "receipts"("tenant_id", "student_id", "academic_year_id");

-- Foreign keys. Composite keys with tenant_id keep every reference inside one school.
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_class_fkey" FOREIGN KEY ("tenant_id", "class_id") REFERENCES "classes"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_head_fkey" FOREIGN KEY ("tenant_id", "fee_head_id") REFERENCES "fee_heads"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_head_fkey" FOREIGN KEY ("tenant_id", "fee_head_id") REFERENCES "fee_heads"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;

-- Row-level security on the new tenant tables (receipts already has it from migration 0002).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fee_heads', 'fee_plans', 'fee_charges'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON fee_heads, fee_plans, fee_charges TO erp_app;
-- Receipts are never deleted. Migration 0002 granted table-wide UPDATE and DELETE, so take them back:
-- after issue, only the void fields may change, and only by setting them.
REVOKE UPDATE, DELETE ON receipts FROM erp_app;
GRANT SELECT, INSERT ON receipts TO erp_app;
GRANT UPDATE ("voided_at", "void_reason") ON receipts TO erp_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app;
