// Version 5.16: yield-curve discounting, the Monte Carlo range of outcomes and asset-heavy inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runDcf, dcfDefaults, curveYieldAt, monteCarloDcf, monteCarloSpreads, SECTOR_EXIT_EBITDA, terminalSectorFor, sumOfParts, recourseSplit } from '../src/lib/valuation-engine';

const base = { depreciationPctRevenue: 0, price: 336.91, revenueB: 445.9, sharesB: 12.31, cashB: 254.3, debtB: 128, years: 7, growthPct: 16.1, exitMultiple: 9 };
const form = { ...dcfDefaults, riskFreePct: '5.09', erpPct: '4.23', beta: '1.12', preTaxDebtPct: '6.9', taxPct: '15.7', marginNowPct: '32.2', marginTargetPct: '31.5', salesToCapital: '0.65', salesToCapitalTarget: '1.35', stableGrowthPct: '3', stableRocPct: '18.7', yearsToTargetMargin: '', marginPath: 'linear' as const };
const o = { stableRocPct: 18.7, holdYears: 1 };
const upward = [{ years: 1, pct: 4.4 }, { years: 2, pct: 4.5 }, { years: 5, pct: 4.75 }, { years: 7, pct: 4.9 }, { years: 10, pct: 5.09 }, { years: 30, pct: 5.35 }];

test('yield curve is read by straight-line interpolation, flat beyond its ends', () => {
  assert.equal(curveYieldAt(upward, 1), 4.4);
  assert.ok(Math.abs(curveYieldAt(upward, 6) - 4.825) < 1e-9);
  assert.equal(curveYieldAt(upward, 0.5), 4.4);
  assert.equal(curveYieldAt(upward, 40), 5.35);
});

test('each forecast year is discounted at its own rate; a flat curve changes nothing', () => {
  const flat = runDcf(base, form, o);
  assert.equal(flat.termStructure, false);
  const flatCurve = runDcf({ ...base, rfCurveKind: 'spot', rfCurve: upward.map((p) => ({ ...p, pct: 5.09 })) }, form, o);
  assert.ok(Math.abs(flatCurve.perShare - flat.perShare) < 1e-6, 'a flat curve at the 10-year rate is the old model');
  const curved = runDcf({ ...base, rfCurveKind: 'spot', rfCurve: upward }, form, o);
  assert.equal(curved.termStructure, true);
  assert.ok(curved.waccByYear[0] < curved.waccByYear[6], 'year 1 uses a lower rate than year 7 on an upward curve');
  assert.ok(curved.perShare > flat.perShare, 'lower near-term rates raise the value');
  assert.ok(curved.perShare < flat.perShare * 1.05, 'but only a little');
  // The curve is anchored to the risk-free input: raising it by 1 point raises every year's rate by about 1 point.
  const higher = runDcf({ ...base, rfCurveKind: 'spot', rfCurve: upward }, { ...form, riskFreePct: '6.09' }, o);
  assert.ok(Math.abs((higher.waccByYear[0] - curved.waccByYear[0]) - 0.01 * higher.wE) < 1e-6);
  // A curve with no short end is ignored.
  assert.equal(runDcf({ ...base, rfCurve: [{ years: 10, pct: 5 }, { years: 30, pct: 5.3 }] }, form, o).termStructure, false);
});





// Asset-heavy businesses, terminal blend and non-recourse debt.
const heavy = { ...base, depreciationPctRevenue: 10, depreciableAssetsB: 300 };

test('defaults leave the value unchanged even with depreciation data', () => {
  const plain = runDcf(base, form, o);
  const withData = runDcf(heavy, form, o);
  assert.ok(Math.abs(withData.perShare - plain.perShare) < 1e-9);
  assert.equal(withData.depAdj, 0);
  assert.equal(withData.rows[0].maintenanceCapex, withData.rows[0].depreciation, 'maintenance = depreciation at ratio 1');
});

test('a shorter economic life is accelerated depreciation: lower margins and value', () => {
  // 300 of assets over 4 years = 75 a year = 16.8% of 445.9 revenue, against 10% reported.
  const r = runDcf(heavy, { ...form, economicLifeYears: '4' }, o);
  assert.ok(Math.abs(r.economicDepPct - 75 / 445.9) < 1e-9);
  assert.ok(Math.abs(r.depAdj - (75 / 445.9 - 0.10)) < 1e-9);
  assert.ok(Math.abs(r.rows[0].margin - (runDcf(heavy, form, o).rows[0].margin - r.depAdj)) < 1e-9);
  assert.ok(r.perShare < runDcf(heavy, form, o).perShare);
  // A longer life than the accounts imply works the other way.
  assert.ok(runDcf(heavy, { ...form, economicLifeYears: '40' }, o).perShare > runDcf(heavy, form, o).perShare);
});

