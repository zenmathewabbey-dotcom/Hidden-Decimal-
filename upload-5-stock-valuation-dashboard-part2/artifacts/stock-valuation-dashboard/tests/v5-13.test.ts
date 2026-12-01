// Version 5.13: long-run return capped by the company's own numbers, sales-to-capital moves to the company's median,
// the reserve model discounts before-financing cash flow at the cost of capital, and report wording that no longer
// contradicts itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moatLink, terminalCases, runDcf, dcfDefaults, fundamentalScenarios } from '../src/lib/valuation-engine';
import { salesToCapitalTarget, proposeAssumptions } from '../src/lib/assumptions';
import { proposeSpecial, runSpecial, emptySpecialForm } from '../src/lib/special-models';
import { modelCall } from '../src/components/at-a-glance';
import type { SummaryInputs } from '../src/components/valuation-summary';

test('the moat score sets the long-run spread, capped by the record and by the forecast', () => {
  const free = moatLink(98, 9.2, 7);
  assert.equal(free.scoreSpreadPts, 9.5);
  assert.equal(free.stableRocPct, 18.7);
  assert.equal(free.cappedBy, null);

  const record = moatLink(98, 9.2, 7, true, { recordRocPct: 12 });
  assert.equal(record.stableRocPct, 9.2);
  assert.equal(record.cappedBy, null);
  assert.equal(record.rating, 'Not assessed');

  const forecast = moatLink(98, 9.2, 7, true, { recordRocPct: 31, forecastRocPct: 17.3 });
  assert.equal(forecast.stableRocPct, 9.2);
  assert.equal(forecast.cappedBy, null);

  // A record below the cost of capital gives no spread, never a return below the cost of capital.
  const weak = moatLink(80, 9.2, 7, false, { recordRocPct: 6 });
  assert.equal(weak.spreadPts, 0);
  assert.equal(weak.stableRocPct, 9.2);
  // Missing or non-finite bounds are ignored; no moat gives no spread whatever the record.
  assert.equal(moatLink(98, 9.2, 7, false, { recordRocPct: null, forecastRocPct: Number.NaN }).stableRocPct, 18.7);
  assert.equal(moatLink(20, 9.2, 7, false, { recordRocPct: 40 }).stableRocPct, 9.2);
  // The 5.8 growth-hold rule is unchanged: evidence alone does not extend the growth period.
  assert.equal(moatLink(98, 9.2, 7, true).holdYears, 1);
  assert.equal(moatLink(98, 9.2, 7, false).holdYears, 2);
});

test('rounding never takes the long-run return above a cap or below the cost of capital', () => {
  assert.equal(moatLink(98, 9.3, 7, false, { recordRocPct: 9.6 }).stableRocPct, 9.6); // 9.6 - 9.3 is 0.2999... in floating point
  assert.ok(moatLink(98, 9.45, 7, false, { forecastRocPct: 17.26 }).stableRocPct <= 17.26);
  const atRate = moatLink(20, 9.22, 7);
  assert.ok(atRate.stableRocPct >= 9.22 && atRate.stableRocPct <= 9.3, `got ${atRate.stableRocPct}`); // 5.12 rounded this to 9.2
  const belowRate = moatLink(98, 9.43, 7, false, { recordRocPct: 6 });
  assert.equal(belowRate.cappedBy, 'record');
  assert.ok(belowRate.stableRocPct >= 9.43, 'held at the cost of capital, not under it');
});

test('the bear case still never earns more than the base case with a capped premium', () => {
  for (const roc of [9.2, 9.3, 12, 17.2, 18.7]) {
    const tc = terminalCases(3, roc, 9.2);
    assert.ok(tc.bear.roc <= tc.base.roc && tc.bull.roc > tc.base.roc);
  }
});

test('sales-to-capital target is the median of at least 4 rolling figures', () => {
  assert.equal(salesToCapitalTarget(0.65, [2.04, 1.8, 1.5, 1.2, 0.9, 0.65]), 1.35);
  assert.equal(salesToCapitalTarget(2.5, [1, 1.2, 1.4, 2.5]), 1.3); // works downwards too
  assert.equal(salesToCapitalTarget(0.65, [2.04, 1.5, 0.65]), null); // too little history
  assert.equal(salesToCapitalTarget(1.2, [1.18, 1.2, 1.22, 1.21]), null); // no material change
  assert.equal(salesToCapitalTarget(0.3, [0.1, 0.1, 0.1, 0.3]), 0.2); // same 0.2x floor as the latest figure
});

