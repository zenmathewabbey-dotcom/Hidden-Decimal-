import type { ValuationAssumptions, ValuationIssue } from '@/lib/valuation-diagnostics';
import { useState, type ReactNode } from 'react';
import { expectedExcessAt } from '@/lib/expected-return';
import { EXTREME_GAP } from '@/components/at-a-glance';
import type { Archetype } from '@/lib/archetypes';

export type BacktestOutcome = {
  start: string; end: string; years: number; priceThen: number; priceNow: number; returnPct: number; benchmarkReturnPct: number; excessPct: number;
  annualizedPct: number | null; benchmarkAnnualizedPct: number | null; horizonYears?: number | null; complete?: boolean; entryDate?: string;
  sector?: { symbol: string; returnPct: number; annualizedPct: number | null } | null;
  risk?: { beta: number | null; volPct: number | null; marketVolPct: number | null; months: number } | null; // over the holding period
};
export type PredictionSnapshot = {
  id: string;
  modelVersion: string;
  recordedAt: string;
  signalDate: string;
  signalPriceDate: string | null;
  signalPrice: number | null;
  entryDate: string | null;
  entryPrice: number | null;
  informationCutoffExclusive: string;
  dataRetrievedAt: string | null;
  financialInputs: { revenueB: number | null; sharesB: number | null; cashB: number | null; debtB: number | null };
  sources: { field: string; periodEnd: string; filed: string; form: string; provider?: string }[];
  valuationCall: string;
  qualityAdjustedCall: string;
  valuePerShare: number | null;
  assumptions?: ValuationAssumptions;
};
export type BacktestRow = {
  valuationIssues?: ValuationIssue[];
  valuationAssumptions?: ValuationAssumptions;
  symbol: string; asOf: string; name: string; businessType: string; archetype: string;
  call: string; lean: string | null; // version 1: valuation only (the control)
  call2: string; lean2: string | null; changed: string | null; // version 2: with quality and deterioration checks
  quality: string | null; qualityPass: boolean | null; deteriorating: boolean | null;
  gap: number | null; // base value ÷ price − 1: how cheap the valuation says the stock is
  mismatch: number | null; mismatchReliable: boolean | null; // ln(peer-implied ÷ actual revenue multiple)
  expExcess: number | null; // expected yearly return minus the market's, if the price moves to value
  baseRevB: number | null; baseMarginPct: number | null; // fundamentals at the start date
  fcRevB: number | null; fcMarginPct: number | null; // the valuation's forecast for the end of the holding period
  realized?: { fy: number; end: string; revenueB: number; marginPct: number | null } | null; // what was later reported
  // Every valuation is scored over 1, 3 and 5 years (the 3-year result is also kept in outcome / realized above).
  outcomes?: Record<string, BacktestOutcome | null>;
  realizedBy?: Record<string, { fy: number; end: string; revenueB: number; marginPct: number | null } | null>;
  fcBy?: Record<string, { revB: number; marginPct: number } | null>;
  costEquityPct?: number | null; marketPct?: number | null; riskFreePct?: number | null;
  /** R17: where years 1–3 came from (Your forecast, Consensus or History). */
  forecastSource?: string | null;
  /** R17: whose peers the comparison used (Your peers, Industry or None). */
  peerSource?: string | null;
  /** R18: equity risk premium used, and the one today's price implies for this forecast (reverse valuation). */
  erpPct?: number | null; impliedErpPct?: number | null;
  /** R18: 12-month price target, expected total return, and whether the company can be rated (and rated Buy). */
  priceTarget?: number | null; expectedReturnPct?: number | null; rated?: boolean; eligibleBuy?: boolean;
  /** Version 5.16: Monte Carlo range of value per share, and the share of runs worth at least the price. */
  mcP10?: number | null; mcP50?: number | null; mcP90?: number | null; mcProbAbovePrice?: number | null;
  // Simple alternatives the valuation must beat: cheap on earnings, cheap on operating profit, high quality.
  earningsYield?: number | null; ebitYield?: number | null; roic?: number | null;
  /** R20: 12-month total return, latest earnings release and its market-adjusted reaction (standard deviations, days
   *  before the valuation), and earnings-quality flags (count and keys). Recorded only; never part of a call. */
  return12mPct?: number | null; earningsFiled?: string | null; earningsZ?: number | null; earningsDaysAgo?: number | null;
  accountingFlags?: number | null; accountingFlagKeys?: string | null;
  checks?: Record<string, 'pass' | 'fail' | 'na'> | null;
  marginMethod?: string | null;
  industry?: string | null; // which industry formula valued it
  klass?: string | null; // primary business type, used by the model lab
  startMarginPct?: number | null; // the model's starting operating margin (after lease and one-off adjustments)
  paramsId?: string | null; // learned-adjustment set in force when valued ('default' = none) // which rule set the target margin (peers, one-off, cyclical, trend, median) // each quality check, so its value can be tested on its own
  confidence: string | null;
  priceThen: number | null; base: number | null; cashFlowValue: number | null; buyBelow: number | null; sellAbove: number | null;
  odds: number | null; dataGrade: string; outcome: BacktestOutcome | null; error: string | null;
  predictionSnapshot?: PredictionSnapshot | null;
};
export type BacktestJob = { symbol: string; date: string; snapshotId?: string };

export const DEFAULT_TICKERS = 'AAPL, MSFT, KO, CAT, XOM, PFE, WMT, NEE, MCD, DAL, JNJ, HD, UNP, LMT, PG, INTC, IBM, F, DIS, T, JPM, BAC, WFC, C, O, PLD, SPG, CVX, COP, MMM, GE, BA, VZ, CSCO, ORCL, MRK, ABBV, TGT, LOW, NKE';
export const MAX_JOBS = 600;
export const HORIZONS = [1, 3, 5];
export const PRIMARY_HORIZON = 3;

/** The rows as seen over one horizon: that horizon's return, forecast check and expected return. Pure. */
export function atHorizon(rows: BacktestRow[], h: number): BacktestRow[] {
  return rows.map((r) => (r.outcomes ? {
    ...r,
    outcome: r.outcomes[String(h)] ?? null,
    realized: r.realizedBy?.[String(h)] ?? null,
    fcRevB: r.fcBy?.[String(h)]?.revB ?? null,
    fcMarginPct: r.fcBy?.[String(h)]?.marginPct ?? null,
    expExcess: expectedExcessAt(r.gap, r.costEquityPct ?? null, r.marketPct ?? null, h) ?? r.expExcess,
  } : r));
}

/** t-statistic of a series' mean with Newey–West standard errors: start dates whose holding periods overlap share
 *  market years, so neighbouring observations are not independent; `lag` is how many neighbours overlap. Pure. */
export function neweyWestT(xs: number[], lag: number) {
  const n = xs.length;
  if (n < 3 || xs.some((x) => !Number.isFinite(x))) return null;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const d = xs.map((x) => x - m);
  const gamma = (l: number) => d.slice(l).reduce((a, x, i) => a + x * d[i], 0) / n;
  let v = gamma(0);
  for (let l = 1; l <= Math.min(lag, n - 1); l++) v += 2 * (1 - l / (lag + 1)) * gamma(l);
  // A zero-variance series contains no information about uncertainty. Do not add
  // an artificial variance floor that can turn an identical series into a huge t-statistic.
  if (!Number.isFinite(v) || v <= 0) return null;
  const se = Math.sqrt(v / n) * Math.sqrt(n / (n - 1));
  return se > 0 && Number.isFinite(se) ? m / se : null;
}

/** Overlap between consecutive start dates for a horizon: 0 when holding periods do not overlap. Pure. */
export function overlapLag(dates: string[], h: number) {
  if (dates.length < 2) return 0;
  const gaps = dates.slice(1).map((d, i) => (Date.parse(d) - Date.parse(dates[i])) / (365.25 * 86400000)).sort((a, b) => a - b);
  const step = gaps[Math.floor(gaps.length / 2)];
  return Math.max(0, Math.ceil(h / Math.max(step, 0.25) - 1e-9) - 1);
}
const yearsAgo = (n: number) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };
export const fiveYearsAgo = () => yearsAgo(5);

/** Sector fund used as a like-for-like benchmark for each business type (S&P 500 where none fits). */
export const SECTOR_ETF: Partial<Record<Archetype, string>> = {
  software: 'XLK', hardware: 'XLK', media: 'XLC', bank: 'XLF', insurance: 'XLF', reit: 'XLRE', utility: 'XLU', telecom: 'XLC', consumer: 'XLY', industrial: 'XLI', commodity: 'XLE', biotech: 'XLV',
};

