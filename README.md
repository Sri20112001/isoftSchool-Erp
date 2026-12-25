# isoftSchool-Erp

iSoftErp Next: multi-tenant school ERP. Backend: Express 5 + Prisma + PostgreSQL 16 in an npm workspaces monorepo.

## Setup (once per environment)

1. Create the roles as a superuser: run `apps/api/prisma/roles.sql`.
2. Create the database owned by `erp_owner`: `CREATE DATABASE isofterp OWNER erp_owner;`
3. Create the `platform` schema in that database, owned by `erp_resolver`:
   `CREATE SCHEMA platform AUTHORIZATION erp_resolver; GRANT USAGE, CREATE ON SCHEMA platform TO erp_owner; GRANT USAGE ON SCHEMA platform TO erp_app;`
4. Copy `.env.example` to `.env` and replace every `CHANGE-ME` and `EXAMPLE-` value.
5. `npm install`, then `npm run db:migrate -w @isofterp/api`.

## Day to day

- `npm run api:dev` starts the API on port 4000.
- `npm run api:test` runs the integration tests. They need `DATABASE_URL` and `DATABASE_ADMIN_URL` pointing at a database whose name contains `test`. The tests truncate it.
- `npm run test:sql -w @isofterp/api` checks RLS, the resolver and the receipt counter directly in SQL.
- `npm run provision -w @isofterp/api -- --code <code> --name "<name>" --admin-email <email>` creates a school.

See `apps/api` for the Phase 0 and Phase 1 checklists.