test('loaded filings propose a sales-to-capital target from the rolling history', () => {
  const years = (vals: number[], start: number) => vals.map((value, i) => ({ fy: start + i, end: `${start + i}-12-31`, value }));
  const profile = {
    revenueHistory: years([182, 258, 283, 307, 350, 402, 446], 2019),
    operatingMarginHistory: years([22, 30.6, 26.5, 27.4, 32.1, 32.0, 32.2], 2019),
    operatingMarginPct: 32.2, revenueGrowth1yPct: 11, revenueCagr5yPct: 17.1, revenueCagr10yPct: null,
    operatingMarginVolatilityPts: 2.6, acquisitionsHistory: [], acquisitionsPctRevenue3y: null,
    salesToCapital: 0.65,
    salesToCapitalHistory: years([2.04, 1.8, 1.5, 1.2, 0.9, 0.65], 2020),
    salesToCapitalExAcquisitions: null,
  } as unknown as Parameters<typeof proposeAssumptions>[0];
  const t = proposeAssumptions(profile, null, 'growth', 9).find((p) => p.key === 's2cTarget');
  assert.ok(t, 'target proposed');
  assert.equal(t!.field, 'salesToCapitalTarget');
  assert.equal(t!.target, 'dcf');
  assert.equal(t!.value, '1.35');
});

test('average invested-capital ratio is not offered as incremental sales-to-capital', () => {
  const profile = {
    revenueHistory: [],
    operatingMarginHistory: [],
    acquisitionsHistory: [],
    salesToCapital: 0.9,
    salesToCapitalHistory: [],
    salesToCapitalExAcquisitions: null,
    notes: ['Average revenue ÷ invested capital is descriptive only because capital did not grow over the last 3 years.'],
  } as unknown as Parameters<typeof proposeAssumptions>[0];
  const proposals = proposeAssumptions(profile, null, 'growth', 9);
  assert.equal(proposals.some((proposal) => proposal.key === 's2c' || proposal.key === 's2cTarget'), false);
});

test('when the level ratio is only descriptive, valid rolling incremental history supplies the forecast input', () => {
  const years = (vals: number[], start: number) => vals.map((value, i) => ({ fy: start + i, end: `${start + i}-12-31`, value }));
  const profile = {
    revenueHistory: [],
    operatingMarginHistory: [],
    acquisitionsHistory: [],
    salesToCapital: 3.04,
    salesToCapitalHistory: years([10, 0.92, 2.03, 1.43], 2021),
    salesToCapitalExAcquisitions: null,
    notes: ['Average revenue ÷ invested capital is descriptive only because capital did not grow over the last 3 years.'],
  } as unknown as Parameters<typeof proposeAssumptions>[0];
  const proposal = proposeAssumptions(profile, null, 'growth', 9).find((item) => item.key === 's2c');
  assert.equal(proposal?.value, '1.43');
  assert.match(proposal?.basis ?? '', /rolling 3-year period/);
});

const googBase = { price: 336.91, revenueB: 445.9, sharesB: 12.31, cashB: 254.3, debtB: 128, years: 7, growthPct: 16.1, exitMultiple: 9 };
const googForm = { ...dcfDefaults, riskFreePct: '5.09', erpPct: '4.23', beta: '1.12', preTaxDebtPct: '6.9', taxPct: '15.7', marginNowPct: '32.2', marginTargetPct: '31.5', salesToCapital: '0.65', salesToCapitalTarget: '', stableGrowthPct: '3', stableRocPct: '9.2', yearsToTargetMargin: '', marginPath: 'linear' as const, discounting: 'end-year' as const }; // reproduces a report made before R16's mid-year timing

test('GOOG report (16 Oct 2026) is reproduced, and 5.13 raises the value without reaching the price', () => {
  const printed = runDcf(googBase, googForm, { stableRocPct: 9.2, holdYears: 1 });
  assert.ok(Math.abs(printed.perShare - 157.37) < 1.5, `printed ${printed.perShare}`);
  assert.ok(Math.abs(printed.rows[0].reinvestment - 110.4) < 0.5);

  const withTarget = { ...googForm, salesToCapitalTarget: '1.35' };
  const pre = runDcf(googBase, withTarget);
  const link = moatLink(98, pre.stableWacc * 100, 7, false, { recordRocPct: 31, forecastRocPct: pre.incrementalRoc * 100 });
  const merged = runDcf(googBase, withTarget, { stableRocPct: link.stableRocPct, holdYears: link.holdYears });
  assert.ok(merged.rows[0].reinvestment < printed.rows[0].reinvestment);
  assert.ok(merged.perShare > printed.perShare * 1.15);
  assert.ok(merged.perShare < googBase.price * 0.7, 'still well below the price: the rest of the gap is the discount rate');
  const s = fundamentalScenarios(googBase, withTarget, { stableRocPct: link.stableRocPct, holdYears: link.holdYears }, { bear: 11.1, base: 16.1, bull: 19.1 }, { bear: 25, base: 50, bull: 25 }, false);
  const bull = s.rows.find((r) => r.key === 'bull')!;
  assert.ok(googBase.price / bull.value < 1.5, 'below the 1.5x Sell line');
  assert.equal(bull.salesToCapitalEnd, 1.35 * 1.15);
});

