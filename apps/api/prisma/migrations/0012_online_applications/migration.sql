-- Online admission applications. Staff review them with the same admit, reject and withdraw actions.
-- Run as erp_owner.
ALTER TABLE "admission_applications"
  ADD COLUMN "source" VARCHAR(20) NOT NULL DEFAULT 'walk_in',
  ADD COLUMN "applicant_email" VARCHAR(254);

ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_source_check"
  CHECK ("source" IN ('walk_in', 'online'));
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_email_check"
  CHECK ("applicant_email" IS NULL OR char_length("applicant_email") >= 5);

-- One pending application per child, class and year. The database enforces it, so two requests
-- at the same moment cannot both get in. A decided application does not block a new one.
CREATE UNIQUE INDEX "admission_applications_pending_child_key"
  ON "admission_applications" ("tenant_id", "academic_year_id", "class_id", lower("applicant_name"), "date_of_birth")
  WHERE "status" = 'applied';
