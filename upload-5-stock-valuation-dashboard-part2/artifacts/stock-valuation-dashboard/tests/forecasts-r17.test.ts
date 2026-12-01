// R17: near-term forecasts — the model path for years 1–3, consensus selection and your own forecast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDcf, dcfDefaults, monteCarloDcf, monteCarloSpreads, revenueAfterPath, type NearTerm } from '../src/lib/valuation-engine';
import { consensusPath, nearTermFor, MIN_ANALYSTS, type EstimatesResult, type ManualForecast } from '../src/lib/forecasts';
import { proposeAssumptions } from '../src/lib/assumptions';

const near = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const base = { price: 50, revenueB: 100, sharesB: 4, cashB: 10, debtB: 20, years: 8, growthPct: 12, exitMultiple: 2 };
const form = { ...dcfDefaults, riskFreePct: '4.5', erpPct: '4.5', beta: '1.1', taxPct: '22', marginNowPct: '18', marginTargetPct: '22', salesToCapital: '1.8', stableGrowthPct: '2.5', stableRocPct: '12' };
const path: NearTerm = { growth: [0.12, 0.09, 0.07], margin: [0.19, 0.2, null], source: 'consensus' };

test('years 1–3 follow the near-term forecast, then growth fades to the long-run rate', () => {
  const r = runDcf({ ...base, nearTerm: path }, form);
  assert.equal(r.nearTermYears, 3);
  assert.equal(r.nearTermMarginYears, 2, 'a blank margin ends the explicit margins');
  near(r.rows[0].growth, 0.12); near(r.rows[1].growth, 0.09); near(r.rows[2].growth, 0.07);
  near(r.rows[0].margin, 0.19); near(r.rows[1].margin, 0.2);
  // After the explicit years growth moves in a straight line from 7% towards 2.5%.
  for (let i = 3; i < r.rows.length; i += 1) near(r.rows[i].growth, 0.07 + (0.025 - 0.07) * ((i + 1 - 3) / (8 - 3 + 1)));
  // Margins move from the last explicit margin to the target by the end of the forecast.
  near(r.rows[7].margin, 0.22);
  assert.ok(r.rows[2].margin > 0.2 && r.rows[2].margin < 0.22);
  assert.deepEqual(r.validationErrors, []);
});

test('without a near-term forecast the model is unchanged', () => {
  const a = runDcf(base, form), b = runDcf({ ...base, nearTerm: null }, form);
  assert.equal(a.perShare, b.perShare);
  assert.equal(a.nearTermYears, 0);
});

test('year-1 growth always equals the input in use; the path keeps its shape and shifts with it', () => {
  const r = runDcf({ ...base, growthPct: 15, nearTerm: path }, form);
  near(r.rows[0].growth, 0.15); near(r.rows[1].growth, 0.12); near(r.rows[2].growth, 0.10);
  const bear = runDcf({ ...base, nearTerm: path }, form, { growthPct: 7 });
  near(bear.rows[0].growth, 0.07); near(bear.rows[1].growth, 0.04);
  const mc = monteCarloDcf({ ...base, nearTerm: path }, form, {}, monteCarloSpreads({ stableRocPct: 12, stableWaccPct: r.stableWacc * 100 }), { runs: 300, seed: 3 });
  assert.ok(mc.valid > 0 && mc.p10 <= mc.p50 && mc.p50 <= mc.p90);
});

test('invalid near-term figures withhold the value', () => {
  assert.ok(Number.isNaN(runDcf({ ...base, nearTerm: { growth: [0.1, -1.5], margin: [null, null], source: 'manual' } }, form).perShare));
  assert.ok(Number.isNaN(runDcf({ ...base, nearTerm: { growth: [0.1], margin: [1.4], source: 'manual' } }, form).perShare));
});

const est = (years: [string, number, number | null, number | null][]): EstimatesResult => ({ available: true, source: 'test', retrievedAt: '2026-10-21T00:00:00Z',
  years: years.map(([d, rev, ebit, n]) => ({ fiscalYearEnd: d, revenueB: rev, revenueLowB: null, revenueHighB: null, ebitB: ebit, ebitdaB: null, netIncomeB: null, eps: null, analystsRevenue: n, analystsEps: null })) });
const history = [{ fy: 2024, end: '2024-12-31', value: 90 }, { fy: 2025, end: '2025-12-31', value: 100 }];

test('consensus starts after the latest annual report and takes up to three consecutive years', () => {
  const c = consensusPath(est([['2025-12-31', 99, 20, 20], ['2026-12-31', 110, 22, 20], ['2027-12-31', 121, 25, 18], ['2028-12-31', 130, null, 9], ['2029-12-31', 140, null, 3]]), history);
  assert.equal(c.usable, true);
  assert.equal(c.rows.length, 3);
  near(c.rows[0].growthPct, 10); near(c.rows[1].growthPct, 10); near(c.rows[2].growthPct, (130 / 121 - 1) * 100);
  near(c.rows[0].ebitMarginPct!, 20);
  assert.equal(c.rows[2].ebitMarginPct, null);
});

test('consensus growth uses current trailing revenue instead of an older annual baseline', () => {
  const annualHistory = [{ fy: 2026, end: '2026-01-25', value: 215.938 }];
  const trailingRevenue = 302.97;
  const fy2027 = 411.878;
  const fy2028 = 691.357;
  const c = consensusPath(est([['2027-01-31', fy2027, null, 53], ['2028-01-31', fy2028, null, 56]]), annualHistory, trailingRevenue);
  assert.equal(c.usable, true);
  if (!c.usable) return;
  near(c.rows[0].growthPct, (fy2027 / trailingRevenue - 1) * 100);
  near(c.rows[1].growthPct, (fy2028 / fy2027 - 1) * 100);
  near(trailingRevenue * (1 + c.rows[0].growthPct / 100), fy2027);
  assert.ok(c.rows[0].growthPct < 40, 'the first year should not compound growth calculated from the older annual base');
});

