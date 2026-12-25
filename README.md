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
- Payments need an `Idempotency-Key` header (8 to 80 characters). A repeat with the same key returns the first receipt (status 200, `Idempotent-Replayed: true`). The same key with a different payment is refused.
- Non-cash payments (bank, UPI, cheque, card) need a reference. A live reference can be used once per school. Voiding frees it.
- Receipt PDF: `GET /api/v1/fees/receipts/:id/pdf`. It shows the school's name and logo, and a VOID mark on voided receipts.
- School logo: `PUT /api/v1/school/logo` with `{ contentType, dataBase64 }`, PNG or JPEG only, at most 64 KB, admin only. `GET /api/v1/school/logo` returns it.
- Import: an `openingBalance` column (with `academicYearCode`) creates a charge under the `OPENING` fee head. The response reconciles the file total with the ledger. An opening balance cannot change once the student has payments or adjustments that year.
- Money is held as whole paise in JavaScript and `NUMERIC(18,2)` in PostgreSQL.

## Phase 2 (academics and students)

- Academic years, classes, sections and subjects: `/api/v1/academics/...`. Reading needs `academics.read`, writing needs `academics.manage` (admin only).
- Students and enrolments: `/api/v1/students/...`. Reading needs `students.read`, writing needs `students.write`.
- Bulk import: `POST /api/v1/students/import` takes `{ "rows": [...] }` (max 500). It is a dry run unless the query has `dryRun=false`. A file with any error is refused whole, and the error lists the row.
- SQL checks for the Phase 2 tables: `npm run test:sql -w @isofterp/api` runs `verify-academics.mjs` too.
- Unit tests that need no database: `node --test test/unit/*.test.js`.

Migrations must be run as the owner role (`erp_owner`). Running them as a superuser leaves the new objects owned by the wrong role.

The `apps/api` folder holds the Phase 0 to 2 checklists.

## Phase 4: walk-in admissions and payment webhooks

Online applications are not built yet. Razorpay, Cashfree and PayU adapters are not built either: they need sandbox keys.
The payment webhook framework runs against a mock provider.

Walk-in admissions (`/api/v1/admissions`, permission `admissions.manage` to write, `admissions.read` to read):
- `PUT /seats` sets the seats for a class and year. `GET /seats?academicYearId=` shows seats, admitted and seats left.
- `POST /applications` records a walk-in applicant. `GET /applications` lists them, with optional filters.
- `POST /applications/:id/admit` creates the student and enrols them in a section of the class. It locks the seat row first, so two admissions cannot take the last seat. A section from another class is refused.
- `POST /applications/:id/reject` and `/withdraw` close an application that is still applied.

Payments (`/api/v1/payments`):
- `POST /orders` starts an online payment for a student's outstanding balance. It needs an `Idempotency-Key`. The provider must be enabled.
- Webhooks: `POST /api/v1/webhooks/payments/:provider`. This route is outside the school subdomain and is mounted before the JSON parser, so the signature is checked over the raw body. The school is found from the provider's order id.
- A webhook event is stored once per provider and event id, in the same transaction as its effect. A repeat returns `duplicate` and records nothing.
- An amount that does not match the order, or a payment that cannot be applied, sets the order to `needs_review` for the office. The webhook still returns 200.
- Online payments are recorded as receipts with mode `online`, using the provider's payment id as the reference.

Mock provider (tests and local work only):
- Set `PAYMENT_MOCK_ENABLED=true` and `PAYMENT_MOCK_SECRET` (32+ characters). Production refuses to start with it enabled.
- Signatures are HMAC-SHA256 of the raw body, sent in the `x-payment-signature` header.

Tests: `npm run test:unit` covers the mock provider. `npm run test:sql` includes `verify-admissions-payments.mjs`.
