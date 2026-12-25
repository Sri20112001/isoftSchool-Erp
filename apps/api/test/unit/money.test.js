import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMoney, formatMoney, moneyFromDb } from "../../src/lib/money.js";

test("parses whole and fractional amounts to paise", () => {
  assert.equal(parseMoney("1500"), 150000n);
  assert.equal(parseMoney("1500.5"), 150050n);
  assert.equal(parseMoney("1500.50"), 150050n);
  assert.equal(parseMoney("0.01"), 1n);
});

test("rejects amounts that cannot be exact money", () => {
  for (const bad of ["1.234", "-5", "1e3", "abc", "", "12,000", " 5", 5, null]) {
    assert.equal(parseMoney(bad), null, `should reject ${JSON.stringify(bad)}`);
  }
});

test("formats paise back to two decimals", () => {
  assert.equal(formatMoney(150050n), "1500.50");
  assert.equal(formatMoney(5n), "0.05");
  assert.equal(formatMoney(-150n), "-1.50");
});

test("sums do not drift the way floats do", () => {
  // 0.1 + 0.2 is not 0.3 in floats; in paise it is exact.
  const total = parseMoney("0.10") + parseMoney("0.20");
  assert.equal(formatMoney(total), "0.30");
});

test("reads database decimals exactly", () => {
  assert.equal(moneyFromDb({ toFixed: () => "12000.00" }), 1200000n);
  assert.equal(moneyFromDb(0), 0n);
  assert.throws(() => moneyFromDb("not money"));
});
