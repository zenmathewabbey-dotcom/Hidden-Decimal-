// R16: institutional conventions and cross-checks — mid-year timing, the WACC × growth table, trading comparables,
// the football field and the model-vs-market calibration check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runDcf, dcfDefaults, waccGrowthGrid, sumOfParts } from '../src/lib/valuation-engine';
import { peerMultipleValues, footballFieldRows, quantileSorted, MIN_PEERS } from '../src/lib/comps';
import FootballField, { fieldDomain } from '../src/components/football-field';
import { marketCalibration, provisionalSignal, scanReviewReason, type ScanRow } from '../src/components/scanner-panel';
import type { MarketContext, PeerRow } from '../src/lib/assumptions';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const base = { price: 50, revenueB: 100, sharesB: 4, cashB: 10, debtB: 20, years: 8, growthPct: 9, exitMultiple: 2 };
const form = { ...dcfDefaults, riskFreePct: '4.5', erpPct: '4.5', beta: '1.1', taxPct: '22', marginNowPct: '18', marginTargetPct: '22', salesToCapital: '1.8', stableGrowthPct: '2.5', stableRocPct: '12' };

test('mid-year is the default and discounts every explicit flow half a year less', () => {
  const mid = runDcf(base, form);
  const end = runDcf(base, { ...form, discounting: 'end-year' });
  assert.equal(mid.midYear, true);
  assert.equal(end.midYear, false);
  for (let i = 0; i < mid.rows.length; i += 1) {
    near(mid.rows[i].fcff, end.rows[i].fcff);
    near(mid.rows[i].pv, end.rows[i].pv * Math.sqrt(1 + mid.waccByYear[i]));
  }
  near(mid.terminalValue, end.terminalValue * Math.sqrt(1 + mid.stableWacc));
  assert.ok(mid.perShare > end.perShare, 'cash received sooner is worth more');
});

test('provisional signals appear only for finite borderline no-calls', () => {
  const baseRow = { ticker: 'TST', name: 'Test', businessType: 'Mature', floatB: 1, value: 100, price: 25, gap: 3, buyBelow: null, call: 'No value', overallCall: 'No call', lean: null, confidence: 'Low', dataGrade: 'A', error: null, valuationIssues: [{ code: 'EXTREME_GAP', message: 'Extreme gap' }] } satisfies ScanRow;
  assert.equal(provisionalSignal(baseRow), 'Buy');
  assert.equal(provisionalSignal({ ...baseRow, dataGrade: 'C', value: 10, price: 8, gap: 0.25, valuationIssues: [] }), 'Hold');
  assert.equal(provisionalSignal({ ...baseRow, valuationIssues: [{ code: 'MODEL_INPUTS_REQUIRED', message: 'Missing inputs' }] }), null);
  assert.equal(provisionalSignal({ ...baseRow, dataGrade: 'D' }), null);
  assert.equal(provisionalSignal({ ...baseRow, valuationIssues: [] }), null);
  assert.match(scanReviewReason({ ...baseRow, dataGrade: 'C', value: 10, price: 8, gap: 0.25, valuationIssues: [] }), /grade C/);
});

test('a dated exit-multiple sale is not shifted by the mid-year convention', () => {
  const f = { ...form, terminalMultipleWeightPct: '100', terminalExitEbitda: '10' };
  const b = { ...base, depreciationPctRevenue: 3 };
  near(runDcf(b, f).terminalValue, runDcf(b, { ...f, discounting: 'end-year' }).terminalValue);
});

test('sum of the parts keeps the same timing as the consolidated model', () => {
  for (const discounting of ['mid-year', 'end-year'] as const) {
    const f = { ...form, discounting };
    const one = sumOfParts(base, f, {}, [{ key: 'a', name: 'All', revenueB: base.revenueB, growthPct: base.growthPct, marginNowPct: 18, marginTargetPct: 22 }], 0);
    near(one.perShare, runDcf(base, f).perShare, 1e-9);
  }
});

test('the WACC × growth table is centred on the model in use and moves the right way', () => {
  const g = waccGrowthGrid(base, form);
  assert.equal(g.cells.length, 5);
  assert.equal(g.cells[0].length, 5);
  near(g.cells[2][2], runDcf(base, form).perShare);
  // Higher cost of capital, lower value; higher perpetual growth (with returns above cost), higher value.
  for (const row of g.cells) for (let j = 1; j < row.length; j += 1) assert.ok(row[j] < row[j - 1]);
  for (let i = 1; i < g.cells.length; i += 1) assert.ok(g.cells[i][2] > g.cells[i - 1][2]);
});

