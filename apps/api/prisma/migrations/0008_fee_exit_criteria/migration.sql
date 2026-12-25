-- Phase 3 exit criteria: idempotent payments, school logo for receipts, bank references.
-- Hand-written to match prisma/schema.prisma. Run as erp_owner.

-- 1. Idempotency keys. A repeated request with the same key returns the first result.
CREATE TABLE "idempotency_keys" (
    "tenant_id" BIGINT NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "scope" VARCHAR(40) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "response" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("tenant_id", "key"),
    CONSTRAINT "idempotency_keys_key_format" CHECK ("key" ~ '^[A-Za-z0-9._:-]{8,80}$')
);
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");

-- 2. School logo, kept in the database (small, PNG or JPEG only). Receipts print it.
CREATE TABLE "school_logos" (
    "tenant_id" BIGINT NOT NULL,
    "content_type" VARCHAR(20) NOT NULL,
    "data" BYTEA NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "school_logos_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "school_logos_type_check" CHECK ("content_type" IN ('image/png', 'image/jpeg')),
    CONSTRAINT "school_logos_size_check" CHECK (octet_length("data") BETWEEN 1 AND 65536)
);
ALTER TABLE "school_logos" ADD CONSTRAINT "school_logos_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");

-- 3. Non-cash receipts must carry a bank or instrument reference, and a live reference
--    can be used once per school. This blocks recording the same bank credit twice.
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_reference_for_non_cash"
  CHECK ("mode" = 'cash' OR "reference" IS NOT NULL);
CREATE UNIQUE INDEX "receipts_tenant_id_reference_live_key" ON "receipts"("tenant_id", "reference")
  WHERE "voided_at" IS NULL AND "reference" IS NOT NULL;

-- Row-level security, same pattern as earlier phases
ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idempotency_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "idempotency_keys"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint);
ALTER TABLE "school_logos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "school_logos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "school_logos"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint);

-- A stored result is never edited or removed; a logo is replaced, not appended to.
GRANT SELECT, INSERT ON idempotency_keys TO erp_app;
GRANT SELECT, INSERT, UPDATE ON school_logos TO erp_app;
