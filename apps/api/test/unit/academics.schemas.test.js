import { test } from "node:test";
import assert from "node:assert/strict";
import { academicYearInput, classInput, subjectInput } from "../../src/modules/academics/academics.schemas.js";
import { isRealDate } from "../../src/lib/validate.js";

const ok = (schema, data) => assert.equal(schema.safeParse(data).success, true, JSON.stringify(schema.safeParse(data).error?.issues));
const bad = (schema, data) => assert.equal(schema.safeParse(data).success, false);

test("isRealDate rejects impossible calendar dates", () => {
  assert.equal(isRealDate("2026-02-28"), true);
  assert.equal(isRealDate("2026-02-30"), false);
  assert.equal(isRealDate("2026-13-01"), false);
  assert.equal(isRealDate("26-04-01"), false);
});

test("academic year needs a code that matches its dates", () => {
  ok(academicYearInput, { code: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31" });
  bad(academicYearInput, { code: "2026-28", startsOn: "2026-04-01", endsOn: "2027-03-31" });
  bad(academicYearInput, { code: "2027-28", startsOn: "2026-04-01", endsOn: "2028-03-31" });
});

test("academic year end must come after start", () => {
  bad(academicYearInput, { code: "2026-27", startsOn: "2027-04-01", endsOn: "2026-03-31" });
});

test("academic year rejects unknown fields", () => {
  bad(academicYearInput, { code: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31", extra: 1 });
});

test("class ordinal must be a positive integer", () => {
  ok(classInput, { name: "Class 5", ordinal: 5 });
  bad(classInput, { name: "Class 5", ordinal: 0 });
  bad(classInput, { name: "Class 5", ordinal: 5.5 });
  bad(classInput, { name: "   ", ordinal: 5 });
});

test("subject code is upper-cased and limited to letters, digits and hyphens", () => {
  const parsed = subjectInput.parse({ code: " eng-01 ", name: "English" });
  assert.equal(parsed.code, "ENG-01");
  bad(subjectInput, { code: "ENG 01", name: "English" });
});
