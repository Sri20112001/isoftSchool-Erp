import { test } from "node:test";
import assert from "node:assert/strict";
import { onlineApplicationInput } from "../../src/modules/admissions/public-admissions.schemas.js";

const base = {
  classId: "9b1f2c8e-3a4d-4e5f-8a6b-7c8d9e0f1a2b",
  applicantName: "Asha Kumar",
  dateOfBirth: "2019-06-14",
};

test("a valid online application is accepted and the email is lowercased", () => {
  const parsed = onlineApplicationInput.parse({ ...base, applicantEmail: "Parent@Example.TEST", guardianName: "  Ravi Kumar ", guardianPhone: "" });
  assert.equal(parsed.applicantEmail, "parent@example.test");
  assert.equal(parsed.guardianName, "Ravi Kumar");
  assert.equal(parsed.guardianPhone, null);
});

test("a fake date, a bad email or an unknown field is refused", () => {
  assert.throws(() => onlineApplicationInput.parse({ ...base, dateOfBirth: "2019-02-30" }));
  assert.throws(() => onlineApplicationInput.parse({ ...base, applicantEmail: "not-an-email" }));
  assert.throws(() => onlineApplicationInput.parse({ ...base, status: "admitted" }));
});
