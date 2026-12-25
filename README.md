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

## Phase 3 (fees)

- Fee heads: `/api/v1/fees/heads`. Fee plans set the amount per class, year and head: `/api/v1/fees/plans`.
- `POST /api/v1/fees/charges/generate` creates charges for active enrolled students. Running it twice creates nothing new. A plan change does not alter charges already generated.
- Collecting: `POST /api/v1/fees/receipts` locks the student row, refuses more than the outstanding balance, and issues the next gap-free receipt number (`RC/<year>/<six digits>`).
- Voiding: `POST /api/v1/fees/receipts/:id/void` (admin only). Receipts are never deleted or edited. A void keeps the number and records the reason.
- Adjustments and waivers: `POST /api/v1/fees/students/:studentId/adjustments` (signed amount, may be negative) and `.../waivers` (positive amount, stored negative). Both need `fees.manage`, a reason of at least three characters, and an existing charge for that fee head. Neither may take a fee head or the total balance below zero.
- Adjustments and waivers are append-only. A mistake is corrected with another entry, not an edit.
- Money is held as whole paise in JavaScript and `NUMERIC(18,2)` in PostgreSQL.

## Phase 2 (academics and students)

- Academic years, classes, sections and subjects: `/api/v1/academics/...`. Reading needs `academics.read`, writing needs `academics.manage` (admin only).
- Students and enrolments: `/api/v1/students/...`. Reading needs `students.read`, writing needs `students.write`.
- Bulk import: `POST /api/v1/students/import` takes `{ "rows": [...] }` (max 500). It is a dry run unless the query has `dryRun=false`. A file with any error is refused whole, and the error lists the row.
- SQL checks for the Phase 2 tables: `npm run test:sql -w @isofterp/api` runs `verify-academics.mjs` too.
- Unit tests that need no database: `node --test test/unit/*.test.js`.

Migrations must be run as the owner role (`erp_owner`). Running them as a superuser leaves the new objects owned by the wrong role.

The `apps/api` folder holds the Phase 0 to 2 checklists.
