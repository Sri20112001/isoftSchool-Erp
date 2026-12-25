-- Phase 3b: fee adjustments and waivers, as append-only ledger entries.
-- Hand-written to match prisma/schema.prisma. Run as erp_owner.
-- Adjustment: corrects a charge, positive or negative. Waiver: forgives an amount, stored negative.

CREATE TABLE "fee_adjustments" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "fee_head_id" BIGINT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "amount" NUMERIC(18,2) NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fee_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fee_adjustments_kind_check" CHECK ("kind" IN ('adjustment', 'waiver')),
    CONSTRAINT "fee_adjustments_amount_nonzero" CHECK ("amount" <> 0),
    -- A waiver reduces what is owed, so it is always stored as a negative amount.
    CONSTRAINT "fee_adjustments_waiver_negative" CHECK ("kind" = 'adjustment' OR "amount" < 0),
    CONSTRAINT "fee_adjustments_reason_required" CHECK (char_length(btrim("reason")) >= 3)
);

CREATE UNIQUE INDEX "fee_adjustments_public_id_key" ON "fee_adjustments"("public_id");
CREATE INDEX "fee_adjustments_tenant_id_student_year_idx" ON "fee_adjustments"("tenant_id", "student_id", "academic_year_id");

ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_head_fkey" FOREIGN KEY ("tenant_id", "fee_head_id") REFERENCES "fee_heads"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT;

ALTER TABLE "fee_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_adjustments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fee_adjustments"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint);

-- Append-only: the runtime role may read and add entries, never change or remove them.
GRANT SELECT, INSERT ON fee_adjustments TO erp_app;
-- The id sequence is new too; migration 0006's blanket grant ran before this table existed.
GRANT USAGE, SELECT ON SEQUENCE "fee_adjustments_id_seq" TO erp_app;
