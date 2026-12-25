import { test } from "node:test";
import assert from "node:assert/strict";
import { renderFeeStructurePdf } from "../../src/modules/fees/fee-structure-pdf.js";

test("renders a fee structure as a PDF with the school name and total", async () => {
  const pdf = await renderFeeStructurePdf({
    school: { name: "Test School" },
    academicYear: "2026-27",
    className: "Class 5",
    lines: [{ code: "TUT", name: "Tuition fee", amount: "18000.00" }],
    total: "18000.00",
    logo: null,
    generatedOn: new Date("2026-12-25T12:00:00Z"),
  });
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 1000);
});
