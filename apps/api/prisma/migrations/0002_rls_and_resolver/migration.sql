-- Hand-written. Runs after 0001_initial_schema, as the owner role.
-- The runtime role erp_app must exist already (created once per environment).

-- Tenants table is not readable by the runtime role; schools are resolved through the function below.
REVOKE ALL ON tenants FROM erp_app;

CREATE OR REPLACE FUNCTION resolve_tenant_by_code(p_code text)
RETURNS TABLE (id bigint, code text, name text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT t.id, t.code, t.name, t.status FROM tenants t WHERE t.code = p_code
$$;
REVOKE ALL ON FUNCTION resolve_tenant_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_tenant_by_code(text) TO erp_app;

-- Tenant-owned tables: enabled, forced, one policy each.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students', 'receipts', 'receipt_counters'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON students, receipts, receipt_counters TO erp_app;
