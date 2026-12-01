// R20: secondary tests of the forward test (reported, never part of the pass rule): random picks from the same scan, a
// two-factor ranking as a simple benchmark, portfolio statistics, and Buys split by price trend, bad news and
// earnings-quality flags.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FALLING_SHARE, RANDOM_DRAWS, pValue, pooledRandomP, portfolioStats, randomSubsetMeans, rng, seedOf, signalsOf, summarize, twoFactorPicks,
  type RecordedSignals, type SummaryEntry,
} from "../src/lib/forward-ledger";

test("random draws are reproducible and uniform over the companies", () => {
  const a = rng(42), b = rng(42);
  for (let i = 0; i < 5; i += 1) assert.equal(a(), b());
  assert.notEqual(seedOf("large|r19|2026-11"), seedOf("large|r19|2026-12"));
  // Every company is drawn about equally often: the mean of many one-company draws is the average.
  const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const ones = randomSubsetMeans(xs, 1, 20000, 7);
  assert.ok(Math.abs(ones.reduce((s, x) => s + x, 0) / ones.length - 4.5) < 0.1);
  // Drawing every company always gives the average; k outside 1..n gives nothing.
  assert.ok(randomSubsetMeans(xs, 10, 50, 1).every((m) => Math.abs(m - 4.5) < 1e-12));
  assert.deepEqual(randomSubsetMeans(xs, 0, 10, 1), []);
  assert.deepEqual(randomSubsetMeans(xs, 11, 10, 1), []);
  // Without replacement: two picks from {0, 10} always average 5.
  assert.ok(randomSubsetMeans([0, 10], 2, 100, 3).every((m) => m === 5));
});

test("the p-value counts random lists at least as good as the Buys, never zero", () => {
  assert.equal(pValue(5, [1, 2, 3]), 1 / 4);
  assert.equal(pValue(2, [1, 2, 3]), 3 / 4);
  assert.equal(pValue(1, []), null);
  // The best possible Buys: picking the k best of the scan.
  const xs = Array.from({ length: 100 }, (_, i) => i);
  const draws = randomSubsetMeans(xs, 10, RANDOM_DRAWS, 11);
  assert.ok(pValue(94.5, draws)! < 0.001, "top ten of a hundred");
  assert.ok(Math.abs(pValue(49.5, draws)! - 0.5) < 0.05, "an average list is unremarkable");
});

test("two-factor ranking: cheap on operating profit and high return on capital", () => {
  const rows = [
    { symbol: "CHEAPGOOD", ebitYield: 12, roic: 30 },
    { symbol: "CHEAPPOOR", ebitYield: 14, roic: 4 },
    { symbol: "DEARGOOD", ebitYield: 3, roic: 40 },
    { symbol: "MIDMID", ebitYield: 8, roic: 15 },
    { symbol: "NODATA", ebitYield: null, roic: 20 },
  ];
  assert.deepEqual(twoFactorPicks(rows, 2).map((r) => r.symbol), ["CHEAPGOOD", "CHEAPPOOR"]);
  // CHEAPGOOD ranks 2 + 2 = 4; CHEAPPOOR 1 + 4 = 5; DEARGOOD 4 + 1 = 5; MIDMID 3 + 3 = 6. Ties go by ticker.
  assert.deepEqual(twoFactorPicks(rows, 3).map((r) => r.symbol), ["CHEAPGOOD", "CHEAPPOOR", "DEARGOOD"]);
  assert.equal(twoFactorPicks(rows, 10).length, 4, "companies missing a figure are left out");
});

const series = (xs: number[], start = 1) => xs.map((x, i) => ({ cohort: `2026-${String(start + i).padStart(2, "0")}`, x }));
test("portfolio statistics: information ratio, longest losing run, worst year", () => {
  const s = portfolioStats(series([4, -1, -2, 3, -1, 5]));
  assert.ok(Math.abs(s.informationRatio! - (8 / 6) / Math.sqrt(((4 - 4 / 3) ** 2 + (-1 - 4 / 3) ** 2 + (-2 - 4 / 3) ** 2 + (3 - 4 / 3) ** 2 + (-1 - 4 / 3) ** 2 + (5 - 4 / 3) ** 2) / 5)) < 1e-12);
  assert.equal(s.longestLosingRun, 2);
  assert.equal(s.worst, -2);
  assert.equal(portfolioStats([]).informationRatio, null);
  assert.equal(portfolioStats(series([1])).informationRatio, null);
  // A month missing from the record ends a losing run: January and May are not consecutive.
  assert.equal(portfolioStats([{ cohort: "2026-01", x: -1 }, { cohort: "2026-05", x: -2 }]).longestLosingRun, 1);
  assert.equal(portfolioStats([{ cohort: "2026-12", x: -1 }, { cohort: "2027-01", x: -2 }]).longestLosingRun, 2, "across a year end");
});