test('maintenance capex above depreciation is a cash cost; growth capex is the reinvestment', () => {
  const a = runDcf(heavy, form, o);
  const b = runDcf(heavy, { ...form, maintenanceCapexRatio: '1.2' }, o);
  const extra = 0.2 * 0.10 * b.rows[0].revenue;
  assert.ok(Math.abs((a.rows[0].fcff - b.rows[0].fcff) - extra) < 1e-9);
  assert.ok(Math.abs(b.rows[0].normalizedFcff - (b.rows[0].nopat - extra)) < 1e-9);
  assert.equal(b.rows[0].fcff, b.rows[0].normalizedFcff - b.rows[0].reinvestment);
  assert.equal(runDcf(heavy, { ...form, maintenanceCapexRatio: '0.5' }, o).maintRatio, 1, 'never below depreciation');
});

test('no-growth value equals the full value for a business that does not grow', () => {
  const still = { ...base, growthPct: 0 };
  const f = { ...form, beta: '1', stableGrowthPct: '0', marginNowPct: '30', marginTargetPct: '30' };
  const r = runDcf(still, f, { stableRocPct: 12, holdYears: 0 });
  assert.ok(Math.abs(r.perShare - r.noGrowthPerShare) / r.perShare < 0.01, `${r.perShare} vs ${r.noGrowthPerShare}`);
  assert.ok(runDcf(base, form, o).noGrowthPerShare < runDcf(base, form, o).perShare, 'growth at returns above the cost of capital adds value');
});

test('sector exit multiple: off by default, blended when weighted, sector from capital intensity', () => {
  assert.equal(terminalSectorFor('software', 60), 'ai-infrastructure');
  assert.equal(terminalSectorFor('software', 5), 'software');
  assert.equal(terminalSectorFor('utility', 40), 'utilities');
  assert.equal(terminalSectorFor('consumer', 3), 'default');
  const r0 = runDcf({ ...heavy, sector: 'ai-infrastructure' }, form, o);
  assert.equal(r0.terminalValue, r0.gordonTerminalValue * r0.midYearFactor);
  assert.equal(r0.terminalMultiple, SECTOR_EXIT_EBITDA['ai-infrastructure']);
  const r50 = runDcf({ ...heavy, sector: 'ai-infrastructure' }, { ...form, terminalMultipleWeightPct: '50' }, o);
  assert.ok(Math.abs(r50.terminalValue - (0.5 * r50.gordonTerminalValue * r50.midYearFactor + 0.5 * 8 * r50.ebitdaN)) < 1e-6);
  assert.equal(runDcf(heavy, { ...form, terminalMultipleWeightPct: '50', terminalExitEbitda: '12' }, o).terminalMultiple, 12);
});

test('r9: consolidated non-recourse debt remains a claim on operating assets', () => {
  const plain = runDcf(base, form, o);
  const nr = runDcf({ ...base, nonRecourseDebtB: 100 }, form, o);
  assert.equal(nr.nonRecourseDebtB, 100);
  assert.equal(nr.recourseDebtB, base.debtB - 100);
  assert.ok(Math.abs(nr.equityValue - plain.equityValue) < 1e-9, 'recourse classification cannot create shareholder value');
  assert.ok(Math.abs(nr.perShareBeforeDilution - plain.perShareBeforeDilution) < 1e-9);
  assert.ok(Math.abs(nr.noGrowthPerShare - plain.noGrowthPerShare) < 1e-9);
  assert.equal(nr.operatingValue, plain.operatingValue, 'the operating forecast is unchanged');
  assert.equal(runDcf({ ...base, nonRecourseDebtB: 1e6 }, form, o).nonRecourseDebtB, base.debtB, 'never more than total debt');
  assert.equal(recourseSplit(50, -5), 0);
  assert.equal(recourseSplit(50, null), 0);
  assert.equal(recourseSplit(50, Number.NaN), 0);
});


test('sum of the parts gives each segment its share of the depreciable assets', () => {
  const f4 = { ...form, economicLifeYears: '4' };
  const whole = runDcf(heavy, f4, o);
  const segs = [0.5, 0.3, 0.2].map((w, i) => ({ key: `s${i}`, name: `S${i}`, revenueB: heavy.revenueB * w, growthPct: 16.1, marginNowPct: 32.2, marginTargetPct: 31.5 }));
  const sotp = sumOfParts(heavy, f4, o, segs, 0);
  // Same margins and growth in every segment: the parts should add up to about the whole.
  assert.ok(Math.abs(sotp.operatingValueB / whole.operatingValue - 1) < 0.02, `${sotp.operatingValueB} vs ${whole.operatingValue}`);
});


test('full weight on the exit multiple uses it even when the formula value is not defined', () => {
  const r = runDcf({ ...heavy, sector: 'software' }, { ...form, terminalMultipleWeightPct: '100' }, { ...o, stableRocPct: 0 });
  assert.ok(Number.isFinite(r.terminalValue));
  assert.equal(r.terminalValue, r.exitTerminalValue);
});

import MonteCarloPanel from '../src/components/monte-carlo-panel';

