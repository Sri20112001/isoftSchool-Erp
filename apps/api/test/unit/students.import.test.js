import { test } from "node:test";
import assert from "node:assert/strict";
import { validateImportRows } from "../../src/modules/students/students.import.js";
import { studentInput } from "../../src/modules/students/students.schemas.js";

const good = (over = {}) => ({
  studentCode: "S-001",
  fullName: "Asha Kumar",
  academicYearCode: "2026-27",
  className: "Class 5",
  sectionName: "A",
  rollNo: 1,
  ...over,
});

test("a clean file passes and keeps every row", () => {
  const plan = validateImportRows([good(), good({ studentCode: "S-002", rollNo: 2 })]);
  assert.equal(plan.ok, true);
  assert.equal(plan.rows.length, 2);
  assert.equal(plan.errors.length, 0);
});

test("every bad row is reported, with its row number, in one pass", () => {
  const plan = validateImportRows([
    good(),
    good({ studentCode: "S-002", fullName: "" }),
    good({ studentCode: "S-003", dateOfBirth: "2019-02-30" }),
  ]);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.errors.map((e) => e.row), [2, 3]);
});

test("a duplicate student code inside the file is an error", () => {
  const plan = validateImportRows([good(), good({ rollNo: 2 })]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors[0].message, /repeats row 1/);
});

test("the same roll number twice in one section and year is an error, case-insensitive on names", () => {
  const plan = validateImportRows([
    good(),
    good({ studentCode: "S-002", className: "class 5", sectionName: "a" }),
  ]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors[0].message, /roll 1/);
});

test("a class without a year or section is rejected", () => {
  const plan = validateImportRows([{ studentCode: "S-009", fullName: "X", className: "Class 5" }]);
  assert.equal(plan.ok, false);
});

test("a roll number without a class is rejected", () => {
  const plan = validateImportRows([{ studentCode: "S-009", fullName: "X", rollNo: 3 }]);
  assert.equal(plan.ok, false);
});

test("student codes must be safe identifiers", () => {
  assert.equal(studentInput.safeParse({ studentCode: "S 001", fullName: "X" }).success, false);
  assert.equal(studentInput.safeParse({ studentCode: "../etc", fullName: "X" }).success, false);
  assert.equal(studentInput.safeParse({ studentCode: "2026/S-001", fullName: "X" }).success, true);
});

test("guardian phone numbers are checked, not just stored", () => {
  assert.equal(studentInput.safeParse({ studentCode: "S1", fullName: "X", guardianPhone: "+91 98765 43210" }).success, true);
  assert.equal(studentInput.safeParse({ studentCode: "S1", fullName: "X", guardianPhone: "call me" }).success, false);
});