test("pooled random picks keep the persistence of the Buys: right size under no skill", () => {
  // 60 companies, each with its own lasting excess return (persistent across the 12 overlapping months) plus noise.
  // The model holds the same 10 companies as Buys every month, chosen without skill. A test that treated months as
  // independent rejects far too often; relabelling companies once per draw keeps the false-positive rate near 5%.
  const r = rng(2024);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  let rejectPooled = 0, rejectNaive = 0;
  const runs = 200;
  for (let k = 0; k < runs; k += 1) {
    const tickers = Array.from({ length: 60 }, (_, i) => `T${i}`);
    const lasting = new Map(tickers.map((t) => [t, 10 * normal()]));
    const buys = tickers.slice(0, 10);
    const cohorts = Array.from({ length: 12 }, () => ({ buys, outcomes: new Map(tickers.map((t) => [t, lasting.get(t)! + 3 * normal()])) }));
    if (pooledRandomP(cohorts, 400, k + 1)! < 0.05) rejectPooled += 1;
    // The naive version: independent random lists per month.
    const obs = cohorts.reduce((a, c) => a + buys.reduce((b, t) => b + c.outcomes.get(t)!, 0) / buys.length, 0) / cohorts.length;
    const per = cohorts.map((c, i) => randomSubsetMeans([...c.outcomes.values()], 10, 400, k * 100 + i));
    if (pValue(obs, per[0].map((_, d) => per.reduce((a, x) => a + x[d], 0) / per.length))! < 0.05) rejectNaive += 1;
  }
  assert.ok(rejectPooled / runs > 0.01 && rejectPooled / runs < 0.11, `pooled false-positive rate ${rejectPooled / runs}`);
  assert.ok(rejectNaive / runs > 0.2, `naive false-positive rate ${rejectNaive / runs} (shows why the pooled test relabels)`);
  // And it still finds real skill: Buys are the ten companies with the highest lasting returns.
  const tickers = Array.from({ length: 60 }, (_, i) => `T${i}`);
  const lasting = new Map(tickers.map((t, i) => [t, i]));
  const best = tickers.slice(-10);
  const cohorts = Array.from({ length: 12 }, () => ({ buys: best, outcomes: new Map(tickers.map((t) => [t, lasting.get(t)! + 3 * normal()])) }));
  assert.ok(pooledRandomP(cohorts, 2000, 9)! < 0.01);
  assert.equal(pooledRandomP([], 100, 1), null);
});

test("pooled random picks stay near 5% when the scanned companies change from month to month", () => {
  // Three of 60 non-Buy companies leave the scan each month and three new ones join; a fresh seed for every run.
  const r = rng(99);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  let reject = 0;
  const runs = 200;
  for (let k = 0; k < runs; k += 1) {
    const all = Array.from({ length: 96 }, (_, i) => `T${i}`);
    const lasting = new Map(all.map((t) => [t, 10 * normal()]));
    let scanned = all.slice(0, 60), fresh = 60;
    const buys = scanned.slice(0, 20);
    const cohorts = Array.from({ length: 12 }, (_, m) => {
      if (m) {
        const out = new Set(scanned.slice(20).sort(() => r() - 0.5).slice(0, 3));
        scanned = [...scanned.filter((t) => !out.has(t)), ...all.slice(fresh, fresh + 3)];
        fresh += 3;
      }
      return { buys, outcomes: new Map(scanned.map((t) => [t, lasting.get(t)! + 3 * normal()])) };
    });
    if (pooledRandomP(cohorts, 300, 1 + k * 7919)! < 0.05) reject += 1;
  }
  assert.ok(reject / runs > 0.01 && reject / runs < 0.1, `false-positive rate ${reject / runs}`);
});