const peer = (symbol: string, evRevenue: number | null, operatingMarginPct: number | null): PeerRow =>
  ({ symbol, name: symbol, revenueB: 10, revenueGrowth3yPct: null, operatingMarginPct, evRevenue, beta: null });
const market = (peers: PeerRow[]): MarketContext => ({ symbol: 'TEST', sic: null, sicDescription: null, period: 'CY2025', beta: null, peerSource: 'industry', peers,
  summary: { evRevenue: { p25: null, median: null, p75: null, count: 0 }, operatingMarginPct: { p25: null, median: null, p75: null, count: 0 }, revenueGrowth3yPct: { p25: null, median: null, p75: null, count: 0 }, beta: { p25: null, median: null, p75: null, count: 0 } },
  segments: null, notes: [] });

test('peer multiples bridge to value per share with the same cash, debt and claims', () => {
  // EV/EBIT multiples: 2/0.2 = 10, 3/0.2 = 15, 4/0.2 = 20, 6/0.2 = 30.
  const m = market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20), peer('D', 6, 20), peer('LOSS', 5, -4), peer('NONE', null, 10)]);
  const x = { market: m, revenueB: 100, operatingMarginPct: 15, cashB: 10, debtB: 30, otherClaimsB: 5, sharesB: 5 };
  const r = peerMultipleValues(x);
  const ebit = r.methods.find((k) => k.key === 'evEbit')!;
  assert.equal(ebit.peers, 4, 'loss-making and incomplete peers are left out');
  near(ebit.multiple.median, 17.5);
  near(ebit.value.median, (17.5 * 15 + 10 - 30 - 5) / 5);
  near(ebit.multiple.p25, quantileSorted([10, 15, 20, 30], 0.25));
  const rev = r.methods.find((k) => k.key === 'evRevenue')!;
  assert.equal(rev.peers, 5);
  near(rev.value.median, (4 * 100 + 10 - 30 - 5) / 5);
});

test('comparables are withheld rather than guessed', () => {
  const few = market([peer('A', 2, 20), peer('B', 3, 20)]);
  assert.ok(MIN_PEERS >= 3);
  assert.equal(peerMultipleValues({ market: few, revenueB: 100, operatingMarginPct: 15, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 }).methods.length, 0);
  const loss = peerMultipleValues({ market: market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20)]), revenueB: 100, operatingMarginPct: -3, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 });
  assert.ok(!loss.methods.some((k) => k.key === 'evEbit'), 'no EV/EBIT for a company with no operating profit');
  assert.equal(peerMultipleValues({ market: few, revenueB: 100, operatingMarginPct: 15, cashB: NaN, debtB: 0, otherClaimsB: 0, sharesB: 1 }).methods.length, 0);
  assert.equal(peerMultipleValues({ market: null, revenueB: 100, operatingMarginPct: 15, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 }).methods.length, 0);
});

test('football field: complete ranges only, price line and a bounded axis', () => {
  const comps = peerMultipleValues({ market: market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20)]), revenueB: 100, operatingMarginPct: 15, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 10 }).methods;
  const rows = footballFieldRows({ low: 40, base: 55, high: 70 }, comps);
  assert.equal(rows[0].key, 'dcf');
  assert.equal(rows.length, 3);
  assert.equal(footballFieldRows({ low: NaN, base: 55, high: 70 }, []).length, 0);
  const [lo, hi] = fieldDomain(rows, 50);
  assert.ok(lo >= 0 && hi <= 200 && hi > 70);
  const html = renderToStaticMarkup(createElement(FootballField, { rows, price: 50, notes: ['note'] }));
  assert.match(html, /Cash-flow model/);
  assert.match(html, /today&#x27;s price, \$50\.00/);
});

const row = (v: number | null, p: number | null, grade = 'A'): ScanRow => ({ ticker: 'X', name: 'X', businessType: '', floatB: null, price: p, value: v, gap: v != null && p ? v / p - 1 : null, buyBelow: null, call: 'Hold', lean: null, confidence: null, dataGrade: grade, error: null });

test('model-vs-market check: median value ÷ price over verified companies only', () => {
  assert.equal(marketCalibration(Array.from({ length: 19 }, () => row(50, 100))), null, 'needs at least 20 companies');
  const rows = [...Array.from({ length: 20 }, (_, i) => row(40 + i, 100)), row(500, 100, 'C'), row(null, 100), row(80, null)];
  const c = marketCalibration(rows)!;
  assert.equal(c.n, 20);
  near(c.median, 0.495);
  assert.equal(c.aboveOne, 0);
});
