import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDcf, dcfDefaults, sumOfParts, scenarioDcf, monteCarloDcf } from '../src/lib/valuation-engine';
import { assessDataQuality, type DataQualityInput } from '../src/lib/data-quality';
import { reviewList, type ScanRow } from '../src/components/scanner-panel';
import { valuationIssues } from '../src/lib/valuation-diagnostics';

const base = { price: 20, revenueB: 100, sharesB: 10, cashB: 20, debtB: 30, years: 5, growthPct: 0, exitMultiple: 2 };
const form = { ...dcfDefaults, riskFreePct: '4', erpPct: '5', beta: '1', taxPct: '25', marginNowPct: '20', marginTargetPct: '20', salesToCapital: '2', stableGrowthPct: '0', stableRocPct: '10', minCashPctRevenue: '0' };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('non-debt claims change equity dollar-for-dollar without changing discount rates', () => {
  const plain = runDcf(base, form);
  for (const claim of [-15, 0, 15, 100]) {
    const r = runDcf({ ...base, otherClaimsB: claim }, form);
    near(r.wacc, plain.wacc);
    near(r.stableWacc, plain.stableWacc);
    near(r.operatingValue, plain.operatingValue);
    near(r.equityValue, plain.equityValue - claim);
    near(r.perShare, plain.perShare - claim / base.sharesB);
  }
});

test('constant no-growth cash flows reconcile to perpetuity and the full equity bridge', () => {
  // End-of-year timing: the textbook perpetuity.
  const r = runDcf({ ...base, nonRecourseDebtB: 20, otherClaimsB: 5 }, { ...form, discounting: 'end-year' });
  near(r.operatingValue, 15 / r.wacc);
  near(r.perShare, (15 / r.wacc + 20 - 30 - 5) / 10);
  // R16 default, mid-year timing: the same flows arrive half a year earlier.
  const m = runDcf({ ...base, nonRecourseDebtB: 20, otherClaimsB: 5 }, form);
  near(m.operatingValue, (15 / m.wacc) * Math.sqrt(1 + m.wacc));
  near(m.perShare, ((15 / m.wacc) * Math.sqrt(1 + m.wacc) + 20 - 30 - 5) / 10);
});

test('invalid economic inputs produce explicit errors and cannot produce fair value', () => {
  const invalid = [
    runDcf({ ...base, sharesB: 0 }, form), runDcf({ ...base, price: Infinity }, form),
    runDcf({ ...base, debtB: -1 }, form), runDcf({ ...base, cashB: NaN }, form),
    runDcf({ ...base, years: Infinity }, form), runDcf({ ...base, years: 0 }, form),
    runDcf(base, { ...form, taxPct: '-1' }), runDcf(base, { ...form, taxPct: '101' }),
    runDcf(base, { ...form, salesToCapital: '0' }), runDcf(base, { ...form, salesToCapital: '-2' }),
    runDcf(base, { ...form, marginTargetPct: '101' }),
    runDcf(base, { ...form, stableGrowthPct: '20' }),
    runDcf(base, { ...form, stableGrowthPct: '3', stableRocPct: '2' }),
    runDcf({ ...base, growthPct: -100 }, form),
  ];
  for (const r of invalid) { assert.ok(Number.isNaN(r.perShare)); assert.ok(r.validationErrors.length); }
});

test('revenue contraction cannot invent proceeds from selling operating capital', () => {
  const r = runDcf({ ...base, growthPct: -20 }, { ...form, stableGrowthPct: '-2' });
  assert.ok(r.rows.every(row => row.reinvestment >= 0));
  assert.equal(r.stableReinvestRate, 0);
});

test('exit EBITDA uses the actual final forecast margin if the target is beyond the horizon', () => {
  const r = runDcf(base, { ...form, marginTargetPct: '40', yearsToTargetMargin: '10', terminalMultipleWeightPct: '100', terminalExitEbitda: '10' });
  near(r.ebitdaN, r.rows.at(-1)!.revenue * r.rows.at(-1)!.margin);
});

test('sum-of-parts includes consolidated non-recourse debt and non-debt claims once', () => {
  const b = { ...base, otherClaimsB: 5, nonRecourseDebtB: 25 };
  const segments = [0.4, 0.6].map((w, i) => ({ key: String(i), name: String(i), revenueB: 100 * w, growthPct: 0, marginNowPct: 20, marginTargetPct: 20 }));
  near(sumOfParts(b, form, {}, segments, 0).perShare, runDcf(b, form).perShare);
});