test("recorded signals are read from rows valued by R20 code; other rows have none", () => {
  assert.deepEqual(signalsOf({ ebitYield: 7, roic: 20, return12mPct: -30, earningsZ: -2, earningsDaysAgo: 20, accountingFlags: 1, price: 10, secondaryData: true }),
    { ebitYield: 7, roic: 20, return12mPct: -30, earningsZ: -2, earningsDaysAgo: 20, accountingFlags: 1 });
  // An R20 row without data is "no data", not "not recorded".
  assert.deepEqual(signalsOf({ ebitYield: null, roic: null, secondaryData: true }), { ebitYield: null, roic: null, return12mPct: null, earningsZ: null, earningsDaysAgo: null, accountingFlags: null });
  // Rows valued before R20 (including the empty fields a pre-R20 scan row gets when recorded later) have none.
  assert.equal(signalsOf({ ebitYield: null, roic: null, price: 10 }), null);
  assert.equal(signalsOf({ ebitYield: 7, roic: 20 }), null);
  assert.equal(signalsOf(null), null);
  assert.equal(signalsOf({ roic: "20", secondaryData: true })?.roic ?? null, null);
});

test("a month where only some rows carry the data gets no ranking and no splits", () => {
  const sig = (i: number) => (i < 15 ? { ebitYield: 10, roic: 20, return12mPct: 5, accountingFlags: 0 } : null);
  const c = summarize(cohort("2026-01", 6, 0, sig), "2028-12-31").cohorts[0];
  assert.equal(c.benchmarkExcess, null);
  assert.equal(c.splits, null);
  assert.ok(c.randomP != null, "the random-picks test needs only calls and outcomes");
});

/** A cohort of 30 companies: 9 Buys, 21 Holds. Buys earn `buy`, the others spread around `other`. */
function cohort(month: string, buy: number, other: number, sig: (i: number, isBuy: boolean) => RecordedSignals | null = () => null): SummaryEntry[] {
  return Array.from({ length: 30 }, (_, i) => {
    const isBuy = i < 9;
    return {
      cohort: month, band: "large", modelVersion: "r19", callLabel: isBuy ? "Buy" : "Hold", price: 10, value: isBuy ? 14 : 10, symbol: `S${i}`,
      outcome: { status: "scored" as const, excessPct: isBuy ? buy + (i % 3) - 1 : other + (i % 5) - 2 }, signals: sig(i, isBuy),
    };
  });
}
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

test("random picks: Buys well ahead of their scan are significant; Buys like the scan are not", () => {
  const strong = summarize(months.flatMap((m) => cohort(m, 6, 0)), "2028-12-31");
  assert.ok(strong.cohorts.every((c) => c.randomP != null && c.randomP < 0.01));
  assert.ok(strong.verdicts[0].secondary!.randomP! < 0.001);
  assert.equal(strong.verdicts[0].secondary!.cohorts, 12);
  const same = summarize(months.flatMap((m) => cohort(m, 0, 0)), "2028-12-31").verdicts[0].secondary!;
  assert.ok(same.randomP! > 0.2, `${same.randomP}`);
  // Reproducible: the same record always gives the same p-values.
  assert.deepEqual(summarize(months.flatMap((m) => cohort(m, 1, 0)), "2028-12-31").cohorts.map((c) => c.randomP),
    summarize(months.flatMap((m) => cohort(m, 1, 0)), "2028-12-31").cohorts.map((c) => c.randomP));
  // Not before the cohort matures, and never for the review track.
  assert.equal(summarize(cohort("2026-01", 6, 0), "2026-06-01").cohorts[0].randomP, null);
  assert.equal(summarize(cohort("2026-01", 6, 0).map((e) => ({ ...e, band: "review" })), "2028-12-31").verdicts[0].secondary, null);
  // The pass rule is unchanged by the secondary tests.
  assert.match(strong.verdicts[0].verdict, /^Pass/);
});

test("the two-factor benchmark is compared with the Buys that have both figures, on the same companies", () => {
  // Nine Buys, but only four of them (and ten companies in all) have both figures: four picks against those four Buys.
  const sig = (i: number) => (i < 4 || (i >= 9 && i < 15) ? { ebitYield: 10 + i, roic: 20 } : { ebitYield: null, roic: null });
  const c = summarize(months.flatMap((m) => cohort(m, 6, 0, sig)), "2028-12-31").cohorts[0];
  assert.equal(c.benchmarkPicks, 4);
  // Buys 0–3 earn 5, 6, 7, 5 (6 + (i % 3) − 1): 5.75 on average.
  assert.equal(c.comparableBuyExcess, 5.75);
  assert.ok(c.buyMinusBenchmark != null && Math.abs(c.buyMinusBenchmark - (5.75 - c.benchmarkExcess!)) < 1e-12);
});

