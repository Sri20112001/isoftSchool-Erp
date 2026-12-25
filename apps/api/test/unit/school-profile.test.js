import { test } from "node:test";
import assert from "node:assert/strict";
import { schoolDetailLines } from "../../src/modules/school/school-details.js";
import { schoolProfileInput } from "../../src/modules/school/school-profile.schemas.js";

test("only filled-in details are printed, in a fixed order", () => {
  assert.deepEqual(schoolDetailLines({ address: "12 MG Road, Chennai", phone: "+91 44 2345 6789", email: "office@school.test", registrationNo: "TN/2001/123" }), [
    "12 MG Road, Chennai",
    "Phone +91 44 2345 6789   ·   office@school.test",
    "Registration no. TN/2001/123",
  ]);
  assert.deepEqual(schoolDetailLines({ address: null, phone: null, email: "office@school.test", registrationNo: null }), ["office@school.test"]);
  assert.deepEqual(schoolDetailLines({ address: null, phone: null, email: null, registrationNo: null }), []);
});

test("the profile accepts blanks, normalises email and rejects a bad phone", () => {
  const ok = schoolProfileInput.parse({ address: "  12 MG Road  ", phone: "", email: "Office@School.Test", registrationNo: null });
  assert.deepEqual(ok, { address: "12 MG Road", phone: null, email: "office@school.test", registrationNo: null });
  assert.throws(() => schoolProfileInput.parse({ phone: "call me" }));
  assert.throws(() => schoolProfileInput.parse({ email: "not-an-email" }));
  assert.throws(() => schoolProfileInput.parse({ website: "x.test" }));
});