test('scenario and simulation entry points propagate invalid share counts', () => {
  const invalid = { ...base, sharesB: 0 };
  assert.ok(Number.isNaN(scenarioDcf(invalid, form, {}, [{ key: 'base', label: 'Base', growthPct: 0, weight: 1 }]).weighted));
  const mc = monteCarloDcf(invalid, form, {}, { growthSdPts: 0, marginSdPts: 0, s2cLogSd: 0, rocSdPts: 0, stableGrowthSdPts: 0, waccSdPts: 0 }, { runs: 100 });
  assert.ok(Number.isNaN(mc.p50));
});

const quality: DataQualityInput = { loaded: true, price: 20, priceSource: { source: 'fixture', currency: 'USD' }, revenueB: 100, sharesB: 10, cashB: 20, debtB: 30, sources: ['Revenue (TTM)', 'Shares used in per-share value', 'Cash + short-term investments', 'Total debt'].map(field => ({ field })), warnings: [], historyYears: 5 };

test('currency mismatches block valuation rather than merely reducing confidence', () => {
  assert.equal(assessDataQuality({ ...quality, priceSource: { source: 'fixture', currency: 'EUR' } }).grade, 'D');
  assert.equal(assessDataQuality({ ...quality, warnings: ['Revenues is reported in EUR, not USD — convert before comparing to the share price.'] }).grade, 'D');
});

test('nonfinite and nonpositive critical data do not earn a verified grade', () => {
  for (const sharesB of [0, -1, NaN, Infinity]) assert.equal(assessDataQuality({ ...quality, sharesB }).grade, 'D');
  for (const price of [0, -1, NaN, Infinity]) assert.equal(assessDataQuality({ ...quality, price }).grade, 'D');
  assert.equal(assessDataQuality({ ...quality, revenueB: NaN }).grade, 'D');
  assert.equal(assessDataQuality({ ...quality, debtB: NaN }).grade, 'C');
  assert.equal(assessDataQuality({ ...quality, debtB: null, debtOptional: true }).grade, 'A');
});

test('Yahoo financials remain visibly unverified and cannot receive a filing-grade valuation', () => {
  const sources = quality.sources.map((source) => ({ ...source, provider: 'yahoo' as const }));
  const result = assessDataQuality({ ...quality, sources });
  assert.equal(result.grade, 'C');
  assert.match(result.checks.find((check) => check.label === 'Financial-data source')?.detail ?? '', /Yahoo Finance.*backup/i);
  assert.ok(result.checks.filter((check) => check.label !== 'Financial-data source').some((check) => /not verified against SEC/i.test(check.detail)));
});

test('scanner independently rejects corrupt or unverified buy candidates', () => {
  const row: ScanRow = { ticker: 'TEST', name: 'Test', businessType: 'Industrial', floatB: 1, price: 20, value: 30, gap: 0.5, buyBelow: 24, call: 'Buy', overallCall: 'Buy', lean: null, confidence: 'High', dataGrade: 'A', error: null };
  assert.equal(reviewList([row], 'any', false).length, 1);
  for (const change of [{ gap: Infinity }, { value: Infinity }, { price: Infinity }, { dataGrade: 'C' }, { dataGrade: 'D' }, { error: 'lookup failed' }]) {
    assert.equal(reviewList([{ ...row, ...change }], 'any', false).length, 0);
  }
});

test('invalid-model diagnostics survive into scan result records', () => {
  const issues = valuationIssues({ loaded: true, grade: 'A', checks: [], industry: 'industrial', specialKind: null, special: null, value: null, price: 20, modelErrors: ['Sales-to-capital must be positive.'] });
  assert.equal(issues[0].code, 'INVALID_MODEL_INPUT');
  assert.match(JSON.stringify(issues), /Sales-to-capital/);
});

test('dated core facts and quotes must be available and sufficiently recent at the valuation cutoff', () => {
  const q = { ...quality, asOfDate: '2026-10-21' };
  assert.equal(assessDataQuality({ ...q, sources: [{ field: 'Revenue (TTM)', periodEnd: '2020-12-31', filed: '2021-02-01' }] }).grade, 'D');
  assert.equal(assessDataQuality({ ...q, sources: [{ field: 'Revenue (TTM)', periodEnd: '2026-09-30', filed: '2026-11-01' }] }).grade, 'D');
  assert.equal(assessDataQuality({ ...q, priceSource: { source: 'fixture', currency: 'USD', asOf: '2026-10-01' } }).grade, 'D');
  assert.equal(assessDataQuality({ ...q, priceSource: { source: 'fixture', currency: 'USD', asOf: '2026-10-22' } }).grade, 'D');
});
