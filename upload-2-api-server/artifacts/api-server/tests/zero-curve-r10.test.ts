import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFedZeroCsv } from "../src/lib/stock-valuation/riskfree";
const csv = "Metadata\nDate,SVENY01,SVENY10\n2026-10-20,3,4\n2026-10-22,8,9";
test("Fed continuous zero yields converted to annual effective rates without future observations", () => {
  const r = parseFedZeroCsv(csv, "2026-10-21")!;
  assert.equal(r.asOf, "2026-10-20");
  assert.equal(r.curveKind, "spot");
  assert.ok(Math.abs(r.pct - Math.expm1(0.04) * 100) < 1e-10);
});
test("Fed stale, missing and non-zero-curve data are rejected", () => {
  assert.equal(parseFedZeroCsv(csv, "2026-11-21"), null);
  assert.equal(
    parseFedZeroCsv("Date,SVENY01,SVENY10\n2026-10-20,,4", "2026-10-21"),
    null,
  );
  assert.equal(
    parseFedZeroCsv("Date,SVENPY01,SVENPY10\n2026-10-20,3,4", "2026-10-21"),
    null,
  );
});