/** Start dates: the first date, then every `step` years, `count` dates in all. Pure. */
export function startDates(first: string, count: number, step: number): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) return [];
  const [year, month, day] = first.split('-').map(Number);
  const parsed = new Date(`${first}T00:00:00Z`);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) return [];
  const out: string[] = [];
  for (let i = 0; i < count; i++) { const d = new Date(`${first}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + i * step); out.push(d.toISOString().slice(0, 10)); }
  return out;
}

/** Fixed split of tickers into a development half (for diagnosing and changing the model) and a validation half
 *  (for judging a change, looked at only once). Depends only on the ticker, so it never moves between runs. Pure. */
export function sampleOf(symbol: string): 'Development' | 'Validation' {
  let h = 2166136261;
  for (const ch of symbol) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h % 2 === 0 ? 'Development' : 'Validation';
}

const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `$${fmt(v, 2)}`);
const signed = (v: number | null | undefined, unit = '%') => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${fmt(v)}${unit}`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const med = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sd = (xs: number[]) => { const m = mean(xs); return m === null || xs.length < 2 ? null : Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };

export type Bucket = 'Buy' | 'Lean buy' | 'Hold' | 'Lean sell' | 'Sell' | 'No call';
export const BUCKETS: Bucket[] = ['Buy', 'Lean buy', 'Hold', 'Lean sell', 'Sell'];
export type Version = 'v1' | 'v2';

/** Five-step signal from a call and its detail. Pure. */
export function bucketOf(call: string, lean: string | null): Bucket {
  const l = (lean ?? '').toLowerCase();
  if (call === 'Buy') return 'Buy';
  if (call === 'Sell') return 'Sell';
  // 'expensive' is the version 5 hold for a price above the bull case (below 1.5× it): the bearish side of Hold.
  if (call === 'Hold') return l.startsWith('lean buy') ? 'Lean buy' : l.startsWith('lean sell') || l.startsWith('don') || l.startsWith('expensive') ? 'Lean sell' : 'Hold';
  return 'No call';
}
const callOf = (r: BacktestRow, v: Version) => (v === 'v1' ? { call: r.call, lean: r.lean } : { call: r.call2, lean: r.lean2 });
export const bucketFor = (r: BacktestRow, v: Version) => { const c = callOf(r, v); return bucketOf(c.call, c.lean); };
const dir = (b: Bucket) => (b === 'Buy' || b === 'Lean buy' ? 'positive' : b === 'Sell' || b === 'Lean sell' ? 'negative' : b === 'Hold' ? 'neutral' : 'none');
/** Kept for other callers: which way a call pointed. Pure. */
export function callDirection(call: string, lean: string | null) { return dir(bucketOf(call, lean)); }

/** Benchmark for excess returns: the S&P 500, the S&P 500 adjusted for each stock's market sensitivity, or the sector fund. */
export type Bench = 'spy' | 'sector' | 'risk';
/** Yearly return above (or below) the benchmark, in points. Risk-adjusted: the stock's return minus what its market
 *  sensitivity (beta over the holding period) would have earned: risk-free rate + beta × (S&P 500 − risk-free rate). */
export const yearlyExcess = (o: BacktestOutcome | null, bench: Bench = 'spy', riskFreePct?: number | null) => {
  if (!o || o.annualizedPct == null) return null;
  if (bench === 'risk') {
    const beta = o.risk?.beta, m = o.benchmarkAnnualizedPct;
    if (beta == null || !Number.isFinite(beta) || m == null || riskFreePct == null) return null;
    return o.annualizedPct - (riskFreePct + beta * (m - riskFreePct));
  }
  const b = bench === 'sector' && o.sector?.annualizedPct != null ? o.sector.annualizedPct : o.benchmarkAnnualizedPct;
  return b == null ? null : o.annualizedPct - b;
};
const exOf = (r: BacktestRow, bench: Bench) => yearlyExcess(r.outcome, bench, r.riskFreePct);
const usable = (r: BacktestRow, bench: Bench = 'spy') => !!r.outcome && r.outcome.complete !== false && exOf(r, bench) !== null;

/** Chronological split with an embargo: development outcomes must finish strictly before holdout starts. */
export function purgedChronologicalSplit(rows: BacktestRow[], horizonYears: number, holdoutAfter?: string) {
  const dates = [...new Set(rows.map((r) => r.asOf).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
  const holdoutStart = holdoutAfter
    ? dates.find((d) => d >= holdoutAfter) ?? null
    : dates.length >= 2 ? dates[Math.floor(dates.length / 2)] : null;
  if (!holdoutStart) return { holdoutStart: null, developmentRows: [], validationRows: [], purgedRows: [], developmentDates: [] as string[], validationDates: [] as string[] };
  const years = Math.max(1, Math.round(horizonYears));
  const developmentDates: string[] = [];
  const validationDates = dates.filter((d) => d >= holdoutStart);
  const developmentRows: BacktestRow[] = [];
  const validationRows = rows.filter((r) => r.asOf >= holdoutStart);
  const purgedRows: BacktestRow[] = [];
  for (const row of rows.filter((r) => r.asOf < holdoutStart)) {
    const end = new Date(`${row.asOf}T00:00:00Z`);
    end.setUTCFullYear(end.getUTCFullYear() + years);
    if (end.toISOString().slice(0, 10) < holdoutStart) {
      developmentRows.push(row);
      developmentDates.push(row.asOf);
    } else {
      purgedRows.push(row);
    }
  }
  return {
    holdoutStart,
    developmentRows,
    validationRows,
    purgedRows,
    developmentDates: [...new Set(developmentDates)].sort(),
    validationDates,
  };
}

/** Buy-side excess returns in the chronological holdout, averaged by date within each valuation archetype. */
export function holdoutBuysByArchetype(rows: BacktestRow[], bench: Bench) {
  const groupOf = (r: BacktestRow) => r.archetype || r.businessType || 'Other';
  const groups = [...new Set(rows.map(groupOf))].sort();
  return groups.map((archetype) => {
    const buys = rows.filter((r) =>
      groupOf(r) === archetype
      && ['Buy', 'Lean buy'].includes(bucketFor(r, 'v2'))
      && usable(r, bench),
    );
    const byDate = [...new Set(buys.map((r) => r.asOf))].sort().map((date) => {
      const values = buys.filter((r) => r.asOf === date).map((r) => exOf(r, bench)!);
      return mean(values);
    }).filter((value): value is number => value !== null);
    return {
      archetype,
      buys: buys.length,
      dates: byDate.length,
      avgExcess: mean(byDate),
      positiveDates: byDate.filter((value) => value > 0).length,
    };
  }).filter((group) => group.buys > 0).sort((a, b) => b.buys - a.buys);
}

type Stats = { count: number; avgExcess: number | null; medExcess: number | null; beat: number; avgReturn: number | null };

// Seeded random numbers, so the bootstrap gives the same answer every time for the same results.
const rng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Scores one version's calls. Observations sharing a start date overlap in time and move with the same market,
 *  so the luck test treats each start date as one observation (the buy-minus-sell gap of that date) and the
 *  confidence interval resamples whole start dates, never single stock-dates. Pure. */
export function summarize(rows: BacktestRow[], v: Version = 'v1', bench: Bench = 'spy', h = PRIMARY_HORIZON) {
  const scored = rows.filter((r) => usable(r, bench));
  const ex = (r: BacktestRow) => exOf(r, bench)!;
  const stats = (rs: BacktestRow[]): Stats => { const e = rs.map(ex); return { count: rs.length, avgExcess: mean(e), medExcess: med(e), beat: e.filter((x) => x > 0).length, avgReturn: mean(rs.map((r) => r.outcome!.annualizedPct!)) }; };
  const byBucket = Object.fromEntries(BUCKETS.map((b) => [b, stats(scored.filter((r) => bucketFor(r, v) === b))])) as Record<Bucket, Stats>;
  const pos = scored.filter((r) => dir(bucketFor(r, v)) === 'positive');
  const neg = scored.filter((r) => dir(bucketFor(r, v)) === 'negative');
  const strongBuy = scored.filter((r) => bucketFor(r, v) === 'Buy');
  const dates = [...new Set(scored.map((r) => r.asOf))].sort();
  const byDate = dates.map((d) => {
    const g = scored.filter((r) => r.asOf === d);
    const p = g.filter((r) => dir(bucketFor(r, v)) === 'positive').map(ex);
    const n = g.filter((r) => dir(bucketFor(r, v)) === 'negative').map(ex);
    return { date: d, count: g.length, pos: mean(p), posN: p.length, neg: mean(n), negN: n.length, spread: p.length && n.length ? mean(p)! - mean(n)! : null };
  });
  // Luck test on start-date portfolios: t = mean gap ÷ (sd of gaps ÷ √dates).
  const spreadDates = byDate.filter((d) => d.spread !== null);
  const gaps = spreadDates.map((d) => d.spread!);
  const spread = mean(gaps);
  const tDates = neweyWestT(gaps, overlapLag(spreadDates.map((d) => d.date), h));
  // Circular moving-block bootstrap of the same equal-date spread used by the
  // headline and t-statistic. Resampling individual stocks would change the estimand.
  let ci: [number, number] | null = null;
  if (gaps.length >= 2) {
    const r = rng(12345);
    const sims: number[] = [];
    const block = Math.max(1, Math.min(gaps.length, overlapLag(spreadDates.map((d) => d.date), h) + 1));
    for (let i = 0; i < 2000; i++) {
      const sample: number[] = [];
      while (sample.length < gaps.length) {
        const start = Math.floor(r() * gaps.length);
        for (let k = 0; k < block && sample.length < gaps.length; k++) sample.push(gaps[(start + k) % gaps.length]);
      }
      sims.push(mean(sample)!);
    }
    sims.sort((a, b) => a - b);
    if (sims.length > 100) ci = [sims[Math.floor(sims.length * 0.05)], sims[Math.floor(sims.length * 0.95)]];
  }
  const ranked = BUCKETS.filter((b) => byBucket[b].count >= 3).map((b) => byBucket[b].avgExcess!);
  const ordered = ranked.length >= 3 ? ranked.every((x, i) => i === 0 || x <= ranked[i - 1]) : null;
  const directional = pos.length + neg.length;
  const hit = directional ? (pos.filter((r) => ex(r) > 0).length + neg.filter((r) => ex(r) < 0).length) / directional : null;
  const types = [...new Set(scored.map((r) => r.businessType || 'Other'))].sort();
  const byType = types.map((ty) => {
    const g = [...pos, ...neg].filter((r) => (r.businessType || 'Other') === ty);
    const right = g.filter((r) => (dir(bucketFor(r, v)) === 'positive' ? ex(r) > 0 : ex(r) < 0)).length;
    return { type: ty, count: g.length, hit: g.length ? right / g.length : null };
  }).filter((x) => x.count > 0).sort((a, b) => b.count - a.count);
  const byConfidence = ['High', 'Medium', 'Medium-low', 'Low'].map((c) => {
    const g = [...pos, ...neg].filter((r) => r.confidence === c);
    const right = g.filter((r) => (dir(bucketFor(r, v)) === 'positive' ? ex(r) > 0 : ex(r) < 0)).length;
    return { level: c, count: g.length, hit: g.length ? right / g.length : null };
  }).filter((x) => x.count > 0);
  // Drawdown proxy for the buy list: the worst start-date average of the buy-side calls.
  const worstBuyDate = byDate.filter((d) => d.posN).reduce<number | null>((w, d) => (w === null || d.pos! < w ? d.pos! : w), null);
  return {
    byBucket, spread, tDates, pLuck: pValueT(tDates, gaps.length - 1), ci, ordered, hit, directional, byDate, byType, byConfidence, worstBuyDate, dates: dates.length,
    strongBuyHit: strongBuy.length ? strongBuy.filter((r) => ex(r) > 0).length / strongBuy.length : null, strongBuyN: strongBuy.length,
    scored: scored.length, noCall: scored.filter((r) => bucketFor(r, v) === 'No call').length,
    incomplete: rows.filter((r) => r.outcome && r.outcome.complete === false).length, failed: rows.filter((r) => !r.outcome).length,
    sectorCoverage: scored.length ? scored.filter((r) => r.outcome?.sector?.annualizedPct != null).length / scored.length : 0,
  };
}
type Summary = ReturnType<typeof summarize>;

/** One-line plain verdict. Pure. */
export function verdict(s: Summary): { text: string; tone: 'good' | 'mid' | 'bad' } {
  if (s.directional < 10 || s.spread === null) return { text: `Too few buy and sell calls (${s.directional}) to judge. Aim for at least 30, across several start dates.`, tone: 'mid' };
  const ciText = s.ci ? ` 90% range ${signed(s.ci[0], '')} to ${signed(s.ci[1], ' pts')}.` : '';
  const t = s.tDates;
  if (s.spread > 0 && t !== null && t >= 2 && s.ci && s.ci[0] > 0) return { text: `Buy calls beat sell calls by ${fmt(s.spread)} pts a year, consistently across start dates (t ≈ ${fmt(t, 1)} on ${s.dates} dates).${ciText}${s.ordered === false ? ' The signals are not in a clean order, though.' : ''}`, tone: s.ordered === false ? 'mid' : 'good' };
  if (s.spread > 0) return { text: `Buy calls beat sell calls by ${fmt(s.spread)} pts a year, but the evidence is not consistent across start dates${t !== null ? ` (t ≈ ${fmt(t, 1)} on ${s.dates} dates${s.pLuck != null ? `, approximate reference p ${chance(s.pLuck)}` : ''})` : ''}.${ciText}`, tone: 'mid' };
  return { text: `Buy calls did no better than sell calls (${signed(s.spread, ' pts')} a year): on this sample the calls have not predicted returns.${ciText}`, tone: 'bad' };
}

// ---------------------------------------------------------------- ranking test
// Instead of five buckets, every stock is ranked on a continuous signal at each start date and the ranks are
// correlated with what happened next (the information coefficient). Each start date gives one coefficient, and the
// t-statistic is computed across start dates, so stocks that share the same market years are not counted as
// independent. The top fifth minus the bottom fifth shows the same thing in points a year.
export type Signal = 'gap' | 'mismatch' | 'combined' | 'expected' | 'earnYield' | 'ebitYield' | 'quality';
type RawKey = Exclude<Signal, 'combined'>;
const pctRanks = (xs: number[]) => {
  const idx = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = Array(xs.length).fill(0.5);
  for (let start = 0; start < idx.length;) {
    let end = start + 1;
    while (end < idx.length && idx[end].v === idx[start].v) end++;
    const percentile = xs.length > 1 ? ((start + end - 1) / 2) / (xs.length - 1) : 0.5;
    for (let i = start; i < end; i++) ranks[idx[i].i] = percentile;
    start = end;
  }
  return ranks as number[];
};
const spearmanOf = (a: number[], b: number[]) => { if (a.length < 5) return null; const ra = pctRanks(a), rb = pctRanks(b); const ma = mean(ra)!, mb = mean(rb)!; let nn = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { nn += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; } return da && db ? nn / Math.sqrt(da * db) : null; };

const rawOf = (r: BacktestRow, k: RawKey): number | null | undefined => ({ gap: r.gap, mismatch: r.mismatch, expected: r.expExcess, earnYield: r.earningsYield, ebitYield: r.ebitYield, quality: r.roic })[k];
const hasSignal = (r: BacktestRow, k: Signal): boolean => (k === 'combined' ? hasSignal(r, 'gap') || hasSignal(r, 'mismatch') : rawOf(r, k) != null && Number.isFinite(rawOf(r, k) as number));

/** Two-sided chance of a t-score at least this large by luck alone, with `df` degrees of freedom (Student's t).
 *  With few start dates this is much larger than the usual "t above 2" rule suggests. Pure. */
export function pValueT(t: number | null, df: number): number | null {
  if (t === null || !Number.isFinite(t) || df < 1) return null;
  const x = df / (df + t * t);
  return Math.min(1, Math.max(0, incBeta(x, df / 2, 0.5)));
}
function lnGamma(z: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = z; const tmp = z + 5.5 - (z + 0.5) * Math.log(z + 5.5); let ser = 1.000000000190015;
  for (const c of g) ser += c / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / z);
}
function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cf = (aa: number, bb: number, xx: number) => {
    let c = 1, d = 1 - ((aa + bb) * xx) / (aa + 1); d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); let h = d;
    for (let m = 1; m <= 200; m++) {
      const m2 = 2 * m;
      let num = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
      d = 1 + num * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + num / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c; h *= d * c;
      num = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
      d = 1 + num * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + num / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c; const del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-10) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? (front * cf(a, b, x)) / a : 1 - (front * cf(b, a, 1 - x)) / b;
}

/** Percentile score of each row on a signal at one start date, optionally within its business type. Pure. */
function scores(g: BacktestRow[], sig: Signal, sectorNeutral: boolean): Map<BacktestRow, number> {
  const out = new Map<BacktestRow, number>();
  const raw = rawOf;
  const rankBy = (rs: BacktestRow[], k: RawKey) => {
    const m = new Map<BacktestRow, number>();
    const groups = sectorNeutral ? [...new Set(rs.map((r) => r.businessType))].map((t) => rs.filter((r) => r.businessType === t)) : [rs];
    for (const grp of groups) {
      const have = grp.filter((r) => raw(r, k) != null && Number.isFinite(raw(r, k) as number));
      if (sectorNeutral && have.length < 3) continue;
      const pr = pctRanks(have.map((r) => raw(r, k) as number));
      have.forEach((r, i) => m.set(r, pr[i]));
    }
    return m;
  };
  if (sig === 'combined') {
    const a = rankBy(g, 'gap'), b = rankBy(g, 'mismatch');
    for (const r of g) { const xs = [a.get(r), b.get(r)].filter((v): v is number => v !== undefined); if (xs.length) out.set(r, mean(xs)!); }
  } else for (const [r, v] of rankBy(g, sig as RawKey)) out.set(r, v);
  return out;
}

/** `alsoNeeds`: score only stocks that also have that signal, so two methods can be compared on the same stocks. */
export function rankTest(rows: BacktestRow[], sig: Signal, bench: Bench, sectorNeutral: boolean, h = PRIMARY_HORIZON, alsoNeeds?: Signal) {
  // Form each date's ranking before excluding stocks whose future outcome is missing.
  const eligible = rows.filter((r) => hasSignal(r, sig) && (!alsoNeeds || hasSignal(r, alsoNeeds)));
  const ex = (r: BacktestRow) => exOf(r, bench)!;
  const dates = [...new Set(eligible.map((r) => r.asOf))].sort();
  const per = dates.map((d) => {
    const sc = scores(eligible.filter((r) => r.asOf === d), sig, sectorNeutral);
    const observed = [...sc.keys()].filter((r) => usable(r, bench));
    const ic = spearmanOf(observed.map((r) => sc.get(r)!), observed.map(ex));
    const top = [...sc].filter(([, score]) => score >= 0.8).map(([r]) => r).filter((r) => usable(r, bench)).map(ex);
    const bot = [...sc].filter(([, score]) => score <= 0.2).map(([r]) => r).filter((r) => usable(r, bench)).map(ex);
    return { date: d, n: observed.length, ic, spread: top.length && bot.length ? mean(top)! - mean(bot)! : null };
  });
  const icPer = per.filter((x) => x.ic !== null);
  const ics = icPer.map((x) => x.ic!);
  const sp = per.map((x) => x.spread).filter((x): x is number => x !== null);
  const tIc = neweyWestT(ics, overlapLag(icPer.map((x) => x.date), h));
  return { dates: icPer.length, obs: per.reduce((a, x) => a + x.n, 0), meanIc: mean(ics), tIc, pLuck: pValueT(tIc, icPer.length - 1), spread: mean(sp), positiveDates: ics.filter((x) => x > 0).length, per };
}

// ---------------------------------------------------------------- calls by rank (version 3) and quintile portfolios
// Version 3 turns the valuation into a call by its rank among the stocks valued on the same date, instead of fixed
// price thresholds: cheapest fifth = Buy, next = Lean buy, middle = Hold, next = Lean sell, dearest fifth = Sell.
// The rule was fixed before looking at the results it produces. Versions 1 and 2 are left unchanged.
export const QUINTILE_CALLS: Bucket[] = ['Buy', 'Lean buy', 'Hold', 'Lean sell', 'Sell'];
/** Quintile (0 = cheapest) of each valued stock at its start date, by base value ÷ price. Pure. */
export function quintileOf(rows: BacktestRow[]): Map<BacktestRow, number> {
  const out = new Map<BacktestRow, number>();
  for (const d of new Set(rows.map((r) => r.asOf))) {
    const g = rows.filter((r) => r.asOf === d && hasSignal(r, 'gap'));
    if (g.length < 5) continue;
    // Equal scores stay together; use each tie group's midpoint rank to assign
    // its bucket, independent of input row order.
    const sorted = [...g].sort((x, y) => (y.gap as number) - (x.gap as number));
    for (let start = 0; start < sorted.length;) {
      let end = start + 1;
      while (end < sorted.length && sorted[end].gap === sorted[start].gap) end++;
      const midpoint = (start + end - 1) / 2;
      const bucket = Math.min(4, Math.floor((midpoint / sorted.length) * 5));
      for (let i = start; i < end; i++) out.set(sorted[i], bucket);
      start = end;
    }
  }
  return out;
}
export function quintileTest(rows: BacktestRow[], bench: Bench, h = PRIMARY_HORIZON) {
  const scored = rows.filter((r) => usable(r, bench));
  const ex = (r: BacktestRow) => exOf(r, bench)!;
  const q = quintileOf(rows.filter((r) => hasSignal(r, 'gap')));
  const observedQ = new Map([...q].filter(([r]) => usable(r, bench)));
  const dates = [...new Set([...q.keys()].map((r) => r.asOf))].sort();
  const groups = QUINTILE_CALLS.map((call, k) => {
    const rs = [...observedQ].filter(([, v]) => v === k).map(([r]) => r);
    const perDate = dates.map((d) => mean(rs.filter((r) => r.asOf === d).map(ex))).filter((x): x is number => x !== null);
    const betas = rs.map((r) => r.outcome?.risk?.beta).filter((x): x is number => x != null && Number.isFinite(x));
    const vols = rs.map((r) => r.outcome?.risk?.volPct).filter((x): x is number => x != null && Number.isFinite(x));
    return { call, k, n: rs.length, avg: mean(perDate), beat: rs.filter((r) => ex(r) > 0).length, beta: mean(betas), volPct: med(vols) };
  });
  const per = dates.map((d) => {
    const top = [...observedQ].filter(([r, v]) => r.asOf === d && v === 0).map(([r]) => ex(r));
    const bot = [...observedQ].filter(([r, v]) => r.asOf === d && v === 4).map(([r]) => ex(r));
    return top.length && bot.length ? { date: d, spread: mean(top)! - mean(bot)! } : null;
  }).filter((x): x is { date: string; spread: number } => x !== null);
  const t = neweyWestT(per.map((x) => x.spread), overlapLag(per.map((x) => x.date), h));
  const dirRows = [...observedQ].filter(([, v]) => v !== 2);
  const right = dirRows.filter(([r, v]) => (v < 2 ? ex(r) > 0 : ex(r) < 0)).length;
  const buySide = [...observedQ].filter(([, v]) => v < 2).map(([r]) => ex(r)), sellSide = [...observedQ].filter(([, v]) => v > 2).map(([r]) => ex(r));
  const avgs = groups.filter((g) => g.n >= 3).map((g) => g.avg!);
  return {
    groups, per, dates: per.length, spread: mean(per.map((x) => x.spread)), spreadSd: sd(per.map((x) => x.spread)), t, pLuck: pValueT(t, per.length - 1),
    buyMinusSell: buySide.length && sellSide.length ? mean(buySide)! - mean(sellSide)! : null,
    hit: dirRows.length ? right / dirRows.length : null, ordered: avgs.length >= 4 ? avgs.every((x, i) => i === 0 || x <= avgs[i - 1]) : null,
  };
}

// ---------------------------------------------------------------- pre-registered rules (October 2026)
// Fixed on 12 October 2026 from the first five start dates of the 2015-2024 run (2015-2019), BEFORE any result for
// the later start dates (2020 onwards) was looked at. On the first five dates: the value ranking alone pointed the
// wrong way; among the cheapest 40%, passing the debt and cash-generation checks went with better returns; failing the
// margin check did not hurt. The later dates are the out-of-sample test of these two rules. Do not change them.
//   Version 4 (cheap + strong balance sheet): Buy = cheapest 40% by value ÷ price AND passes both the debt and the
//     free-cash-flow checks; Sell = dearest 40%; everything else Hold. Margin and revenue trends are ignored.
//   Quality only (no valuation): Buy = passes both checks; Sell = fails either. Shows what the checks do without
//     the valuation, so Version 4 must beat it for the valuation to be adding anything.
export type RuleKey = 'v4' | 'qualityOnly';
export const RULE_LABEL: Record<RuleKey, string> = { v4: 'Version 4: cheap + debt and cash checks', qualityOnly: 'Quality only: debt and cash checks, no valuation' };
const strong = (r: BacktestRow) => (r.checks?.debt === 'pass' && r.checks?.cash === 'pass' ? true : r.checks?.debt === 'fail' || r.checks?.cash === 'fail' ? false : null);
export function ruleCall(rule: RuleKey, r: BacktestRow, quintile: number | undefined): 'buy' | 'sell' | 'hold' | null {
  const q = strong(r);
  if (rule === 'qualityOnly') return q === null ? null : q ? 'buy' : 'sell';
  if (quintile === undefined) return null;
  if (quintile <= 1) return q === true ? 'buy' : 'hold';
  return quintile >= 3 ? 'sell' : 'hold';
}
/** Buy minus sell, one gap per start date, with the same luck statistics as the other versions. Pure. */
export function ruleTest(rows: BacktestRow[], rule: RuleKey, bench: Bench, h = PRIMARY_HORIZON) {
  const ex = (r: BacktestRow) => exOf(r, bench)!;
  const q = quintileOf(rows.filter((r) => hasSignal(r, 'gap')));
  const calls = rows.map((r) => ({ r, c: ruleCall(rule, r, q.get(r)) })).filter((x) => x.c !== null && usable(x.r, bench));
  const dates = [...new Set(calls.map((x) => x.r.asOf))].sort();
  const per = dates.map((d) => {
    const b = calls.filter((x) => x.r.asOf === d && x.c === 'buy').map((x) => ex(x.r));
    const s = calls.filter((x) => x.r.asOf === d && x.c === 'sell').map((x) => ex(x.r));
    return b.length && s.length ? { date: d, spread: mean(b)! - mean(s)!, buy: mean(b)! } : null;
  }).filter((x): x is { date: string; spread: number; buy: number } => x !== null);
  const t = neweyWestT(per.map((x) => x.spread), overlapLag(per.map((x) => x.date), h));
  const dir = calls.filter((x) => x.c !== 'hold');
  const right = dir.filter((x) => (x.c === 'buy' ? ex(x.r) > 0 : ex(x.r) < 0)).length;
  return { spread: mean(per.map((x) => x.spread)), buyVsBench: mean(per.map((x) => x.buy)), t, pLuck: pValueT(t, per.length - 1), dates: per.length,
    hit: dir.length ? right / dir.length : null, buys: calls.filter((x) => x.c === 'buy').length, sells: calls.filter((x) => x.c === 'sell').length };
}

// ---------------------------------------------------------------- quality checks, one at a time
// Version 2 applies all quality checks together. Here each check is tested on its own: among stocks valued on the
// same date, did those passing the check beat those failing it? Tested among the cheapest 40% (where version 2 uses
// the checks to veto buys) and among all stocks. One difference per start date, then the luck test across dates.
export const CHECK_LABEL: Record<string, string> = { returns: 'Returns above the cost of capital', cash: 'Generates free cash flow', debt: 'Sustainable debt', margin: 'Margins holding up', revenue: 'Revenue holding up', dilution: 'Not diluting shareholders' };
export function checkTest(rows: BacktestRow[], bench: Bench, h = PRIMARY_HORIZON) {
  const scored = rows.filter((r) => usable(r, bench));
  const ex = (r: BacktestRow) => exOf(r, bench)!;
  const q = quintileOf(scored);
  const run = (key: string, pool: BacktestRow[]) => {
    const dates = [...new Set(pool.map((r) => r.asOf))].sort();
    let nPass = 0, nFail = 0;
    const per = dates.map((d) => {
      const g = pool.filter((r) => r.asOf === d);
      const pass = g.filter((r) => r.checks?.[key] === 'pass').map(ex), fail = g.filter((r) => r.checks?.[key] === 'fail').map(ex);
      nPass += pass.length; nFail += fail.length;
      return pass.length >= 2 && fail.length >= 2 ? { date: d, diff: mean(pass)! - mean(fail)! } : null;
    }).filter((x): x is { date: string; diff: number } => x !== null);
    const t = neweyWestT(per.map((x) => x.diff), overlapLag(per.map((x) => x.date), h));
    return { nPass, nFail, dates: per.length, diff: mean(per.map((x) => x.diff)), t, pLuck: pValueT(t, per.length - 1) };
  };
  const cheap = scored.filter((r) => (q.get(r) ?? 9) <= 1);
  return Object.keys(CHECK_LABEL).map((key) => ({ key, label: CHECK_LABEL[key], cheap: run(key, cheap), all: run(key, scored) }));
}

// ---------------------------------------------------------------- forecast accuracy (valuation layer)
// The valuation is only as good as its forecast of the business. For each valuation, the model's revenue and margin
// forecast for the end of the holding period is compared with what the company later reported, and with a naive
// forecast that nothing changes. A useful model should beat the naive forecast and not be biased in one direction.
export function forecastAccuracy(rows: BacktestRow[]) {
  const have = rows.filter((r) => r.realized && r.fcRevB && r.fcRevB > 0 && r.baseRevB && r.baseRevB > 0);
  const errs = (g: BacktestRow[]) => {
    const rev = g.map((r) => r.realized!.revenueB / r.fcRevB! - 1);
    const naive = g.map((r) => r.realized!.revenueB / r.baseRevB! - 1);
    const mg = g.filter((r) => r.realized!.marginPct != null && r.fcMarginPct != null);
    const mErr = mg.map((r) => r.realized!.marginPct! - r.fcMarginPct!);
    const mNaive = mg.filter((r) => r.baseMarginPct != null).map((r) => r.realized!.marginPct! - r.baseMarginPct!);
    const eg = g.filter((r) => r.realized!.marginPct != null && r.fcMarginPct != null && r.baseMarginPct != null);
    // The cash-flow forecast is built from revenue and operating margin. Compare the implied operating income
    // against later reported revenue × margin, normalized by starting revenue so companies are comparable.
    const eErr = eg.map((r) => (r.realized!.revenueB * r.realized!.marginPct! / 100 - r.fcRevB! * r.fcMarginPct! / 100) / r.baseRevB!);
    const eNaive = eg.map((r) => (r.realized!.revenueB * r.realized!.marginPct! / 100 - r.baseRevB! * r.baseMarginPct! / 100) / r.baseRevB!);
    return {
      n: g.length,
      revBias: med(rev), revMae: med(rev.map(Math.abs)), revNaiveMae: med(naive.map(Math.abs)), below: rev.filter((x) => x < 0).length,
      marginBias: med(mErr), marginMae: med(mErr.map(Math.abs)), marginNaiveMae: med(mNaive.map(Math.abs)), mN: mErr.length,
      operatingIncomeBias: med(eErr), operatingIncomeMae: med(eErr.map(Math.abs)), operatingIncomeNaiveMae: med(eNaive.map(Math.abs)), eN: eErr.length,
    };
  };
  const groups: [string, BacktestRow[]][] = [
    ['All', have],
    ['Deteriorating at the start', have.filter((r) => r.deteriorating === true)],
    ['Not deteriorating', have.filter((r) => r.deteriorating === false)],
    ['Version 2 buy-side calls', have.filter((r) => dir(bucketFor(r, 'v2')) === 'positive')],
    ...(['median', 'trend', 'cyclical', 'one-off', 'peers'] as const).map((m) => [`Target margin set by: ${{ median: 'own median', trend: 'own trend', cyclical: 'mid-cycle', 'one-off': 'normal year (one-off)', peers: 'peers (loss-maker)' }[m]}`, have.filter((r) => r.marginMethod === m)] as [string, BacktestRow[]]),
    ...[...new Set(have.map((r) => r.businessType))].sort().map((t) => [t, have.filter((r) => r.businessType === t)] as [string, BacktestRow[]]),
  ];
  return groups.filter(([, g]) => g.length >= 3).map(([label, g]) => ({ label, ...errs(g) }));
}

type Props = {
  running: boolean;
  progress: { done: number; total: number; current: string | null };
  rows: BacktestRow[];
  horizon: number;
  onRun: (jobs: BacktestJob[], horizon: number) => void;
  onStop: () => void;
  onOpen: (symbol: string, date: string) => void;
  note?: string | null;
  canResume?: boolean;
  onResume?: () => void;
};

const toneColor = (t: 'good' | 'mid' | 'bad') => (t === 'good' ? 'hsl(145 47% 34%)' : t === 'bad' ? 'hsl(var(--destructive))' : 'hsl(38 80% 36%)');
const pct = (v: number | null) => (v === null ? '—' : `${fmt(v * 100, 0)}%`);

function VersionBlock({ title, note, s }: { title: string; note: string; s: Summary }) {
  const v = verdict(s);
  return (
    <div className="rounded-lg border border-[hsl(var(--card-border))] p-3">
      <div className="text-sm font-semibold">{title}</div>
      <div className="text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{note}</div>
      <div className="mt-2 rounded-md border px-3 py-2 text-xs font-semibold leading-5" style={{ borderColor: toneColor(v.tone), color: toneColor(v.tone) }}>{v.text}</div>
      <table className="mt-2 w-full font-data text-[11px] tabular-nums">
        <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Signal</th><th className="font-normal">Calls</th><th className="font-normal">Avg vs bench, a year</th><th className="font-normal">Median</th><th className="font-normal">Beat bench</th></tr></thead>
        <tbody>
          {BUCKETS.map((b) => { const g = s.byBucket[b]; return (
            <tr key={b} className="border-t border-[hsl(var(--card-border))] text-right">
              <td className="py-1 text-left font-sans font-semibold">{b}</td><td>{g.count}</td>
              <td className="font-semibold" style={{ color: g.avgExcess == null ? undefined : g.avgExcess > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{g.count ? signed(g.avgExcess, ' pts') : '—'}</td>
              <td>{g.count ? signed(g.medExcess, ' pts') : '—'}</td><td>{g.count ? `${g.beat} of ${g.count}` : '—'}</td>
            </tr>); })}
          {s.noCall > 0 && <tr className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left font-sans text-[hsl(var(--muted-foreground))]">No call</td><td>{s.noCall}</td><td colSpan={3} className="text-left pl-3 font-sans text-[10px] text-[hsl(var(--muted-foreground))]">business type outside the model or missing data; not scored</td></tr>}
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-data text-[11px]">
        <div>Buy minus sell: <span className="font-semibold">{signed(s.spread, ' pts')}</span></div>
        <div>t (start-date portfolios): <span className="font-semibold">{s.tDates === null ? '—' : `${fmt(s.tDates, 1)}${s.pLuck != null ? ` · ref p ${chance(s.pLuck)}` : ''}`}</span></div>
        <div>Strong-buy hit rate: <span className="font-semibold">{s.strongBuyN ? `${pct(s.strongBuyHit)} of ${s.strongBuyN}` : '—'}</span></div>
        <div>Calls right: <span className="font-semibold">{pct(s.hit)}</span></div>
        <div>Signals in order: <span className="font-semibold">{s.ordered === null ? 'too few' : s.ordered ? 'yes' : 'no'}</span></div>
        <div>Worst start date for buys: <span className="font-semibold">{signed(s.worstBuyDate, ' pts')}</span></div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- plain-language answer
type Luck = { label: string; tone: 'good' | 'mid' | 'bad' };
/** Approximate two-sided reference probability under the stated t-test assumptions. */
const chance = (p: number) => (p < 0.01 ? 'under 1%' : `${fmt(p * 100, 0)}%`);
export function luckOf(p: number | null, dates: number): Luck {
  if (p === null || dates < 3) return { label: 'Too few start dates for a reference test', tone: 'mid' };
  if (p < 0.05) return { label: `Approximate reference p: ${chance(p)}`, tone: 'good' };
  if (p < 0.2) return { label: `Weak reference evidence: p ${chance(p)}`, tone: 'mid' };
  return { label: `No clear reference evidence: p ${chance(p)}`, tone: 'bad' };
}

const SIMPLE_RULES: [Signal, string][] = [['earnYield', 'Low P/E'], ['ebitYield', 'Low EV/EBIT'], ['quality', 'High return on capital']];

/** The headline answer from the ranking test, the simple rules and the forecast check. Pure. */
type RuleCompare = { label: string; t: ReturnType<typeof rankTest>; modelSame: ReturnType<typeof rankTest>; ruleSame: ReturnType<typeof rankTest> };
/** Did the rule rank the same stocks as well as the model or better? Null when there is nothing to compare. */
const ruleWins = (r: RuleCompare) => (r.modelSame.meanIc === null || r.ruleSame.meanIc === null ? null : r.ruleSame.meanIc >= r.modelSame.meanIc);
export function headline(model: ReturnType<typeof rankTest>, rules: RuleCompare[]) {
  const better = rules.filter((r) => ruleWins(r) === true);
  if (model.meanIc === null || model.dates < 3) return { text: 'Not enough finished results to judge yet. Use the recommended dates (one a year for 10 years) and at least 30 companies.', tone: 'mid' as const };
  const p = model.pLuck ?? 1;
  if (model.meanIc > 0 && p < 0.05) return better.length
    ? { text: `The model's ranking is positively associated with returns (approximate reference p ${chance(p)}), but a simple rule (${better.map((r) => r.label).join(', ')}) did as well or better.`, tone: 'mid' as const }
    : { text: `The model's ranking is positively associated with returns (approximate reference p ${chance(p)}) and beat the simple rules in this sample. This does not establish future profitability.`, tone: 'good' as const };
  if (model.meanIc > 0 && p < 0.2) return { text: `Stocks the model rated cheaper did better, but evidence is uncertain (approximate reference p ${chance(p)} across ${model.dates} start dates).${better.length ? ` A simple rule (${better.map((r) => r.label).join(', ')}) did as well or better on the same stocks.` : ''}`, tone: 'mid' as const };
  if (model.meanIc > 0) return { text: 'Stocks the model rated cheaper did somewhat better, but the result is not clearly distinguishable from a no-association reference.', tone: 'mid' as const };
  return { text: 'No edge: stocks the model rated cheaper did not do better than the ones it rated expensive.', tone: 'bad' as const };
}

function Pill({ luck }: { luck: Luck }) {
  return <span className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ color: toneColor(luck.tone), background: 'hsl(var(--muted) / .6)' }}>{luck.label}</span>;
}

function AnswerCard({ q, big, sub, luck, testId }: { q: string; big: string; sub: string; luck?: Luck; testId?: string }) {
  return (
    <div className="rounded-lg border border-[hsl(var(--card-border))] p-3.5" data-testid={testId}>
      <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">{q}</div>
      <div className="mt-1 text-xl font-semibold tracking-[-0.01em]">{big}</div>
      <div className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{sub}</div>
      {luck && <div className="mt-2"><Pill luck={luck} /></div>}
    </div>
  );
}

/** Horizontal bars show t-statistics for descriptive comparison, not a pass/fail threshold. */
function LuckChart({ items }: { items: { label: string; t: number | null; p?: number | null; highlight?: boolean }[] }) {
  const max = 3;
  const x = (v: number) => `${(Math.max(-max, Math.min(max, v)) + max) / (2 * max) * 100}%`;
  return (
    <div className="mt-2 grid gap-1.5">
      {items.map((it) => (
        <div key={it.label} className="grid grid-cols-[112px_1fr_64px] items-center gap-2 text-xs sm:grid-cols-[200px_1fr_120px]">
          <span className={it.highlight ? 'font-semibold' : 'text-[hsl(var(--muted-foreground))]'}>{it.label}</span>
          <div className="relative h-4 rounded bg-[hsl(var(--muted)/.5)]">
            <div className="absolute inset-y-0 w-px bg-[hsl(var(--card-border))]" style={{ left: '50%' }} />
            <div className="absolute inset-y-[-3px] w-0 border-l border-dashed" style={{ left: x(2), borderColor: 'hsl(145 47% 34%)' }} />
            {it.t !== null && <div className="absolute inset-y-0.5 rounded-sm" style={{ left: it.t >= 0 ? '50%' : x(it.t), width: `calc(${x(Math.abs(it.t))} - 50%)`, background: it.t >= 2 ? 'hsl(145 47% 38%)' : it.t > 0 ? (it.highlight ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground) / .55)') : 'hsl(var(--destructive) / .75)' }} />}
          </div>
          <span className="text-right font-data tabular-nums">{it.t === null ? '—' : fmt(it.t, 1)}{it.p != null && <span className="text-[hsl(var(--muted-foreground))]"> · <span className="hidden sm:inline">ref p </span>{chance(it.p)}</span>}</span>
        </div>
      ))}
    </div>
  );
}

function Toggle({ label, value, options, onChange }: { label: string; value: string | number; options: [string | number, string][]; onChange: (v: string | number) => void }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5"><span className="text-[hsl(var(--muted-foreground))]">{label}</span>
      {options.map(([k, text]) => <button key={String(k)} type="button" onClick={() => onChange(k)} className={`rounded px-2 py-0.5 ${value === k ? 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' : 'border border-[hsl(var(--card-border))]'}`}>{text}</button>)}
    </span>
  );
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <div className="min-w-0 rounded-lg border border-[hsl(var(--card-border))] p-3.5">
    <div className="flex items-center gap-2 text-sm font-semibold"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--primary))] text-[11px] text-[hsl(var(--primary-foreground))]">{n}</span>{title}</div>
    <div className="mt-2.5">{children}</div>
  </div>
);

export default function BacktestPanel({ running, progress, rows, horizon: lastHorizon, onRun, onStop, onOpen, note, canResume, onResume }: Props) {
  const [tickers, setTickers] = useState(DEFAULT_TICKERS);
  // Recommended design by default: one start date a year for 10 years.
  const [custom, setCustom] = useState(false);
  const [first, setFirst] = useState(yearsAgo(11));
  const [count, setCount] = useState(10);
  const [step, setStep] = useState(1);
  const [view, setView] = useState(PRIMARY_HORIZON);
  const [bench, setBench] = useState<Bench>('spy');
  const [sample, setSample] = useState<'All' | 'Development' | 'Validation'>('All');
  const [copied, setCopied] = useState(false);
  const [neutral, setNeutral] = useState(false);
  const [costPct, setCostPct] = useState(0.2); // trading cost per buy or sell, % of the amount traded
  const [period, setPeriod] = useState<'All' | 'Earlier' | 'Later'>('All');
  const [dropExtreme, setDropExtreme] = useState(true); // leave out valuations more than 3× from the price (data gate; on by default)
  const recommended = () => { setCustom(false); setFirst(yearsAgo(11)); setCount(10); setStep(1); };

  const list = [...new Set(tickers.split(/[\s,]+/).map((t) => t.trim().toUpperCase()).filter((t) => /^[A-Z0-9.-]{1,10}$/.test(t)))].slice(0, 60);
  const dates = startDates(first, count, step);
  const today = new Date().toISOString().slice(0, 10);
  const late = dates.filter((d) => startDates(d, 2, PRIMARY_HORIZON)[1] > today);
  const jobs: BacktestJob[] = dates.flatMap((d) => list.map((sym) => ({ symbol: sym, date: d }))).slice(0, MAX_JOBS);
  const minutes = (s: number) => Math.max(1, Math.round((jobs.length * s) / 60));

  const copy = async () => {
    const q3 = quintileOf(rows.filter((r) => r.asOf));
    const head = ['Ticker', 'Sample', 'Start date', 'Business type', 'V1 signal (valuation only)', 'V1 detail', 'V2 signal (with quality)', 'V2 detail', 'Why V2 differs', 'Quality', 'Quality pass', 'Deteriorating', 'Confidence', 'Price then', 'Base value', 'Buy below', 'Sell above', 'Data', 'Years held', 'Stock total return %', 'S&P 500 total return %', 'Stock % a year', 'S&P 500 % a year', 'Sector fund', 'Sector % a year', 'Vs S&P pts a year', 'Vs sector pts a year', 'Value ÷ price − 1', 'Peer mismatch (ln)', 'Mismatch reliable', 'Expected excess return pts', 'Revenue then $bn', 'Margin then %', 'Forecast revenue $bn', 'Forecast margin %', 'Actual fiscal year', 'Actual revenue $bn', 'Actual margin %', 'Complete', 'Note', 'Vs S&P pts a year, 1 yr', 'Vs S&P pts a year, 5 yr', 'Earnings yield %', 'EBIT yield %', 'Return on capital %', 'Version 3 call (by rank)', 'Quality checks', 'Beta (holding period)', 'Volatility %', 'Risk-free %', 'Risk-adjusted vs S&P pts a year', 'Period half', 'Target margin method', 'Extreme gap'];
    const lines = rows.map((r) => [r.symbol, sampleOf(r.symbol), r.asOf, r.businessType, bucketFor(r, 'v1'), r.lean ?? '', bucketFor(r, 'v2'), r.lean2 ?? '', r.changed ?? '', r.quality ?? '', r.qualityPass == null ? '' : r.qualityPass ? 'yes' : 'no', r.deteriorating == null ? '' : r.deteriorating ? 'yes' : 'no', r.confidence ?? '', r.priceThen, r.base, r.buyBelow, r.sellAbove, r.dataGrade, r.outcome?.years, r.outcome?.returnPct, r.outcome?.benchmarkReturnPct, r.outcome?.annualizedPct, r.outcome?.benchmarkAnnualizedPct, r.outcome?.sector?.symbol ?? '', r.outcome?.sector?.annualizedPct, yearlyExcess(r.outcome, 'spy'), r.outcome?.sector ? yearlyExcess(r.outcome, 'sector') : null, r.gap, r.mismatch, r.mismatchReliable == null ? '' : r.mismatchReliable ? 'yes' : 'no', r.expExcess, r.baseRevB, r.baseMarginPct, r.fcRevB, r.fcMarginPct, r.realized?.fy ?? '', r.realized?.revenueB, r.realized?.marginPct, r.outcome ? (r.outcome.complete === false ? 'no' : 'yes') : '', r.error ?? '', r.outcomes?.['1'] && r.outcomes['1'].complete !== false ? yearlyExcess(r.outcomes['1']) : null, r.outcomes?.['5'] && r.outcomes['5'].complete !== false ? yearlyExcess(r.outcomes['5']) : null, r.earningsYield, r.ebitYield, r.roic, (() => { const k = q3.get(r); return k === undefined ? '' : QUINTILE_CALLS[k]; })(), r.checks ? Object.entries(r.checks).map(([k, v]) => `${k}:${v}`).join(' ') : '', r.outcome?.risk?.beta, r.outcome?.risk?.volPct, r.riskFreePct, r.outcome && r.outcome.complete !== false ? yearlyExcess(r.outcome, 'risk', r.riskFreePct) : null, periodOf(r.asOf), r.marginMethod ?? '', extremeOf(r) ? 'yes' : ''].map((v) => (typeof v === 'number' ? (Math.round(v * 100) / 100).toString() : v ?? '')).join('\t'));
    try { await navigator.clipboard.writeText([`Holding period ${lastHorizon} years`, head.join('\t'), ...lines].join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };

  // Time split, fixed by the run's start dates: the earlier half of the dates for development, the later half to
  // validate on periods the model was not developed on. The strictest test is the validation half on later dates.
  const allDates = [...new Set(rows.map((r) => r.asOf))].sort();
  const earlierDates = new Set(allDates.slice(0, Math.floor(allDates.length / 2)));
  const periodOf = (d: string) => (earlierDates.has(d) ? 'Earlier' : 'Later');
  const bySample = atHorizon(sample === 'All' ? rows : rows.filter((r) => sampleOf(r.symbol) === sample), view);
  const extremeOf = (r: BacktestRow) => r.gap != null && (1 + r.gap > EXTREME_GAP || 1 + r.gap < 1 / EXTREME_GAP);
  const nExtreme = bySample.filter(extremeOf).length;
  const inPeriod = period === 'All' ? bySample : bySample.filter((r) => periodOf(r.asOf) === period);
  const inSample = dropExtreme ? inPeriod.filter((r) => !extremeOf(r)) : inPeriod;
  const s1 = summarize(inSample, 'v1', bench, view);
  const s2 = summarize(inSample, 'v2', bench, view);
  const runDates = [...new Set(rows.map((r) => r.asOf))].sort();
  const num = (s: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(s) || lo)));
  const devN = rows.filter((r) => sampleOf(r.symbol) === 'Development').length;
  const benchName = bench === 'spy' ? 'the S&P 500' : bench === 'risk' ? 'the S&P 500, adjusted for risk' : 'the sector fund';
  const drag = (2 * costPct) / view; // a buy and a sell per holding period, spread over its years

  // The answer.
  const model = rankTest(inSample, 'gap', bench, neutral, view);
  const rules: RuleCompare[] = SIMPLE_RULES.map(([k, label]) => ({ label, t: rankTest(inSample, k, bench, neutral, view), modelSame: rankTest(inSample, 'gap', bench, neutral, view, k), ruleSame: rankTest(inSample, k, bench, neutral, view, 'gap') }));
  const qt = quintileTest(inSample, bench, view);
  const checks = checkTest(inSample, bench, view);
  const r4 = ruleTest(inSample, 'v4', bench, view);
  const rq = ruleTest(inSample, 'qualityOnly', bench, view);
  const top = headline(model, rules);
  const fa = forecastAccuracy(inSample);
  const faAll = fa.find((g) => g.label === 'All');
  const ruled = rules.filter((r) => ruleWins(r) !== null);
  const beatsRules = ruled.length > 0 && ruled.every((r) => ruleWins(r) === false);
  const pctDone = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const failed = rows.filter((r) => !r.outcome || r.outcome.complete === false || yearlyExcess(r.outcome) === null);

  return (
    <div>
      {/* ---------------- set-up */}
      <div data-report-exclude className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <div className="grid gap-3 lg:grid-cols-3">
          <Step n={1} title="Choose companies">
            <textarea id="backtest-tickers" rows={3} className="field-input h-auto resize-y py-2 uppercase leading-5" value={tickers} onChange={(e) => setTickers(e.target.value)} disabled={running} />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[hsl(var(--muted-foreground))]">
              <span>{list.length} companies (up to 60). Mix many industries.</span>
              {!running && tickers !== DEFAULT_TICKERS && <button type="button" onClick={() => setTickers(DEFAULT_TICKERS)} className="font-semibold text-[hsl(var(--accent))]">Use the ready-made mix of 40</button>}
            </div>
          </Step>
          <Step n={2} title="Choose start dates">
            <div className="grid gap-1.5 text-sm">
              <label className="flex cursor-pointer items-start gap-2"><input type="radio" className="mt-1" checked={!custom} onChange={recommended} disabled={running} /><span><span className="font-semibold">Recommended:</span> one a year for the last 10 years<span className="block text-[11px] text-[hsl(var(--muted-foreground))]">Enough separate dates to tell skill from luck.</span></span></label>
              <label className="flex cursor-pointer items-start gap-2"><input type="radio" className="mt-1" checked={custom} onChange={() => setCustom(true)} disabled={running} /><span className="font-semibold">Custom</span></label>
            </div>
            {custom && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="col-span-2 block"><span className="field-label">First date</span><input id="backtest-date" type="date" className="field-input" value={first} onChange={(e) => setFirst(e.target.value)} disabled={running} /></label>
                <label className="block"><span className="field-label">How many</span><input type="number" min={1} max={10} className="field-input" value={count} onChange={(e) => setCount(num(e.target.value, 1, 10))} disabled={running} /></label>
                <label className="block"><span className="field-label">Years apart</span><input type="number" min={1} max={5} className="field-input" value={step} onChange={(e) => setStep(num(e.target.value, 1, 5))} disabled={running} /></label>
              </div>
            )}
            <div className="mt-1.5 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">{dates.length ? `${dates[0]} to ${dates.at(-1)}` : 'Enter a date'}. Each is checked 1, 3 and 5 years later.</div>
          </Step>
          <Step n={3} title="Run the test">
            <div className="text-sm"><span className="font-semibold">{jobs.length} valuations</span>{list.length * dates.length > MAX_JOBS ? ` (limited to ${MAX_JOBS})` : ''}</div>
            <div className="text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Roughly {minutes(5)}–{minutes(10)} minutes. Keep this tab open; you can switch to the Valuation tab meanwhile.</div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {!running
                ? <button type="button" onClick={() => onRun(jobs, PRIMARY_HORIZON)} disabled={!jobs.length} className="h-10 rounded-[7px] bg-[hsl(var(--primary))] px-4 text-sm font-semibold text-[hsl(var(--primary-foreground))] disabled:opacity-50">Run backtest</button>
                : <button type="button" onClick={onStop} className="h-10 rounded-[7px] border border-[hsl(var(--card-border))] px-4 text-sm font-semibold">Stop</button>}
              {canResume && onResume && <button type="button" onClick={onResume} className="h-10 rounded-[7px] border border-[hsl(var(--primary))] px-4 text-sm font-semibold">Resume ({progress.total - progress.done} left)</button>}
              {!running && rows.length > 0 && <button type="button" onClick={copy} className="h-10 rounded-[7px] border border-[hsl(var(--card-border))] px-4 text-sm font-semibold">{copied ? 'Copied' : 'Copy results'}</button>}
            </div>
          </Step>
        </div>
        {running && (
          <div className="mt-3">
            <div className="flex justify-between text-xs"><span className="font-semibold">Running {progress.done + 1} of {progress.total}: {progress.current}…</span><span>{pctDone}%</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-[hsl(var(--muted))]"><div className="h-full bg-[hsl(var(--primary))]" style={{ width: `${pctDone}%` }} /></div>
          </div>
        )}
        {note && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="backtest-note">{note}</p>}
        {late.length > 0 && <p className="mt-2 text-[11px] leading-4" style={{ color: 'hsl(38 80% 36%)' }}>The latest {late.length === 1 ? 'date has' : `${late.length} dates have`} not had {PRIMARY_HORIZON} full years yet ({late.join(', ')}); each holding period counts only the results that have finished.</p>}
        <details className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
          <summary className="cursor-pointer font-semibold text-[hsl(var(--foreground))]">How the test works</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Each company is valued as of each start date using only the filings, prices and interest rates available on that day, with the same automatic settings as a normal lookup.</li>
            <li>Its stock return over the next 1, 3 and 5 years (dividends included) is compared with the S&amp;P 500 and, where one existed, its sector fund.</li>
            <li>The main question is whether the stocks the model rated cheapest went on to beat the ones it rated most expensive.</li>
            <li>The model must also beat three simple rules anyone could follow: buy low P/E, buy low EV/EBIT, or buy high return on capital.</li>
            <li>The t-statistic and approximate reference p-value summarize how the observed result compares with a no-association reference under test assumptions; they do not measure the chance the model is lucky, skilled, or profitable.</li>
          </ul>
        </details>
      </div>

      {rows.length > 0 && (
        <>
          {/* ---------------- view options */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 pt-4 text-xs sm:px-7" data-report-exclude>
            <Toggle label="Holding period" value={view} onChange={(v) => setView(Number(v))} options={HORIZONS.map((hh) => [hh, `${hh} yr${hh === PRIMARY_HORIZON ? ' (main)' : ''}`] as [number, string])} />
            <Toggle label="Compare with" value={bench} onChange={(v) => setBench(v as Bench)} options={[['spy', 'S&P 500'], ['risk', 'S&P 500, risk-adjusted'], ['sector', `Sector fund (${fmt(s1.sectorCoverage * 100, 0)}% covered)`]]} />
            <Toggle label="Companies" value={sample} onChange={(v) => setSample(v as typeof sample)} options={[['All', 'All'], ['Development', `Development half (${devN})`], ['Validation', `Validation half (${rows.length - devN})`]]} />
            {allDates.length >= 2 && <Toggle label="Start dates" value={period} onChange={(v) => setPeriod(v as typeof period)} options={[['All', 'All'], ['Earlier', `Earlier (${allDates[0].slice(0, 4)}–${allDates[Math.floor(allDates.length / 2) - 1]?.slice(0, 4) ?? ''})`], ['Later', `Later (${allDates[Math.floor(allDates.length / 2)].slice(0, 4)}–${allDates.at(-1)!.slice(0, 4)})`]]} />}
            {nExtreme > 0 && <label className="flex items-center gap-1.5" title={`Value more than ${EXTREME_GAP}× the price or less than a third of it. Gaps this large are more often data problems than mispricing.`}><input type="checkbox" checked={dropExtreme} onChange={(e) => setDropExtreme(e.target.checked)} /> Leave out {nExtreme} extreme valuations (value over {EXTREME_GAP}× or under ⅓ of price)</label>}
            <label className="flex items-center gap-1.5"><span className="text-[hsl(var(--muted-foreground))]">Trading cost per trade</span><input type="number" min={0} max={2} step={0.05} value={costPct} onChange={(e) => setCostPct(Math.min(2, Math.max(0, Number(e.target.value) || 0)))} className="h-6 w-16 rounded border border-[hsl(var(--card-border))] px-1.5 text-right" />%</label>
          </div>
          <div className="px-5 pt-2 text-[11px] text-[hsl(var(--muted-foreground))] sm:px-7" data-testid="backtest-asof">
            {rows.length} valuations from {runDates.length} start date{runDates.length === 1 ? '' : 's'} ({runDates[0]} to {runDates.at(-1)}) · {s1.scored} have a finished {view}-year result
            {(sample === 'Validation' || period === 'Later') && <span className="font-semibold" style={{ color: 'hsl(38 80% 36%)' }}> · Exploratory holdout only: company and date splits are not purged for overlapping holding periods.</span>}
          </div>

          {/* ---------------- the answer */}
          <div className="px-5 pt-3 sm:px-7" data-testid="backtest-answer">
            <div className="section-label">The answer ({view}-year holding period)</div>
            <div className="mt-1.5 rounded-lg border-l-4 px-4 py-3 text-base font-semibold leading-6" style={{ borderColor: toneColor(top.tone), background: 'hsl(var(--muted) / .35)' }}>{top.text}</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <AnswerCard q="Did cheap-rated stocks beat expensive-rated ones?" testId="answer-rank"
                big={model.spread === null ? '—' : `${signed(model.spread, '')} pts a year`}
                sub={`The fifth of stocks the model rated cheapest vs the fifth it rated most expensive, against ${benchName}. Cheaper did better on ${model.positiveDates} of ${model.dates} start dates.`}
                luck={model.spread !== null && model.spread <= 0 ? { label: 'No edge', tone: 'bad' } : luckOf(model.pLuck, model.dates)} />
              <AnswerCard q="Did Buy calls beat Sell calls?" testId="answer-calls"
                big={s1.spread === null ? '—' : `${signed(s1.spread, '')} pts a year`}
                sub={s1.directional < 10 ? `Too few Buy and Sell calls so far (${s1.directional}).` : `Buy-side minus sell-side calls, version 1 (valuation only), against ${benchName}. With quality checks (version 2): ${signed(s2.spread, ' pts')}. Calls by rank (version 3): ${signed(qt.buyMinusSell, ' pts')}. See below.`}
                luck={s1.spread !== null && s1.spread <= 0 ? { label: 'No edge', tone: 'bad' } : luckOf(s1.pLuck, s1.dates)} />
              <AnswerCard q="Did it beat the simple rules?" testId="answer-rules"
                big={!ruled.length ? '—' : beatsRules ? 'Yes' : 'No'}
                sub={!ruled.length ? 'No simple-rule data in these results.' : `Compared on the same stocks (rank correlation, model vs rule): ${ruled.map((r) => `${r.label} ${fmt(r.modelSame.meanIc, 2)} vs ${fmt(r.ruleSame.meanIc, 2)}`).join('; ')}.${beatsRules ? '' : ` ${ruled.filter((r) => ruleWins(r)).map((r) => r.label).join(' and ')} did as well or better.`}`} />
              <AnswerCard q="Were its business forecasts realistic?" testId="answer-forecast"
                big={!faAll ? '—' : `${fmt((faAll.revMae ?? NaN) * 100, 0)}% typical miss`}
                sub={!faAll ? 'Not enough reported results to compare yet.' : `Revenue forecasts missed by ${fmt((faAll.revMae ?? NaN) * 100, 0)}% vs ${fmt((faAll.revNaiveMae ?? NaN) * 100, 0)}% for simply assuming no change${(faAll.revMae ?? 1) < (faAll.revNaiveMae ?? 0) ? ' (better)' : ' (not better)'}. ${faAll.below} of ${faAll.n} companies came in below forecast.`} />
            </div>

            <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3.5" data-testid="backtest-chart">
              <div className="text-sm font-semibold">Ranking results by method</div>
              <div className="text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Each t-statistic summarizes the average date-level result relative to its estimated variability. The dashed line is a visual reference at t = 2, not a certification threshold. Approximate p-values are conditional on the test assumptions, not the chance the model is lucky or profitable.</div>
              <LuckChart items={[
                { label: 'The model (value ÷ price)', t: model.tIc, p: model.pLuck, highlight: true },
                (() => { const e = rankTest(inSample, 'expected', bench, neutral, view); return { label: 'The model (expected return)', t: e.tIc, p: e.pLuck, highlight: true }; })(),
                (() => { const e = rankTest(inSample, 'mismatch', bench, neutral, view); return { label: 'Peer comparison', t: e.tIc, p: e.pLuck }; })(),
                ...rules.map((r) => ({ label: `Simple rule: ${r.label}`, t: r.t.tIc, p: r.t.pLuck })),
              ]} />
            </div>

            <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3.5" data-testid="backtest-calls">
              <div className="text-sm font-semibold">From valuation to Buy / Sell calls</div>
              <div className="text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">The same valuations turned into calls three ways. Version 1 uses fixed price levels from the value range. Version 2 adds the quality checks. Version 3 calls by rank among the stocks valued on the same date: cheapest fifth = Buy, dearest fifth = Sell. Version 3 was set before seeing its results; versions 1 and 2 are unchanged.</div>
              <div className="mt-2 grid gap-4 lg:grid-cols-2">
                <div className="overflow-x-auto"><table className="w-full min-w-[420px] font-data text-[11px] tabular-nums">
                   <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Way of making calls</th><th className="font-normal">Buy minus sell, a year</th><th className="font-normal">Approx. reference p</th><th className="font-normal">Calls right</th></tr></thead>
                  <tbody>
                    {([['Version 1: fixed levels', s1.spread, s1.pLuck, s1.dates, s1.hit], ['Version 2: + quality checks', s2.spread, s2.pLuck, s2.dates, s2.hit], ['Version 3: by rank', qt.buyMinusSell, qt.pLuck, qt.dates, qt.hit], [`${RULE_LABEL.v4} (${r4.buys} buys)`, r4.spread, r4.pLuck, r4.dates, r4.hit], [`${RULE_LABEL.qualityOnly} (${rq.buys} buys)`, rq.spread, rq.pLuck, rq.dates, rq.hit]] as [string, number | null, number | null, number, number | null][]).map(([label, sp, pl, nd, hit]) => (
                      <tr key={label} className="border-t border-[hsl(var(--card-border))] text-right">
                        <td className="py-1 text-left font-sans font-semibold">{label}</td>
                        <td className="font-semibold" style={{ color: sp == null ? undefined : sp > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(sp, ' pts')}</td>
                        <td>{pl == null || nd < 3 ? '—' : chance(pl)}</td><td>{pct(hit)}</td>
                      </tr>))}
                  </tbody>
                </table>
                 <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Buy side = Buy and Lean buy; sell side = Sell and Lean sell. Version 4 and quality only were fixed on 12 October 2026 from the 2015–2019 start dates; start dates from 2020 on are their out-of-sample test. Approximate reference p-values use one buy-minus-sell gap per start date; they are conditional on test assumptions, not the chance that a model is lucky or profitable.</p></div>
                <div className="overflow-x-auto"><table className="w-full min-w-[480px] font-data text-[11px] tabular-nums">
                  <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Version 3 group</th><th className="font-normal">Stocks</th><th className="font-normal">Vs bench, a year</th><th className="font-normal">Beat bench</th><th className="font-normal">Avg beta</th><th className="font-normal">Volatility</th></tr></thead>
                  <tbody>{qt.groups.map((g) => (
                    <tr key={g.call} className="border-t border-[hsl(var(--card-border))] text-right">
                      <td className="py-1 text-left font-sans"><span className="font-semibold">{g.call}</span> <span className="text-[hsl(var(--muted-foreground))]">{['cheapest fifth', 'second fifth', 'middle fifth', 'fourth fifth', 'dearest fifth'][g.k]}</span></td>
                      <td>{g.n}</td>
                      <td className="font-semibold" style={{ color: g.avg == null ? undefined : g.avg > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(g.avg, ' pts')}</td>
                      <td>{g.n ? `${g.beat} of ${g.n}` : '—'}</td>
                      <td>{fmt(g.beta, 2)}</td><td>{g.volPct == null ? '—' : `${fmt(g.volPct, 0)}%`}</td>
                    </tr>))}</tbody>
                </table>
                <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{qt.ordered === null ? 'Too few stocks to judge the order.' : qt.ordered ? 'Each cheaper group did better than the next: the ranking is in order.' : 'The groups are not in a clean order.'} Averages are per start date, then across dates.</p></div>
              </div>
            </div>

            {(() => {
              const cheap = qt.groups[0], dear = qt.groups[4];
              const ls = qt.spread, lsNet = ls == null ? null : ls - 2 * drag;
              const riskier = cheap.beta != null && dear.beta != null ? cheap.beta - dear.beta : null;
              const byPeriod = (['Earlier', 'Later'] as const).map((pp) => ({ pp, t: rankTest(bySample.filter((r) => periodOf(r.asOf) === pp), 'gap', bench, neutral, view), q: quintileTest(bySample.filter((r) => periodOf(r.asOf) === pp), bench, view) }));
              const perDate = rankTest(bySample, 'gap', bench, neutral, view).per;
              const qPer = new Map(quintileTest(bySample, bench, view).per.map((x) => [x.date, x.spread]));
              const spyOn = (d: string) => mean(bySample.filter((r) => r.asOf === d && usable(r)).map((r) => r.outcome!.benchmarkAnnualizedPct!).filter((x) => Number.isFinite(x)));
              return (
                <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3.5" data-testid="backtest-robust">
                  <div className="text-sm font-semibold">Does it hold up? Risk, trading costs and time</div>
                  <div className="text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Version 3 portfolios: buy the cheapest fifth, or buy the cheapest fifth and bet against the dearest fifth. Trading cost: {fmt(costPct, 2)}% per trade, one buy and one sell per {view}-year holding period ({fmt(drag, 2)} pts a year per side).</div>
                  <div className="mt-2 grid gap-4 lg:grid-cols-2">
                    <div className="overflow-x-auto"><table className="w-full min-w-[440px] font-data text-[11px] tabular-nums">
                      <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Portfolio, vs {bench === 'sector' ? 'sector fund' : bench === 'risk' ? 'risk-adjusted S&P 500' : 'S&P 500'}</th><th className="pl-3 font-normal">Before costs</th><th className="pl-3 font-normal">After costs</th><th className="pl-3 font-normal">Varied by</th><th className="pl-3 font-normal">Return ÷ variation</th></tr></thead>
                      <tbody>
                        <tr className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left font-sans font-semibold">Buy the cheapest fifth</td><td>{signed(cheap.avg, ' pts')}</td><td className="font-semibold" style={{ color: cheap.avg == null ? undefined : cheap.avg - drag > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(cheap.avg == null ? null : cheap.avg - drag, ' pts')}</td><td>—</td><td>—</td></tr>
                        <tr className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left font-sans font-semibold">Cheapest minus dearest fifth</td><td>{signed(ls, ' pts')}</td><td className="font-semibold" style={{ color: lsNet == null ? undefined : lsNet > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(lsNet, ' pts')}</td><td>{qt.spreadSd == null ? '—' : `±${fmt(qt.spreadSd)} pts`}</td><td>{lsNet != null && qt.spreadSd ? fmt(lsNet / qt.spreadSd, 2) : '—'}</td></tr>
                      </tbody>
                    </table>
                    <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Points a year. "Varied by" is how much the long-short result moved from one start date to the next (standard deviation); Return ÷ variation is higher when the result is both large and steady; with few dates it is a rough guide. The cost is an assumption you can change above; large companies usually cost less to trade, small ones more.</p></div>
                    <div className="text-xs leading-5">
                      <div className="font-semibold">Did cheap stocks win just by taking more risk?</div>
                      <div className="text-[hsl(var(--muted-foreground))]">{riskier == null ? 'No risk measures in these results yet (they are recorded from this version on).' : `Cheapest fifth: beta ${fmt(cheap.beta, 2)}, volatility ${fmt(cheap.volPct, 0)}%. Dearest fifth: beta ${fmt(dear.beta, 2)}, volatility ${fmt(dear.volPct, 0)}%. ${riskier > 0.15 ? 'The cheap stocks moved more with the market, so part of their return may be pay for risk: choose "S&P 500, risk-adjusted" above to see whether the edge survives.' : riskier < -0.15 ? 'The cheap stocks moved less with the market, so the edge is not explained by extra market risk.' : 'Cheap and expensive stocks carried similar market risk.'}`}</div>
                      <div className="mt-2 font-semibold">Did it work in both halves of the period?</div>
                       <div className="text-[hsl(var(--muted-foreground))]">{byPeriod.map(({ pp, t, q }) => `${pp} dates: rank correlation ${fmt(t.meanIc, 2)}${t.pLuck != null && t.dates >= 3 ? ` (ref p ${chance(t.pLuck)})` : ''}, cheapest minus dearest ${signed(q.spread, ' pts')}`).join('. ')}. This is an exploratory time split; overlapping holding-period outcomes are not purged between halves.</div>
                    </div>
                  </div>
                  <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] font-data text-[11px] tabular-nums">
                    <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Start date</th><th className="text-left font-normal">Half</th><th className="font-normal">S&amp;P 500, a year</th><th className="font-normal">Model rank correlation</th><th className="font-normal">Cheapest minus dearest fifth</th></tr></thead>
                    <tbody>{allDates.map((d) => { const x = perDate.find((p) => p.date === d); const sp = qPer.get(d) ?? null; return (
                      <tr key={d} className="border-t border-[hsl(var(--card-border))] text-right">
                        <td className="py-1 text-left">{d}</td><td className="text-left font-sans">{periodOf(d)}</td><td>{signed(spyOn(d))}</td>
                        <td className="font-semibold" style={{ color: x?.ic == null ? undefined : x.ic > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{x?.ic == null ? '—' : fmt(x.ic, 2)}</td>
                        <td>{signed(sp, ' pts')}</td>
                      </tr>); })}</tbody>
                  </table>
                  <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">One row per start date, so you can see whether the model worked in strong and weak markets alike, or only in some years. Dates without a finished {view}-year result show dashes.</p></div>
                </div>
              );
            })()}
          </div>

          {failed.length > 0 && (() => {
            const why = new Map<string, number>();
            for (const r of failed) { const k = (r.error ?? (r.outcome?.complete === false ? 'Holding period not finished yet' : 'No return data')).replace(/https?:\/\/\S+/g, '').slice(0, 120); why.set(k, (why.get(k) ?? 0) + 1); }
            return (
              <div className="mx-5 mt-3 rounded-md border px-3 py-2 text-[11px] leading-4 sm:mx-7" style={{ borderColor: failed.length > rows.length / 4 ? 'hsl(var(--destructive))' : 'hsl(var(--card-border))' }} data-testid="backtest-failures">
                <span className="font-semibold">{failed.length} of {rows.length} valuations have no {view === PRIMARY_HORIZON ? '' : `${view}-year `}result{failed.length > rows.length / 4 ? ': too many for the answer to mean much' : ''}.</span>
                {[...why].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => <div key={k}>{n} × {k}</div>)}
              </div>
            );
          })()}

          <p className="px-5 pt-3 text-[11px] leading-4 text-[hsl(var(--muted-foreground))] sm:px-7">
            Keep in mind: the company list is chosen today, so companies that later failed or were taken over are missing, which flatters every method. Returns are before trading costs and taxes. Past results do not guarantee future ones.
          </p>

          {/* ---------------- details */}
          <details className="mx-5 mt-3 rounded-lg border border-[hsl(var(--card-border))] sm:mx-7" data-testid="backtest-details">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Detailed tables (for analysts)</summary>
            <div className="pb-2">
              <div className="px-4 pt-1" data-testid="backtest-ranking">
                <div className="flex flex-wrap items-center justify-between gap-2"><div className="section-label">Ranking test: does a cheaper rating lead to better returns?</div>
                  <label className="flex items-center gap-1.5 text-xs" data-report-exclude><input type="checkbox" checked={neutral} onChange={(e) => setNeutral(e.target.checked)} /> Rank within business type</label></div>
                <div className="overflow-x-auto"><table className="mt-1 w-full min-w-[640px] font-data text-[11px] tabular-nums">
                   <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Method</th><th className="font-normal">Stock-dates</th><th className="font-normal">Rank correlation</th><th className="font-normal">t / reference p</th><th className="font-normal">Dates positive</th><th className="font-normal">Cheapest fifth − dearest fifth, a year</th><th className="font-normal">Same stocks: model / this</th></tr></thead>
                  <tbody>
                    {([['gap', 'Model: value ÷ price'], ['expected', `Model: expected return over ${view} yr vs market`], ['mismatch', 'Peer comparison: revenue multiple vs margin and growth'], ['combined', 'Model and peer comparison combined'], ['earnYield', 'Simple rule: low P/E'], ['ebitYield', 'Simple rule: low EV/EBIT'], ['quality', 'Simple rule: high return on capital']] as [Signal, string][]).map(([k, label]) => { const t = rankTest(inSample, k, bench, neutral, view); return (
                      <tr key={k} className="border-t border-[hsl(var(--card-border))] text-right">
                        <td className="py-1 text-left font-sans">{label}</td><td>{t.obs}</td>
                        <td className="font-semibold" style={{ color: t.meanIc == null ? undefined : t.meanIc > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{t.meanIc == null ? '—' : fmt(t.meanIc, 2)}</td>
                        <td className="font-semibold">{t.tIc == null ? '—' : `${fmt(t.tIc, 1)}${t.pLuck != null ? ` (${chance(t.pLuck)})` : ''}`}</td><td>{t.dates ? `${t.positiveDates} of ${t.dates}` : '—'}</td><td>{signed(t.spread, ' pts')}</td>
                        <td>{!['mismatch', 'earnYield', 'ebitYield', 'quality'].includes(k) ? '—' : (() => { const a = rankTest(inSample, 'gap', bench, neutral, view, k), b = rankTest(inSample, k, bench, neutral, view, 'gap'); return a.meanIc == null || b.meanIc == null ? '—' : `${fmt(a.meanIc, 2)} / ${fmt(b.meanIc, 2)} (${b.obs})`; })()}</td>
                      </tr>); })}
                  </tbody>
                </table></div>
                 <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Rank correlation: +1 means the ranking matched returns perfectly, 0 means no link. The last column compares the model and each method on only the stocks both could rank. The approximate t-reference p-value is conditional on a no-association null and test assumptions; it is not the probability that a model is lucky, skilled, or profitable. The test uses one value per start date with a Newey–West adjustment when holding periods overlap. Peer comparison needs at least 5 peers and is left out for banks, insurers, REITs and pre-revenue companies.</p>
              </div>

              {fa.length > 0 && (
                <div className="px-4 pt-3" data-testid="backtest-forecasts">
                  <div className="section-label">Forecast accuracy: did the businesses do what the valuation assumed?</div>
                  <div className="overflow-x-auto"><table className="mt-1 w-full min-w-[1060px] font-data text-[11px] tabular-nums">
                    <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Group</th><th className="font-normal">Companies</th><th className="font-normal">Revenue: actual vs forecast (median)</th><th className="font-normal">Typical revenue miss: model / no-change</th><th className="font-normal">Below forecast</th><th className="font-normal">Margin: actual − forecast (median)</th><th className="font-normal">Typical margin miss: model / no-change</th><th className="font-normal">Operating income error / starting revenue</th><th className="font-normal">Typical earnings miss: model / no-change</th></tr></thead>
                    <tbody>{fa.map((g) => (
                      <tr key={g.label} className="border-t border-[hsl(var(--card-border))] text-right">
                        <td className="py-1 text-left font-sans">{g.label}</td><td>{g.n}</td>
                        <td className="font-semibold" style={{ color: g.revBias == null ? undefined : Math.abs(g.revBias) < 0.03 ? undefined : g.revBias < 0 ? 'hsl(var(--destructive))' : 'hsl(145 47% 34%)' }}>{signed(g.revBias == null ? null : g.revBias * 100)}</td>
                        <td>{fmt((g.revMae ?? NaN) * 100, 0)}% / {fmt((g.revNaiveMae ?? NaN) * 100, 0)}%</td>
                        <td>{g.below} of {g.n}</td>
                        <td className="font-semibold" style={{ color: g.marginBias == null ? undefined : Math.abs(g.marginBias) < 1 ? undefined : g.marginBias < 0 ? 'hsl(var(--destructive))' : 'hsl(145 47% 34%)' }}>{g.mN ? signed(g.marginBias, ' pts') : '—'}</td>
                        <td>{g.mN ? `${fmt(g.marginMae, 1)} / ${fmt(g.marginNaiveMae, 1)} pts` : '—'}</td>
                        <td className="font-semibold" style={{ color: g.operatingIncomeBias == null ? undefined : g.operatingIncomeBias < 0 ? 'hsl(var(--destructive))' : 'hsl(145 47% 34%)' }}>{g.eN ? signed(g.operatingIncomeBias == null ? null : g.operatingIncomeBias * 100, '%') : '—'}</td>
                        <td>{g.eN ? `${fmt((g.operatingIncomeMae ?? NaN) * 100, 1)}% / ${fmt((g.operatingIncomeNaiveMae ?? NaN) * 100, 1)}%` : '—'}</td>
                      </tr>))}</tbody>
                  </table></div>
                  <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Revenue and operating margin forecasts are compared with later filings and a no-change baseline. Operating income is derived as revenue × margin and its error is scaled by starting revenue. Negative means the business earned less than forecast. Not available for banks, insurers, REITs and pre-revenue companies.</p>
                </div>
              )}

              <div className="px-4 pt-3" data-testid="backtest-checks">
                <div className="section-label">Quality checks one at a time: did passing a check help?</div>
                <div className="overflow-x-auto"><table className="mt-1 w-full min-w-[700px] font-data text-[11px] tabular-nums">
                   <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Check</th><th className="font-normal">Cheapest 40%: pass / fail</th><th className="font-normal">Pass minus fail, a year</th><th className="font-normal">Approx. reference p</th><th className="font-normal">All stocks: pass minus fail</th><th className="font-normal">Approx. reference p</th></tr></thead>
                  <tbody>{checks.map((c) => (
                    <tr key={c.key} className="border-t border-[hsl(var(--card-border))] text-right">
                      <td className="py-1 text-left font-sans">{c.label}</td>
                      <td>{c.cheap.nPass} / {c.cheap.nFail}</td>
                      <td className="font-semibold" style={{ color: c.cheap.diff == null ? undefined : c.cheap.diff > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(c.cheap.diff, ' pts')}</td>
                      <td>{c.cheap.pLuck == null || c.cheap.dates < 3 ? '—' : chance(c.cheap.pLuck)}</td>
                      <td className="font-semibold" style={{ color: c.all.diff == null ? undefined : c.all.diff > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{signed(c.all.diff, ' pts')}</td>
                      <td>{c.all.pLuck == null || c.all.dates < 3 ? '—' : chance(c.all.pLuck)}</td>
                    </tr>))}</tbody>
                </table></div>
                <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">For each check, stocks that passed are compared with stocks that failed on the same start date, among the cheapest 40% by valuation (where version 2 uses the checks to block buys) and among all stocks. Green means passing went with better returns. A check that is red or near zero among cheap stocks is costing version 2 good buys. Needs at least 2 passes and 2 fails on a date; recorded from this version on.</p>
              </div>

              <div className="grid gap-3 px-4 py-3 lg:grid-cols-2" data-testid="backtest-summary">
                <VersionBlock title="Version 1: valuation only (control)" note="The call from the value range alone, unchanged." s={s1} />
                <VersionBlock title="Version 2: valuation + quality and deterioration checks" note="A buy needs: price below the buy level, at most one failed quality check, returns above the cost of capital, and no deterioration in margins or revenue." s={s2} />
              </div>

              <div className="grid gap-4 px-4 pb-2 lg:grid-cols-3">
                <div>
                  <div className="section-label">By start date (version 2)</div>
                  <table className="mt-1 w-full font-data text-[11px] tabular-nums"><thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Start</th><th className="font-normal">Buys</th><th className="font-normal">Sells</th><th className="font-normal">Gap</th></tr></thead>
                    <tbody>{s2.byDate.map((d) => (<tr key={d.date} className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left">{d.date}</td><td>{d.posN ? `${signed(d.pos, '')} (${d.posN})` : '—'}</td><td>{d.negN ? `${signed(d.neg, '')} (${d.negN})` : '—'}</td><td className="font-semibold">{signed(d.spread, '')}</td></tr>))}</tbody></table>
                  <p className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Points a year vs the benchmark.</p>
                </div>
                <div>
                  <div className="section-label">By confidence (version 2)</div>
                  <table className="mt-1 w-full font-data text-[11px] tabular-nums"><thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Confidence</th><th className="font-normal">Calls</th><th className="font-normal">Right</th></tr></thead>
                    <tbody>{s2.byConfidence.map((c) => (<tr key={c.level} className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left">{c.level}</td><td>{c.count}</td><td>{pct(c.hit)}</td></tr>))}</tbody></table>
                </div>
                <div>
                  <div className="section-label">By business type (version 2)</div>
                  <table className="mt-1 w-full font-data text-[11px] tabular-nums"><thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Type</th><th className="font-normal">Calls</th><th className="font-normal">Right</th></tr></thead>
                    <tbody>{s2.byType.map((c) => (<tr key={c.type} className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left font-sans">{c.type}</td><td>{c.count}</td><td>{pct(c.hit)}</td></tr>))}</tbody></table>
                </div>
              </div>
              <p className="px-4 pb-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Version 2 thresholds were set before this test; change them only on the development half and judge on the validation half once.</p>
            </div>
          </details>

          <details className="mx-5 my-3 rounded-lg border border-[hsl(var(--card-border))] sm:mx-7">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Every valuation ({inSample.length}{sample !== 'All' ? `, ${sample.toLowerCase()} half` : ''})</summary>
            <div className="overflow-x-auto px-4 pb-3">
              <table className="w-full min-w-[1080px] font-data text-[10px] tabular-nums" data-testid="backtest-table">
                <thead className="text-[hsl(var(--muted-foreground))]">
                  <tr className="text-right">
                    <th className="py-1 text-left font-normal">Company</th><th className="text-left font-normal">Start</th><th className="pl-2 text-left font-normal">V1 call</th><th className="pl-2 text-left font-normal">V2 call</th><th className="pl-2 text-left font-normal">Quality</th>
                    <th className="font-normal">Price then</th><th className="font-normal">Base value</th><th className="font-normal">Stock total</th><th className="font-normal">S&amp;P total</th><th className="font-normal">Stock / yr</th><th className="font-normal">Bench / yr</th><th className="font-normal">Vs bench</th><th className="font-normal" />
                  </tr>
                </thead>
                <tbody>
                  {inSample.map((r) => {
                    const ex = exOf(r, bench);
                    const d2 = dir(bucketFor(r, 'v2'));
                    const right = ex !== null ? (d2 === 'positive' ? ex > 0 : d2 === 'negative' ? ex < 0 : null) : null;
                    const benchYr = bench === 'sector' && r.outcome?.sector?.annualizedPct != null ? r.outcome.sector.annualizedPct : r.outcome?.benchmarkAnnualizedPct;
                    return (
                      <tr key={`${r.symbol}@${r.asOf}`} className="border-t border-[hsl(var(--card-border))] text-right align-top">
                        <td className="py-1 text-left font-sans"><span className="font-semibold">{r.symbol}</span> <span className="text-[hsl(var(--muted-foreground))]">{r.businessType}</span></td>
                        <td className="text-left">{r.asOf}</td>
                        <td className="pl-2 text-left font-sans">{bucketFor(r, 'v1')}</td>
                        <td className="pl-2 text-left font-sans"><span className="font-semibold">{bucketFor(r, 'v2')}</span>{r.changed && <div className="text-[9px] text-[hsl(var(--muted-foreground))]">{r.changed}</div>}{r.error && <div className="text-[9px] text-[hsl(var(--destructive))]">{r.error}</div>}</td>
                        <td className="pl-2 text-left font-sans">{r.quality ?? '—'}</td>
                        <td>{money(r.priceThen)}</td><td>{money(r.base)}</td>
                        <td>{signed(r.outcome?.returnPct)}</td><td>{signed(r.outcome?.benchmarkReturnPct)}</td>
                        <td>{signed(r.outcome?.annualizedPct)}{r.outcome?.complete === false && <div className="text-[9px] text-[hsl(var(--muted-foreground))]">partial</div>}</td>
                        <td>{signed(benchYr)}{bench === 'sector' && r.outcome?.sector && <div className="text-[9px] text-[hsl(var(--muted-foreground))]">{r.outcome.sector.symbol}</div>}</td>
                        <td className="font-semibold" style={{ color: right === true ? 'hsl(145 47% 34%)' : right === false ? 'hsl(var(--destructive))' : undefined }}>{signed(ex, ' pts')}</td>
                        <td className="pl-2" data-report-exclude><button type="button" onClick={() => onOpen(r.symbol, r.asOf)} disabled={running} className="text-[hsl(var(--accent))] disabled:opacity-40">Open</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>

          <details className="mx-5 mb-4 rounded-lg border border-[hsl(var(--card-border))] text-xs leading-5 sm:mx-7">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">What the terms mean</summary>
            <dl className="grid gap-x-4 gap-y-1.5 px-4 pb-3 sm:grid-cols-[180px_1fr]">
              <dt className="font-semibold">Points a year (pts)</dt><dd className="text-[hsl(var(--muted-foreground))]">How much a stock's yearly return beat (+) or trailed (−) the benchmark. +3 pts means 3 percentage points a year better.</dd>
              <dt className="font-semibold">t-statistic / reference p-value</dt><dd className="text-[hsl(var(--muted-foreground))]">A descriptive test statistic and approximate probability under a specified no-association reference. It is conditional on the test assumptions; it is not the probability the model is lucky, skilled, or profitable.</dd>
              <dt className="font-semibold">Holding period</dt><dd className="text-[hsl(var(--muted-foreground))]">How long after the start date returns are measured. 3 years is the main test; 1 and 5 years are shown for comparison.</dd>
              <dt className="font-semibold">Simple rules</dt><dd className="text-[hsl(var(--muted-foreground))]">Low P/E: cheap compared with profits. Low EV/EBIT: cheap compared with operating profit, counting debt. High return on capital: the most profitable businesses. If one of these does as well, the model adds little.</dd>
              <dt className="font-semibold">Beta and risk-adjusted</dt><dd className="text-[hsl(var(--muted-foreground))]">Beta is how much a stock moved with the market over the holding period (1 = in step, above 1 = more). Risk-adjusted compares each stock with what its beta alone would have earned, so a signal that only picks riskier stocks gets no credit.</dd>
              <dt className="font-semibold">Trading cost</dt><dd className="text-[hsl(var(--muted-foreground))]">An assumed cost per buy or sell, including the bid-ask spread. Charged on the portfolio results, once in and once out per holding period.</dd>
              <dt className="font-semibold">Earlier / later dates</dt><dd className="text-[hsl(var(--muted-foreground))]">The run's start dates split in two. This is exploratory, not an independent time test: overlapping holding-period outcomes are not purged between halves.</dd>
              <dt className="font-semibold">Version 1 / Version 2</dt><dd className="text-[hsl(var(--muted-foreground))]">Version 1 is the call from the valuation alone. Version 2 adds quality and deterioration checks before keeping a Buy.</dd>
              <dt className="font-semibold">Development / Validation half</dt><dd className="text-[hsl(var(--muted-foreground))]">The companies are split into two fixed halves. This is an exploratory company holdout, not a substitute for a predeclared, purged chronological test.</dd>
            </dl>
          </details>
        </>
      )}
    </div>
  );
}
