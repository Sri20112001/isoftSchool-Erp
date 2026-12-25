-- One-time setup per environment, run as a superuser (not by the migration).
-- erp_owner: runs migrations. Not superuser, not BYPASSRLS.
-- erp_app: the API at runtime. NOBYPASSRLS, so RLS always applies.
-- erp_resolver: owns the narrow SECURITY DEFINER lookup functions only.
--               BYPASSRLS lets those functions read across schools safely
--               (they return only identity and the caller's own membership data).

CREATE ROLE erp_owner LOGIN;
CREATE ROLE erp_app LOGIN NOBYPASSRLS;
CREATE ROLE erp_resolver NOLOGIN BYPASSRLS;
GRANT erp_resolver TO erp_owner;
-- Dedicated schema for BYPASSRLS lookup functions. The owner needs CREATE here to
-- create them and hand ownership to erp_resolver.
CREATE SCHEMA platform AUTHORIZATION erp_resolver;
GRANT USAGE, CREATE ON SCHEMA platform TO erp_owner;
GRANT USAGE ON SCHEMA platform TO erp_app;
-- Then: CREATE DATABASE isofterp OWNER erp_owner;
