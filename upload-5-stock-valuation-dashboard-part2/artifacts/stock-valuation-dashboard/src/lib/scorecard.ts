// Scorecard: four plain tests of each industry formula on backtest results.
//
//   1. Beat the market: did stocks the formula called undervalued beat the S&P 500 over the holding period?
//   2. Price moved toward value: how much of the gap between price and value closed (relative to the market)?
//   3. Inputs came true: were the formula's revenue and margin forecasts closer to what was reported than
//      simply assuming no change? (Cash-flow industries only; the equity and property formulas are not measured yet.)
//   4. Beats a simple rule: did the formula's undervalued stocks beat the cheapest third on P/E in the same industry?
//
// Descriptive thresholds only. Sample counts and green marks do not establish
// independent observations, statistical significance, or untouched validation.

import { atHorizon, bucketFor, yearlyExcess, type BacktestRow } from '@/components/backtest-panel';
import { industryOf, INDUSTRY_ORDER, type Industry } from '@/lib/industry-formula';

export type Mark = 'green' | 'amber' | 'red' | 'na';
export type TestResult = { mark: Mark; value: number | null; n: number; dates: number; positiveDates?: number; detail: string };
export type ScoreRow = { industry: Industry | 'all'; valuations: number; beat: TestResult; closure: TestResult; inputs: TestResult; rule: TestResult };

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const med = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (v: number | null, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}`);

export const rowIndustry = (r: BacktestRow): Industry | null => (r.industry as Industry | undefined) ?? industryOf(r.klass ?? r.archetype);
const finished = (r: BacktestRow) => !!r.outcome && r.outcome.complete !== false && yearlyExcess(r.outcome) !== null;

/** Per-date averages and the share of dates that were positive. Pure. */
function byDate(pairs: { date: string; x: number }[]) {
  const dates = [...new Set(pairs.map((p) => p.date))].sort();
  const per = dates.map((d) => mean(pairs.filter((p) => p.date === d).map((p) => p.x))!);
  return { avg: mean(per), dates: per.length, positive: per.filter((x) => x > 0).length };
}
const dateMark = (avg: number | null, dates: number, positive: number, enough: boolean): Mark =>
  !enough || avg == null ? 'na' : avg > 0 && positive / dates >= 0.6 ? 'green' : avg < 0 && positive / dates <= 0.4 ? 'red' : 'amber';

export function testBeat(rows: BacktestRow[]): TestResult {
  // Evaluate the actual quality-adjusted business decision. A large discount
  // alone is not a Buy when the final model call is Hold or Sell.
  const buys = rows.filter((r) => finished(r) && bucketFor(r, 'v2') === 'Buy');
  const b = byDate(buys.map((r) => ({ date: r.asOf, x: yearlyExcess(r.outcome)! })));
  const enough = buys.length >= 8 && b.dates >= 3;
  return { mark: dateMark(b.avg, b.dates, b.positive, enough), value: b.avg, n: buys.length, dates: b.dates, positiveDates: b.positive,
    detail: enough ? `${fmt(b.avg)} pts a year vs the S&P 500; ahead on ${b.positive} of ${b.dates} start dates (${buys.length} overall Buy calls)` : `Not enough data (${buys.length} overall Buy calls on ${b.dates} start dates; needs 8 on 3)` };
}

export function testClosure(rows: BacktestRow[]): TestResult {
  const xs = rows.filter((r) => finished(r) && r.gap != null && Math.abs(r.gap) >= 0.1).map((r) => {
    const rel = (1 + r.outcome!.returnPct / 100) / (1 + r.outcome!.benchmarkReturnPct / 100) - 1;
    return Math.max(-2, Math.min(2, rel / r.gap!));
  });
  const m = med(xs);
  const enough = xs.length >= 10;
  return { mark: !enough || m == null ? 'na' : m >= 0.33 ? 'green' : m >= 0 ? 'amber' : 'red', value: m, n: xs.length, dates: 0,
    detail: enough ? `Median ${Math.round((m ?? 0) * 100)}% of the gap closed, relative to the market (${xs.length} valuations at least 10% from value)` : `Not enough data (${xs.length} valuations; needs 10)` };
}

export function testInputs(rows: BacktestRow[]): TestResult {
  const have = rows.filter((r) => r.realized && r.fcRevB && r.fcRevB > 0 && r.baseRevB && r.baseRevB > 0);
  const rev = have.map((r) => [Math.abs(r.realized!.revenueB / r.fcRevB! - 1), Math.abs(r.realized!.revenueB / r.baseRevB! - 1)]);
  const mg = have.filter((r) => r.realized!.marginPct != null && r.fcMarginPct != null && r.baseMarginPct != null)
    .map((r) => [Math.abs(r.realized!.marginPct! - r.fcMarginPct!), Math.abs(r.realized!.marginPct! - r.baseMarginPct!)]);
  if (have.length < 8) return { mark: 'na', value: null, n: have.length, dates: 0, detail: have.length ? `Not enough data (${have.length} reported results; needs 8)` : 'Not measured for this formula yet' };
  const rM = med(rev.map((x) => x[0]))!, rN = med(rev.map((x) => x[1]))!;
  const mM = med(mg.map((x) => x[0])), mN = med(mg.map((x) => x[1]));
  const wins = (rM < rN ? 1 : 0) + (mM != null && mN != null && mM < mN ? 1 : 0);
  return { mark: wins === 2 ? 'green' : wins === 1 ? 'amber' : 'red', value: wins, n: have.length, dates: 0,
    detail: `Revenue missed by ${Math.round(rM * 100)}% vs ${Math.round(rN * 100)}% for "no change"; margin by ${mM == null ? '—' : mM.toFixed(1)} vs ${mN == null ? '—' : mN.toFixed(1)} pts (${have.length} companies)` };
}

export function testRule(rows: BacktestRow[]): TestResult {
  const f = rows.filter(finished);
  const pairs: { date: string; x: number }[] = [];
  for (const d of [...new Set(f.map((r) => r.asOf))]) {
    const g = f.filter((r) => r.asOf === d);
    const buys = g.filter((r) => bucketFor(r, 'v2') === 'Buy').map((r) => yearlyExcess(r.outcome)!);
    const ey = g.filter((r) => r.earningsYield != null && Number.isFinite(r.earningsYield)).sort((a, b) => b.earningsYield! - a.earningsYield!);
    const cheap = ey.slice(0, Math.max(1, Math.round(ey.length / 3))).map((r) => yearlyExcess(r.outcome)!);
    if (buys.length && ey.length >= 3) pairs.push({ date: d, x: mean(buys)! - mean(cheap)! });
  }
  const b = byDate(pairs);
  const enough = b.dates >= 3;
  return { mark: dateMark(b.avg, b.dates, b.positive, enough), value: b.avg, n: pairs.length, dates: b.dates, positiveDates: b.positive,
    detail: enough ? `${fmt(b.avg)} pts a year vs the cheapest third on P/E; ahead on ${b.positive} of ${b.dates} start dates` : `Not enough data (${b.dates} start dates with both groups; needs 3)` };
}

/** One row per industry with valuations, plus all industries together. Pure. */
export function scorecard(rows: BacktestRow[], horizon = 3): ScoreRow[] {
  const at = atHorizon(rows, horizon);
  const make = (industry: Industry | 'all', rs: BacktestRow[]): ScoreRow => ({ industry, valuations: rs.length, beat: testBeat(rs), closure: testClosure(rs), inputs: testInputs(rs), rule: testRule(rs) });
  const out = INDUSTRY_ORDER.map((i) => make(i, at.filter((r) => rowIndustry(r) === i))).filter((r) => r.valuations > 0);
  return [...out, make('all', at.filter((r) => rowIndustry(r) != null))];
}

/** The scanner's trust mark for an industry: its "beat the market" result. */
export const trustMark = (card: ScoreRow[], i: Industry | null): Mark => (i ? card.find((r) => r.industry === i)?.beat.mark ?? 'na' : 'na');
