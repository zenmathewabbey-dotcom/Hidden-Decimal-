// R20: price signals recorded with each call (12-month price return, latest earnings reaction). Point in time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { latestEarningsRelease, priceSignals, SIGMA_DAYS } from "../src/lib/stock-valuation/signals";

const near = (a: number | null | undefined, b: number, tol = 1e-9) => assert.ok(a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

/** Weekday bars from `from` for `n` trading days, price from a function of the index. */
function weekdays(from: string, n: number, price: (i: number, date: string) => number) {
  const out: { date: string; adjClose: number }[] = [];
  let t = Date.parse(from + "T00:00:00Z");
  while (out.length < n) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) { const date = d.toISOString().slice(0, 10); out.push({ date, adjClose: price(out.length, date) }); }
    t += 86400000;
  }
  return out;
}

test("the latest earnings release is the last 8-K with Item 2.02 filed before the date", () => {
  const recent = {
    form: ["10-Q", "8-K", "8-K", "8-K", "8-K/A", "8-K"],
    filingDate: ["2026-10-30", "2026-10-29", "2026-09-15", "2026-07-24", "2026-10-31", "2026-11-02"],
    items: ["", "2.02,9.01", "5.02", "2.02,9.01", "2.02", "2.02"],
    accessionNumber: ["a", "b", "c", "d", "e", "f"],
  };
  assert.deepEqual(latestEarningsRelease(recent, "2026-11-01"), { filed: "2026-10-29", accession: "b" });
  // A release filed on the valuation date is not used (its reaction is not complete); an earlier one is.
  assert.equal(latestEarningsRelease(recent, "2026-10-29")?.filed, "2026-07-24");
  // Item 12.02 is not Item 2.02.
  assert.equal(latestEarningsRelease({ form: ["8-K"], filingDate: ["2026-01-05"], items: ["12.02"] }, "2026-02-01"), null);
  assert.equal(latestEarningsRelease(null, "2026-02-01"), null);
});

test("12-month price return from the last close before the date", () => {
  // Price rises 0.1% a trading day for ~14 months.
  const b = weekdays("2025-08-01", 300, (i) => 100 * 1.001 ** i);
  const cutoff = "2026-09-18";
  const s = priceSignals(b, null, null, cutoff);
  const last = b.filter((x) => x.date < cutoff).at(-1)!;
  const target = new Date(Date.parse(last.date + "T00:00:00Z") - 365 * 86400000).toISOString().slice(0, 10);
  const base = b.filter((x) => x.date <= target).at(-1)!;
  near(s.return12mPct, (last.adjClose / base.adjClose - 1) * 100);
  assert.equal(s.asOf, last.date);
  // Too short a history, or a stale one, gives nothing.
  assert.equal(priceSignals(b.slice(-100), null, null, cutoff).return12mPct, null);
  assert.equal(priceSignals(b, null, null, "2027-01-15").return12mPct, null);
});

test("earnings reaction: close before the filing to the first close after, against SPY, in standard deviations", () => {
  // Alternating ±1% daily moves (standard deviation about 1%), then the stock drops 8% over the release while SPY
  // rises 1%. Release filed after the close on Wednesday 2026-10-28; reaction measured from the 27th to the 29th.
  const stock = weekdays("2025-08-01", 350, (i) => 100 * (i % 2 ? 1.01 : 1));
  const spy = weekdays("2025-08-01", 350, () => 400);
  const filed = "2026-10-28";
  const preIdx = stock.findIndex((x) => x.date >= filed) - 1;
  const postIdx = stock.findIndex((x) => x.date > filed);
  for (let i = postIdx; i < stock.length; i += 1) stock[i].adjClose = stock[preIdx].adjClose * 0.92;
  for (let i = postIdx; i < spy.length; i += 1) spy[i].adjClose = 404;
  const s = priceSignals(stock, spy, { filed, accession: "x" }, "2026-11-20");
  const e = s.earnings!;
  assert.equal(e.filed, filed);
  near(e.reactionPct, -8);
  near(e.marketPct!, 1);
  near(e.excessPct, (0.92 / 1.01 - 1) * 100);
  // z = excess ÷ (standard deviation of the 90 daily moves before the window × √2 trading days in the window).
  const moves = stock.slice(preIdx - 89, preIdx + 1).map((b, i) => b.adjClose / stock[preIdx - 90 + i].adjClose - 1);
  const m = moves.reduce((a, x) => a + x, 0) / moves.length;
  const sd = Math.sqrt(moves.reduce((a, x) => a + (x - m) ** 2, 0) / (moves.length - 1));
  assert.equal(postIdx - preIdx, 2);
  near(e.z!, (0.92 / 1.01 - 1) / (sd * Math.sqrt(2)), 1e-9);
  assert.equal(e.daysAgo, 23);
  assert.equal(SIGMA_DAYS, 90);
  // Without SPY the raw reaction is used.
  near(priceSignals(stock, null, { filed, accession: "x" }, "2026-11-20").earnings!.excessPct, -8);
  // Nothing is used from on or after the valuation date: a valuation the day after the filing has no complete reaction.
  assert.equal(priceSignals(stock, spy, { filed, accession: "x" }, "2026-10-29").earnings, null);
});

test("a release before the open is caught, and a missing benchmark is treated consistently", () => {
  // The drop happens on the filing day's own close (a release before the open).
  const stock = weekdays("2025-08-01", 350, (i) => 100 * (i % 2 ? 1.01 : 1));
  const filed = "2026-10-28";
  const day = stock.findIndex((x) => x.date === filed);
  for (let i = day; i < stock.length; i += 1) stock[i].adjClose = stock[day - 1].adjClose * 0.9;
  const raw = priceSignals(stock, null, { filed, accession: "x" }, "2026-11-20").earnings!;
  near(raw.reactionPct, -10);
  // An empty benchmark answer, or one missing the window's dates, gives the raw reaction and a raw yardstick: the same
  // result as no benchmark at all.
  assert.deepEqual(priceSignals(stock, [], { filed, accession: "x" }, "2026-11-20").earnings, raw);
  const spyGap = weekdays("2025-08-01", 350, () => 400).filter((b) => b.date !== stock[day - 1].date);
  assert.deepEqual(priceSignals(stock, spyGap, { filed, accession: "x" }, "2026-11-20").earnings, raw);
});
