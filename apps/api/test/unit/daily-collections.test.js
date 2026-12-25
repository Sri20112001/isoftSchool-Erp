import { test } from "node:test";
import assert from "node:assert/strict";
import { schoolDayBounds } from "../../src/lib/school-time.js";
import { summariseCollections, SUMMARY_MODES } from "../../src/modules/fees/collections.rules.js";

test("a school day starts at midnight India time, so it is 18:30 UTC the day before", () => {
  const { start, end } = schoolDayBounds("2026-12-25");
  assert.equal(start.toISOString(), "2026-12-24T18:30:00.000Z");
  assert.equal(end.toISOString(), "2026-12-25T18:30:00.000Z");
});

test("totals add up across modes, with zero rows for modes not used", () => {
  const s = summariseCollections(
    [
      { mode: "cash", paise: 50000n },
      { mode: "cash", paise: 25050n },
      { mode: "upi", paise: 100000n },
      { mode: "online", paise: 12000n },
    ],
    [],
  );
  const byMode = Object.fromEntries(s.byMode.map((e) => [e.mode, e]));
  assert.deepEqual(s.byMode.map((e) => e.mode), SUMMARY_MODES);
  assert.equal(byMode.cash.count, 2);
  assert.equal(byMode.cash.paise, 75050n);
  assert.equal(byMode.bank.count, 0);
  assert.equal(s.total.count, 4);
  assert.equal(s.total.paise, 187050n);
});

test("voided receipts are reported apart and do not reduce the total", () => {
  const s = summariseCollections([{ mode: "cash", paise: 10000n }], [{ paise: 3000n }, { paise: 2000n }]);
  assert.equal(s.total.paise, 10000n);
  assert.deepEqual(s.voided, { count: 2, paise: 5000n });
});
