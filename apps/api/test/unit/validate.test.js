import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { parseOrThrow, dateOnly, toDateColumn } from "../../src/lib/validate.js";
import { isUuid } from "../../src/lib/public-id.js";
import { AppError } from "../../src/lib/errors.js";

test("parseOrThrow names the failing field in a 400", () => {
  const schema = z.object({ name: z.string().min(3) });
  assert.throws(
    () => parseOrThrow(schema, { name: "a" }),
    (err) => err instanceof AppError && err.status === 400 && /^name:/.test(err.message),
  );
});

test("date columns round-trip as YYYY-MM-DD without a timezone shift", () => {
  assert.equal(dateOnly(toDateColumn("2026-04-01")), "2026-04-01");
  assert.equal(dateOnly(toDateColumn("2000-12-31")), "2000-12-31");
  assert.equal(dateOnly(null), null);
});

test("public ids must be UUIDs", () => {
  assert.equal(isUuid("3f2504e0-4f89-41d3-9a0c-0305e82c3301"), true);
  assert.equal(isUuid("1"), false);
  assert.equal(isUuid("' OR 1=1 --"), false);
});