test('consensus keeps the analyst revenue range for scan explanations', () => {
  const estimates = est([['2026-12-31', 150, null, 12], ['2027-12-31', 180, null, 10]]);
  if (!estimates.available) return;
  estimates.years[0].revenueLowB = 135;
  estimates.years[0].revenueHighB = 165;
  const c = consensusPath(estimates, history);
  assert.equal(c.usable, true);
  if (!c.usable) return;
  assert.equal(c.rows[0].revenueLowB, 135);
  assert.equal(c.rows[0].revenueB, 150);
  assert.equal(c.rows[0].revenueHighB, 165);
  assert.equal(c.rows[0].analysts, 12);
});

test('consensus is refused when thin, broken or implausible', () => {
  assert.match((consensusPath(est([['2026-12-31', 110, null, MIN_ANALYSTS - 1]]), history) as { reason: string }).reason, /analyst/);
  assert.match((consensusPath(est([['2027-12-31', 120, null, 10]]), history) as { reason: string }).reason, /directly after/);
  assert.match((consensusPath(est([['2026-12-31', 400, null, 10]]), history) as { reason: string }).reason, /data error/);
  assert.equal(consensusPath({ available: false, reason: 'No key' }, history).usable, false);
  assert.equal(consensusPath(est([['2026-12-31', 110, null, 10]]), []).usable, false);
});

const manual: ManualForecast = { growthPct: [8, 6, null], marginPct: [21, null, null], note: 'FY26 guidance', savedAt: '2026-10-21T10:00:00Z', anchorEnd: '2025-12-31' };

test('your forecast beats consensus; past dates never get either', () => {
  const c = consensusPath(est([['2026-12-31', 110, 22, 20], ['2027-12-31', 121, 25, 18]]), history);
  const mine = nearTermFor(manual, c, null, '2025-12-31');
  assert.equal(mine.label, 'Your forecast');
  assert.deepEqual(mine.nearTerm!.growth, [0.08, 0.06]);
  assert.deepEqual(mine.nearTerm!.margin, [0.21, null]);
  const cons = nearTermFor(null, c, null);
  assert.equal(cons.label, 'Consensus');
  assert.deepEqual(cons.nearTerm!.margin, [null, null], 'consensus margins are not used by default');
  assert.equal(nearTermFor(manual, c, '2020-01-02', '2025-12-31').nearTerm, null);
  assert.equal(nearTermFor({ ...manual, growthPct: [null, 5, 5] }, { usable: false, reason: 'x', rows: [] }, null, '2025-12-31').label, 'History');
});

test('a saved forecast stops being used once the company reports a newer year', () => {
  const c = consensusPath(est([['2026-12-31', 110, 22, 20], ['2027-12-31', 121, 25, 18]]), history);
  const later = nearTermFor(manual, c, null, '2026-12-31');
  assert.equal(later.label, 'Consensus', 'falls back to consensus, not to last year’s forecast');
  assert.equal(later.stale, true);
  assert.match(later.detail, /out of date/);
  assert.equal(nearTermFor({ ...manual, anchorEnd: undefined }, c, null, '2025-12-31').label, 'Consensus', 'a forecast without its anchor is not used');
  assert.equal(nearTermFor(manual, c, null, null).label, 'Consensus', 'cannot be checked without the latest report');
  assert.equal(nearTermFor(manual, c, null, '2025-12-31').stale, false);
});

test('every consensus year used needs at least two analysts, and the count must be reported', () => {
  assert.match((consensusPath(est([['2026-12-31', 110, null, null]]), history) as { reason: string }).reason, /not reported/);
  const thinLater = consensusPath(est([['2026-12-31', 110, null, 12], ['2027-12-31', 121, null, 1], ['2028-12-31', 130, null, 9]]), history);
  assert.equal(thinLater.usable, true);
  assert.equal(thinLater.rows.length, 1, 'a thin second year ends the path');
  assert.equal(consensusPath(est([['2026-12-31', 110, null, 12], ['2027-12-31', 121, null, null]]), history).rows.length, 1);
});

test('the exit-multiple cross-check follows the same years 1–3 as the cash-flow model', () => {
  const cases: [number, NearTerm][] = [[12, path], [4, { growth: [0.04, 0.09, 0.12], margin: [null, null, null], source: 'consensus' }]];
  for (const [g, p] of cases) {
    const r = runDcf({ ...base, growthPct: g, nearTerm: p }, form);
    const cross = revenueAfterPath(base.revenueB, g / 100, r.gs, base.years, r.holdYears, p);
    near(cross, r.rows.at(-1)!.revenue, 1e-12);
  }
  const plain = runDcf({ ...base, growthPct: 10 }, form);
  near(revenueAfterPath(base.revenueB, 0.1, plain.gs, base.years, plain.holdYears, null), plain.rows.at(-1)!.revenue, 1e-12);
});

test('the growth proposal names its source and keeps the record for comparison', () => {
  const profile = { revenueGrowth1yPct: 11, revenueCagr5yPct: 9, revenueHistory: history, operatingMarginHistory: [], quarterlyOperatingMarginHistory: [], notes: [] } as never;
  const p = proposeAssumptions(profile, null, 'mature' as never, 3, { growthPct: 8.04, source: 'Consensus', basis: 'Analyst consensus revenue for 2026.' });
  const g = p.find((x) => x.key === 'growth')!;
  assert.equal(g.source, 'Consensus');
  assert.equal(g.value, '8');
  assert.match(g.basis, /own record alone gives 10\.0%/);
});