test('reserve model discounts before-financing cash flow at the cost of capital', () => {
  const ctx = { fin: null, sharesB: 1, cashB: 2, debtB: 10, price: 50, costEquityPct: 11, waccPct: 9, stableGrowthPct: 3, taxPct: 21 };
  const rate = proposeSpecial('resource', ctx).find((p) => p.field === 'costEquityPct')!;
  assert.equal(rate.value, '9');
  assert.match(rate.label, /cost of capital/);
  // Without a WACC in the context it falls back to the cost of equity, as before.
  assert.equal(proposeSpecial('resource', { ...ctx, waccPct: undefined }).find((p) => p.field === 'costEquityPct')!.value, '11');
  const form = emptySpecialForm();
  form.resource = { ...form.resource, annualCashFlowB: '5', reserveLifeYears: '12', annualDeclinePct: '3', costEquityPct: '9' };
  const atWacc = runSpecial('resource', form, ctx);
  form.resource.costEquityPct = '11';
  const atKe = runSpecial('resource', form, ctx);
  assert.ok(atWacc.ok && atKe.ok && atWacc.base > atKe.base);
});

test('resource model proposes an editable five-year median unlevered cash-flow proxy only with enough complete years', () => {
  const history = [2020, 2021, 2022, 2023, 2024, 2025].map((fy, i) => ({
    fy, ebitB: i === 0 ? 0 : [3, 4, 7, 5, 6][i - 1], dnaB: 0, capexB: 0, nwcB: 0,
  }));
  const ctx = { fin: null, sharesB: 1, cashB: 0, debtB: 0, price: 50, costEquityPct: 11, waccPct: 9, stableGrowthPct: 3, taxPct: 0, resourceOperatingHistory: history };
  const proposal = proposeSpecial('resource', ctx).find((p) => p.field === 'annualCashFlowB')!;
  assert.equal(proposal.value, '5');
  assert.match(proposal.label, /5-year median/);
  assert.match(proposal.basis, /not commodity-price-normalized/);
  assert.equal(proposeSpecial('resource', { ...ctx, resourceOperatingHistory: history.slice(-3) }).some((p) => p.field === 'annualCashFlowB'), false);
});

test('EOG reserve life uses the dated SEC reserve-to-production ratio, while other resource firms do not inherit it', () => {
  const ctx = { fin: null, sharesB: 1, cashB: 0, debtB: 0, price: 50, costEquityPct: 11, waccPct: 9, stableGrowthPct: 3, taxPct: 21 };
  const proposal = proposeSpecial('resource', { ...ctx, symbol: 'EOG' }).find((p) => p.field === 'reserveLifeYears')!;
  assert.equal(proposal.value, '12.3');
  assert.match(proposal.label, /2025/);
  assert.match(proposal.basis, /5,514 MMBoe/);
  assert.match(proposal.basis, /sec.gov\/Archives/);
  assert.equal(proposeSpecial('resource', { ...ctx, symbol: 'XOM' }).some((p) => p.field === 'reserveLifeYears'), false);
});

test('EOG can use filed SEC standardized measure as a caveated fallback when decline data is missing', () => {
  const ctx = { fin: null, sharesB: 0.58, cashB: 6, debtB: 7, price: 130, costEquityPct: 11, waccPct: 9, stableGrowthPct: 3, taxPct: 21, symbol: 'EOG' };
  const proposed = proposeSpecial('resource', ctx);
  const pv10 = proposed.find((p) => p.field === 'standardizedMeasureB')!;
  assert.equal(pv10.value, '41.317');
  assert.match(pv10.basis, /10% discount/);
  const form = emptySpecialForm();
  form.resource = { ...form.resource, standardizedMeasureB: pv10.value };
  const result = runSpecial('resource', form, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.missing.length, 0);
  assert.ok(result.base > 0);
  assert.match(result.notes.join(' '), /not representative of current value/);
  assert.equal(result.methods[0].label, 'SEC standardized reserve measure');

  form.resource = { ...form.resource, annualCashFlowB: '5', reserveLifeYears: '12.3', annualDeclinePct: '8', costEquityPct: '9' };
  const completeForecast = runSpecial('resource', form, ctx);
  assert.equal(completeForecast.ok, true);
  assert.equal(completeForecast.methods[0].label, 'Finite-life reserve cash flow');

  form.resource.annualDeclinePct = '';
  const fallback = runSpecial('resource', form, ctx);
  const call = modelCall({
    price: 163.03,
    special: fallback,
    dataQuality: { grade: 'A', label: 'SEC filings', mode: 'Full valuation', checks: [] },
    safety: null,
    company: { support: 'full', archetypeLabel: 'Natural resources' },
    provenance: { loaded: true, symbol: 'EOG' },
  } as unknown as SummaryInputs);
  assert.notEqual(call.action, 'No call');
});
