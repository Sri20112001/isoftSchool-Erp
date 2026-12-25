import { test } from "node:test";
import assert from "node:assert/strict";
import { requestHash } from "../../src/lib/idempotency.js";
import { decodeLogo, LOGO_MAX_BYTES } from "../../src/modules/school/logo.codec.js";
import { renderReceiptPdf } from "../../src/modules/fees/receipt-pdf.js";
import { importRow } from "../../src/modules/students/students.schemas.js";
import { collectInput } from "../../src/modules/fees/fees.schemas.js";

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString("base64");

test("the same payment always hashes the same, whatever the key order", () => {
  assert.equal(requestHash({ a: "1", b: "2" }), requestHash({ b: "2", a: "1" }));
  assert.notEqual(requestHash({ a: "1", b: "2" }), requestHash({ a: "1", b: "3" }));
});

test("a logo must be a real PNG or JPEG, checked by its bytes", () => {
  assert.equal(decodeLogo("image/png", PNG_1x1).length > 0, true);
  assert.equal(decodeLogo("image/jpeg", JPEG_HEAD).length, 6);
  // A PNG sent as JPEG, and plain text sent as PNG, are both refused.
  assert.throws(() => decodeLogo("image/jpeg", PNG_1x1));
  assert.throws(() => decodeLogo("image/png", Buffer.from("hello world").toString("base64")));
  assert.throws(() => decodeLogo("image/gif", PNG_1x1));
  assert.throws(() => decodeLogo("image/png", "not base64!"));
});

test("a logo over the size cap is refused", () => {
  const big = Buffer.alloc(LOGO_MAX_BYTES + 1);
  big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  assert.throws(() => decodeLogo("image/jpeg", big.toString("base64")));
});

test("a receipt renders to a PDF with the school name, with or without a logo", async () => {
  const receipt = {
    receiptNo: "RC/2026-27/000001", createdAt: new Date(), academicYear: "2026-27",
    amount: "5000.00", mode: "cash", reference: null, voidedAt: null, voidReason: null,
  };
  const student = { studentCode: "S-1", fullName: "Asha Kumar" };
  const plain = await renderReceiptPdf({ school: { name: "APCV" }, receipt, student, logo: null });
  assert.equal(plain.subarray(0, 4).toString(), "%PDF");
  const withLogo = await renderReceiptPdf({
    school: { name: "APCV" }, receipt, student, logo: { data: Buffer.from(PNG_1x1, "base64") },
  });
  assert.equal(withLogo.subarray(0, 4).toString(), "%PDF");
  const voided = await renderReceiptPdf({
    school: { name: "APCV" }, receipt: { ...receipt, voidedAt: new Date(), voidReason: "Wrong student" }, student, logo: null,
  });
  assert.equal(voided.subarray(0, 4).toString(), "%PDF");
});

test("an import row may carry an opening balance only with a year", () => {
  const base = { studentCode: "O-1", fullName: "Opening" };
  assert.equal(importRow.safeParse({ ...base, academicYearCode: "2026-27", openingBalance: "1500.50" }).success, true);
  assert.equal(importRow.safeParse({ ...base, openingBalance: "1500" }).success, false);
  assert.equal(importRow.safeParse({ ...base, academicYearCode: "2026-27", openingBalance: "-5" }).success, false);
});

test("a non-cash payment needs a reference; a cash payment may omit it", () => {
  const base = { studentId: "d9428888-122b-11e1-b85c-61cd3cbb3210", academicYearId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", amount: "100" };
  assert.equal(collectInput.safeParse({ ...base, mode: "cash" }).success, true);
  assert.equal(collectInput.safeParse({ ...base, mode: "bank" }).success, false);
  assert.equal(collectInput.safeParse({ ...base, mode: "upi", reference: "UPI-98765" }).success, true);
});
