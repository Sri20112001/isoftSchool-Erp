-- Phase 2: academic years, classes, sections, subjects, enrolments; student record fields.
-- Hand-written to match prisma/schema.prisma. Constraints that Prisma cannot express
-- (CHECK constraints, the partial unique index for one current year, RLS policies)
-- live here only, the same way migrations 0002 and 0003 handle them.

-- Student record fields
ALTER TABLE "students"
  ADD COLUMN "date_of_birth" DATE,
  ADD COLUMN "guardian_name" VARCHAR(200),
  ADD COLUMN "guardian_phone" VARCHAR(20),
  ADD COLUMN "status" VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "students" ADD CONSTRAINT "students_status_check"
  CHECK ("status" IN ('active', 'left', 'graduated'));
-- Target for composite foreign keys from enrolments: a row can only point at its own school's student.
CREATE UNIQUE INDEX "students_tenant_id_id_key" ON "students"("tenant_id", "id");

-- Academic years
CREATE TABLE "academic_years" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "code" VARCHAR(9) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academic_years_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "academic_years_code_format" CHECK ("code" ~ '^[0-9]{4}-[0-9]{2}$'),
    CONSTRAINT "academic_years_dates" CHECK ("ends_on" > "starts_on")
);

-- Classes (grade levels) and sections
CREATE TABLE "classes" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "classes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "classes_ordinal_positive" CHECK ("ordinal" > 0)
);

CREATE TABLE "sections" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "name" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sections_pkey" PRIMARY KEY ("id")
);

-- Subjects (school-wide catalogue)
CREATE TABLE "subjects" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subjects_pkey" PRIMARY KEY ("id")
);

-- Enrolments: a student in a section for one academic year
CREATE TABLE "enrollments" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "tenant_id" BIGINT NOT NULL,
    "academic_year_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "section_id" BIGINT NOT NULL,
    "roll_no" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "enrollments_roll_positive" CHECK ("roll_no" IS NULL OR "roll_no" > 0)
);

-- Public ids
CREATE UNIQUE INDEX "academic_years_public_id_key" ON "academic_years"("public_id");
CREATE UNIQUE INDEX "classes_public_id_key" ON "classes"("public_id");
CREATE UNIQUE INDEX "sections_public_id_key" ON "sections"("public_id");
CREATE UNIQUE INDEX "subjects_public_id_key" ON "subjects"("public_id");
CREATE UNIQUE INDEX "enrollments_public_id_key" ON "enrollments"("public_id");

-- Natural keys within a school, and composite-FK targets (tenant_id, id)
CREATE UNIQUE INDEX "academic_years_tenant_id_code_key" ON "academic_years"("tenant_id", "code");
CREATE UNIQUE INDEX "academic_years_tenant_id_id_key" ON "academic_years"("tenant_id", "id");
-- At most one current academic year per school (partial index; not expressible in Prisma).
CREATE UNIQUE INDEX "academic_years_one_current_key" ON "academic_years"("tenant_id") WHERE "is_current";
CREATE UNIQUE INDEX "classes_tenant_id_name_key" ON "classes"("tenant_id", "name");
CREATE UNIQUE INDEX "classes_tenant_id_id_key" ON "classes"("tenant_id", "id");
CREATE UNIQUE INDEX "sections_tenant_id_class_id_name_key" ON "sections"("tenant_id", "class_id", "name");
CREATE UNIQUE INDEX "sections_tenant_id_id_key" ON "sections"("tenant_id", "id");
CREATE UNIQUE INDEX "subjects_tenant_id_code_key" ON "subjects"("tenant_id", "code");
CREATE UNIQUE INDEX "subjects_tenant_id_id_key" ON "subjects"("tenant_id", "id");
-- One enrolment per student per year; roll numbers unique within a section and year.
CREATE UNIQUE INDEX "enrollments_tenant_id_year_student_key" ON "enrollments"("tenant_id", "academic_year_id", "student_id");
CREATE UNIQUE INDEX "enrollments_tenant_id_year_section_roll_key" ON "enrollments"("tenant_id", "academic_year_id", "section_id", "roll_no");

-- Foreign keys. Composite keys with tenant_id mean a row cannot reference another school's row.
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "classes" ADD CONSTRAINT "classes_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "sections" ADD CONSTRAINT "sections_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "sections" ADD CONSTRAINT "sections_class_fkey" FOREIGN KEY ("tenant_id", "class_id") REFERENCES "classes"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_year_fkey" FOREIGN KEY ("tenant_id", "academic_year_id") REFERENCES "academic_years"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_section_fkey" FOREIGN KEY ("tenant_id", "section_id") REFERENCES "sections"("tenant_id", "id") ON DELETE RESTRICT;

-- Row-level security on every new tenant table, same pattern as migration 0002.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years', 'classes', 'sections', 'subjects', 'enrollments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::bigint)', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON academic_years, classes, sections, subjects, enrollments TO erp_app;
-- Id sequences for the new tables (and the existing ones) for the runtime role.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app;