// Range of outcomes (restored in R16 at the owner's request).
test('spreads come from the company record, within bounds, with defaults when there is none', () => {
  const s = monteCarloSpreads({ revenueHistory: [182, 258, 283, 307, 350, 402, 446], marginHistoryPct: [22, 30.6, 26.5, 27.4, 32.1, 32.0, 32.2], s2cHistory: [2.04, 1.8, 1.5, 1.2, 0.9, 0.65], stableRocPct: 18.7, stableWaccPct: 9.2 });
  assert.ok(s.growthSdPts >= 2 && s.growthSdPts <= 8);
  assert.ok(s.marginSdPts >= 1 && s.marginSdPts <= 6);
  assert.ok(s.s2cLogSd >= 0.1 && s.s2cLogSd <= 0.6);
  assert.ok(Math.abs(s.rocSdPts - 4.75) < 1e-9, 'half the 9.5-point premium');
  const none = monteCarloSpreads({ stableRocPct: 9.2, stableWaccPct: 9.2 });
  assert.deepEqual(none, { growthSdPts: 4, marginSdPts: 3, s2cLogSd: 0.3, rocSdPts: 1, stableGrowthSdPts: 0.5, waccSdPts: 0.5, exitMultipleLogSd: 0.25 });
});

test('Monte Carlo: 10,000 runs, ordered percentiles around the point value, same answer every time', () => {
  const spreads = monteCarloSpreads({ stableRocPct: 18.7, stableWaccPct: 9.2 });
  const a = monteCarloDcf(base, form, o, spreads, { price: base.price });
  const b = monteCarloDcf(base, form, o, spreads, { price: base.price });
  assert.equal(a.runs, 10000);
  assert.ok(a.valid > 9900);
  assert.ok(a.p10 < a.p50 && a.p50 < a.p90);
  const point = runDcf(base, form, o).perShare;
  assert.ok(a.p10 < point && point < a.p90, 'the single estimate sits inside the 10-90 range');
  assert.deepEqual([a.p10, a.p50, a.p90, a.probAbovePrice], [b.p10, b.p50, b.p90, b.probAbovePrice], 'seeded: deterministic');
  assert.equal(a.bins.reduce((n, x) => n + x.count, 0), a.valid);
  assert.ok(a.probAbovePrice != null && a.probAbovePrice >= 0 && a.probAbovePrice <= 1);
  // A price far below every run: almost every run is worth more.
  assert.ok(monteCarloDcf(base, form, o, spreads, { price: 1, runs: 500 }).probAbovePrice! > 0.99);
});

test('wider spreads give a wider range', () => {
  const narrow = monteCarloDcf(base, form, o, { growthSdPts: 1, marginSdPts: 1, s2cLogSd: 0.1, rocSdPts: 1, stableGrowthSdPts: 0.1, waccSdPts: 0.1 }, { runs: 2000 });
  const wide = monteCarloDcf(base, form, o, { growthSdPts: 8, marginSdPts: 6, s2cLogSd: 0.6, rocSdPts: 5, stableGrowthSdPts: 0.5, waccSdPts: 1 }, { runs: 2000 });
  assert.ok(wide.p90 - wide.p10 > 2 * (narrow.p90 - narrow.p10));
});

test('outcomes panel shows the percentiles, the price and a screen-reader table', () => {
  const spreads = monteCarloSpreads({ stableRocPct: 18.7, stableWaccPct: 9.2 });
  const r = monteCarloDcf(base, form, o, spreads, { price: 200, runs: 2000 });
  const html = renderToStaticMarkup(createElement(MonteCarloPanel, { result: r, price: 200, pointValue: runDcf(base, form, o).perShare }));
  assert.ok(html.includes('Bear (10th percentile)') && html.includes('Bull (90th percentile)') && html.includes('Median'));
  assert.ok(html.includes('Price $200'));
  assert.ok(html.includes('<table class="sr-only">'));
  assert.ok(html.includes('Runs above price (not a probability)'));
  assert.ok(html.includes('not a calibrated real-world probability'));
  assert.ok(html.includes('the value and the call do not change'));
});

test('the Monte Carlo range stays centred on the value in use, even far outside normal ranges', () => {
  const spreads = monteCarloSpreads({ stableRocPct: 18.7, stableWaccPct: 9.2 });
  for (const f of [{ ...form, marginNowPct: '80', marginTargetPct: '80' }, form]) {
    for (const growthPct of [16.1, 90]) {
      const b = { ...base, growthPct };
      const mc = monteCarloDcf(b, f, o, spreads, { runs: 3000 });
      const point = runDcf(b, f, o).perShare;
      assert.ok(mc.p10 < point && point < mc.p90, `point ${point} outside ${mc.p10}-${mc.p90} (growth ${growthPct}, margin ${f.marginTargetPct})`);
    }
  }
});

test('the panel Monte Carlo varies the exit multiple only when it has weight', () => {
  const spreads = monteCarloSpreads({ stableRocPct: 18.7, stableWaccPct: 9.2 });
  const off = monteCarloDcf(heavy, form, o, spreads, { runs: 1000 });
  const on = monteCarloDcf({ ...heavy, sector: 'software' }, { ...form, terminalMultipleWeightPct: '50' }, o, spreads, { runs: 1000 });
  assert.equal(off.exitMultipleVaried, false);
  assert.equal(on.exitMultipleVaried, true);
});

