// R16 forward test: hashing, forward returns and the protocol statistics.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GENESIS, HORIZON_DAYS, MIN_COHORTS_FOR_VERDICT, canonicalJson, forwardReturnFromBars, isMissingHistory, neweyWestT, returnOverDates, rowHash, shiftDate, spearman,
  summarize, verifyChain, type LedgerPayload, type SummaryEntry,
} from "../src/lib/forward-ledger";

const payload = (symbol: string, price = 10): LedgerPayload => ({
  recordedAt: "2026-11-02T15:00:00.000Z", cohort: "2026-11", band: "large", modelVersion: "2026.10.21-r16", scannerRevision: 32,
  scanStartedAt: "2026-11-01T12:00:00.000Z", scanFinishedAt: "2026-11-02T14:00:00.000Z", symbol, name: symbol, callLabel: "Buy",
  lean: null, confidence: "High", dataGrade: "A", industry: "software", price, value: 14, buyBelow: 11.2, detail: { b: 1, a: [1, { y: 2, x: null }] },
});

test("canonical JSON ignores key order, so a row hashes the same after a database round trip", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, 2], c: "x" } }), canonicalJson({ a: { c: "x", d: [1, 2] }, b: 1 }));
  assert.equal(rowHash(GENESIS, payload("AAA")), rowHash(GENESIS, { ...payload("AAA"), detail: { a: [1, { x: null, y: 2 }], b: 1 } }));
});

const chain = (symbols: string[]) => {
  let prev = GENESIS;
  return symbols.map((s, i) => {
    const p = payload(s);
    const h = rowHash(prev, p);
    const row = { ...p, id: i + 1, prevHash: prev, rowHash: h };
    prev = h;
    return row;
  });
};

test("the hash chain detects an edited row, a removed row and a reordered row", () => {
  const rows = chain(["AAA", "BBB", "CCC"]);
  assert.equal(verifyChain(rows).ok, true);
  const edited = rows.map((r) => (r.id === 2 ? { ...r, price: 9.5 } : r));
  assert.deepEqual([verifyChain(edited).ok, verifyChain(edited).brokenAt], [false, 2]);
  const removed = rows.filter((r) => r.id !== 2);
  assert.deepEqual([verifyChain(removed).ok, verifyChain(removed).brokenAt], [false, 3]);
  const reordered = [rows[0], { ...rows[2], id: 2 }, { ...rows[1], id: 3 }];
  assert.equal(verifyChain(reordered).ok, false);
});

const daily = (from: string, days: number, price: (i: number) => number) =>
  Array.from({ length: days }, (_, i) => ({ date: shiftDate(from, i), adjClose: price(i) }));

test("entry is the first close after the recording day; exit is a year later", () => {
  const bars = daily("2025-01-01", 400, (i) => 100 + i * 0.1);
  const r = forwardReturnFromBars(bars, "2025-01-05", "2026-06-01");
  assert.equal(r.status, "scored");
  if (r.status !== "scored") return;
  assert.equal(r.entryDate, "2025-01-06", "the recording day's own close is not used");
  assert.equal(r.exitDate, shiftDate("2025-01-06", HORIZON_DAYS));
  assert.ok(Math.abs(r.returnPct - ((100 + 370 * 0.1) / (100 + 5 * 0.1) - 1) * 100) < 1e-9);
});

test("unfinished periods wait; a history that stops early is unresolved, never a stale-price return", () => {
  const bars = daily("2025-01-01", 400, () => 50);
  assert.equal(forwardReturnFromBars(bars, "2025-01-05", "2025-06-01").status, "pending");
  const stopped = daily("2025-01-01", 200, () => 50);
  const r = forwardReturnFromBars(stopped, "2025-01-05", "2026-06-01");
  assert.equal(r.status, "unresolved");
  assert.equal(forwardReturnFromBars([], "2025-01-05", "2026-06-01").status, "unresolved");
  assert.equal(forwardReturnFromBars([], "2026-05-30", "2026-06-01").status, "pending");
  assert.ok(isMissingHistory("Price history unavailable for XYZ (HTTP 404)."));
  assert.ok(!isMissingHistory("Price history unavailable for XYZ (HTTP 429)."));
});

test("the benchmark is measured over exactly the stock's entry and exit dates", () => {
  const spy = daily("2025-01-01", 420, (i) => 400 + i).filter((b) => b.date !== "2025-01-06");
  // A missing benchmark bar on the stock's entry day uses the close before it, never a later one.
  assert.ok(Math.abs(returnOverDates(spy, "2025-01-06", "2026-01-06")! - ((400 + 370) / (400 + 4) - 1) * 100) < 1e-9);
  assert.equal(returnOverDates(spy, "2024-06-01", "2025-06-01"), null, "no benchmark history before the entry");
});