test("the secondary tests skip cohorts with calls still pending, and leave unresolved Buys out like the main test", () => {
  const pending = cohort("2026-01", 6, 0).map((e, i) => (i === 20 ? { ...e, outcome: null } : e));
  const c = summarize(pending, "2028-12-31").cohorts[0];
  assert.equal(c.pending, 1);
  assert.equal(c.randomP, null);
  assert.equal(c.splits, null);
  const unresolved = cohort("2026-01", 6, 0).map((e, i) => (i === 0 ? { ...e, outcome: { status: "unresolved" as const, excessPct: null } } : e));
  const u = summarize(unresolved, "2028-12-31").cohorts[0];
  assert.equal(u.buys, 8);
  assert.ok(u.randomP != null);
  // A hand-entered (manual) outcome counts like a scored one.
  const manual = cohort("2026-01", 6, 0).map((e, i) => (i === 0 ? { ...e, outcome: { status: "manual" as const, excessPct: -100 } } : e));
  assert.equal(summarize(manual, "2028-12-31").cohorts[0].buys, 9);
});

test("the two-factor benchmark picks as many companies as the model's Buys", () => {
  // The benchmark's favourites (cheap and high-return) are Holds 9–17, which earn 3 each; the Buys earn 6.
  const sig = (i: number) => ({ ebitYield: i >= 9 && i < 18 ? 20 : 5, roic: i >= 9 && i < 18 ? 40 : 10 });
  const r = summarize(months.flatMap((m) => cohort(m, 6, 0, sig).map((e, i) => (i >= 9 && i < 18 ? { ...e, outcome: { status: "scored" as const, excessPct: 3 } } : e))), "2028-12-31");
  const c = r.cohorts[0];
  assert.equal(c.benchmarkPicks, 9);
  assert.equal(c.benchmarkExcess, 3);
  assert.equal(c.comparableBuyExcess, 6);
  assert.equal(c.buyMinusBenchmark, 3);
  assert.equal(r.verdicts[0].secondary!.meanBuyMinusBenchmark, 3);
  assert.equal(r.verdicts[0].secondary!.benchmarkCohorts, 12);
  // Rows recorded before R20 have no signals: no benchmark, no splits.
  const old = summarize(months.flatMap((m) => cohort(m, 6, 0)), "2028-12-31").cohorts[0];
  assert.equal(old.benchmarkExcess, null);
  assert.equal(old.splits, null);
});

test("Buys are split by falling price, bad news and accounting flags", () => {
  // Buys 0–2 fell hard over the year (bottom third of the scan), 3–5 had a bad earnings reaction 30 days before, 6–8
  // carry an accounting flag. Each group's average excess is reported beside the rest.
  const sig = (i: number, isBuy: boolean): RecordedSignals => ({
    return12mPct: isBuy && i < 3 ? -40 : isBuy ? 50 + i : i, earningsZ: isBuy && i >= 3 && i < 6 ? -2.5 : 0.2, earningsDaysAgo: 30, accountingFlags: isBuy && i >= 6 ? 2 : 0,
  });
  const r = summarize(months.flatMap((m) => cohort(m, 6, 0, sig)), "2028-12-31");
  const s = r.cohorts[0].splits!;
  assert.equal(s.falling.flaggedN, 3);
  assert.equal(s.badNews.flaggedN, 3);
  assert.equal(s.accounting.flaggedN, 3);
  assert.equal(s.falling.flaggedN + s.falling.otherN, 9);
  // Buy i earns 6 + (i % 3) − 1: each group of three averages 6.
  assert.equal(s.falling.flagged, 6);
  const pooled = r.verdicts[0].secondary!.splits!;
  assert.equal(pooled.badNews.flaggedN, 36);
  assert.equal(pooled.accounting.otherN, 72);
  assert.ok(FALLING_SHARE > 0.33 && FALLING_SHARE < 0.34);
  // An old release (more than 90 days before) is not bad news for this test.
  const stale = summarize(months.flatMap((m) => cohort(m, 6, 0, (i, b) => ({ ...sig(i, b), earningsDaysAgo: 200 }))), "2028-12-31").cohorts[0].splits!;
  assert.equal(stale.badNews.flaggedN, 0);
});
