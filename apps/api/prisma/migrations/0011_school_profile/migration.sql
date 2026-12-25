-- School profile: address, phone, email and registration number, shown on receipts and fee structures.
-- Its own table with RLS, like every other school-owned table. Run as erp_owner.
CREATE TABLE "school_profiles" (
    "tenant_id" BIGINT NOT NULL,
    "address" VARCHAR(500),
    "phone" VARCHAR(20),
    "email" VARCHAR(254),
    "registration_no" VARCHAR(60),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "school_profiles_pkey" PRIMARY KEY ("tenant_id")
);
ALTER TABLE "school_profiles" ADD CONSTRAINT "school_profiles_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");

ALTER TABLE "school_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "school_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "school_profiles"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::bigint);

GRANT SELECT, INSERT, UPDATE ON school_profiles TO erp_app;