test("Newey-West t equals the ordinary t with no lag, and overlap lowers confidence in a trending series", () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8];
  const m = 4.5;
  const v = xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length;
  assert.ok(Math.abs(neweyWestT(xs, 0)! - m / Math.sqrt(v / xs.length)) < 1e-12);
  assert.ok(neweyWestT(xs, 3)! < neweyWestT(xs, 0)!);
  assert.equal(neweyWestT([1, 2]), null);
});

test("Spearman rank correlation handles ties and needs ten pairs", () => {
  const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(spearman(x, x.map((v) => v * 3)), 1);
  assert.equal(spearman(x, x.map((v) => -v)), -1);
  assert.equal(spearman(x.slice(0, 9), x.slice(0, 9)), null);
  assert.ok(Math.abs(spearman(x, [1, 1, 1, 1, 1, 2, 2, 2, 2, 2])! - 0.870388279778489) < 1e-12);
});

const cohortEntries = (cohort: string, buyExcess: number, othersExcess: number, extra: Partial<SummaryEntry> = {}): SummaryEntry[] => [
  ...[0, 1].map(() => ({ cohort, band: "large", modelVersion: "r16", callLabel: "Buy", price: 10, value: 14, outcome: { status: "scored" as const, excessPct: buyExcess }, ...extra })),
  ...[0, 1, 2].map(() => ({ cohort, band: "large", modelVersion: "r16", callLabel: "Hold", price: 10, value: 10, outcome: { status: "scored" as const, excessPct: othersExcess } })),
  { cohort, band: "large", modelVersion: "r16", callLabel: "No call", price: 10, value: null, outcome: null },
];

test("the verdict waits for twelve matured cohorts", () => {
  const entries = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"].flatMap((m) => cohortEntries(m, 5, 0));
  const { verdicts, cohorts } = summarize(entries, "2028-12-31");
  assert.equal(cohorts[0].recorded["No call"], 1);
  assert.match(verdicts[0].verdict, /Not enough evidence/);
  assert.equal(MIN_COHORTS_FOR_VERDICT, 12);
});

test("pass needs Buys ahead of the S&P 500 and of the average company scanned", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
  const pass = summarize(twelve.flatMap((m) => cohortEntries(m, 4, 1)), "2028-12-31").verdicts[0];
  assert.match(pass.verdict, /^Pass/);
  // Buys beat the index but not the average company: the valuation adds nothing to the universe.
  const fail = summarize(twelve.flatMap((m) => cohortEntries(m, 2, 3)), "2028-12-31").verdicts[0];
  assert.match(fail.verdict, /^Fail/);
  // A cohort is not counted until a year has passed.
  assert.match(summarize(twelve.flatMap((m) => cohortEntries(m, 4, 1)), "2027-06-01").verdicts[0].verdict, /Not enough evidence/);
});

test("a cohort whose only Buy is unresolved still counts against completeness", () => {
  const fourteen = Array.from({ length: 14 }, (_, i) => (i < 12 ? `2026-${String(i + 1).padStart(2, "0")}` : `2027-0${i - 11}`));
  const entries: SummaryEntry[] = fourteen.flatMap((m, i): SummaryEntry[] => i < 2
    ? [{ cohort: m, band: "large", modelVersion: "r16", callLabel: "Buy", price: 10, value: 14, outcome: { status: "unresolved" as const, excessPct: null } }]
    : [{ cohort: m, band: "large", modelVersion: "r16", callLabel: "Buy", price: 10, value: 14, outcome: { status: "scored" as const, excessPct: 4 } },
       { cohort: m, band: "large", modelVersion: "r16", callLabel: "Hold", price: 10, value: 10, outcome: { status: "scored" as const, excessPct: 1 } }]);
  const v = summarize(entries, "2029-12-31").verdicts[0];
  assert.ok(v.unresolvedBuyShare > 0.05);
  assert.match(v.verdict, /^Incomplete/);
});

test("unresolved Buys block the verdict instead of being dropped", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
  const entries = twelve.flatMap((m) => [
    ...cohortEntries(m, 4, 1),
    { cohort: m, band: "large", modelVersion: "r16", callLabel: "Buy", price: 10, value: 14, outcome: { status: "unresolved" as const, excessPct: null } },
  ]);
  assert.match(summarize(entries, "2028-12-31").verdicts[0].verdict, /^Incomplete/);
});
