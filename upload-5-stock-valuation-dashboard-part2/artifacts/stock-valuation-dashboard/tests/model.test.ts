// Regression tests for the valuation and backtest maths. Run with `pnpm --filter @workspace/stock-valuation-dashboard test`.
// Each test pins down a behaviour that a past bug or design decision depends on, so a later change cannot undo it silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDcf, dcfDefaults, moatLink, growthPath, weightedScenarioValue, terminalCases } from '@/lib/valuation-engine';
import { excessReturnValue, twoStageValue, finiteReserveValue, specialKindFor, runSpecial, emptySpecialForm } from '@/lib/special-models';
import { expectedReturn, expectedExcessAt } from '@/lib/expected-return';
import { peerMismatch } from '@/lib/mismatch';
import { pValueT, neweyWestT, startDates, quintileOf, quintileTest, rankTest, yearlyExcess, summarize, purgedChronologicalSplit, holdoutBuysByArchetype, type BacktestRow, type BacktestOutcome } from '@/components/backtest-panel';
import { classifyArchetype } from '@/lib/archetypes';
import { assessDataQuality } from '@/lib/data-quality';
import { crashAdjustedRevenueGrowth, sustainableStableGrowthPct, sustainableStableGrowthPctWithHistory } from '@/lib/assumptions';
import { decisionBaseValue } from '@/components/valuation-summary';

const near = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

test('terminal stress cases keep bear return on capital at or below base', () => {
  for (const [baseRoc, wacc] of [[9.2, 9.2], [5.5, 9.2], [0.05, 9.2]] as const) {
    const cases = terminalCases(3, baseRoc, wacc);
    assert.ok(cases.bear.roc <= cases.base.roc, `bear ${cases.bear.roc} exceeded base ${cases.base.roc}`);
    assert.ok(cases.bull.roc > cases.base.roc);
  }
  // R19: a base case at or above the cost of capital loses its excess return in the bear case, but the bear case no
  // longer assumes growth destroys value for ever (it was 5.2% against a 9.2% cost of capital before R19).
  const atWacc = terminalCases(3, 9.2, 9.2);
  assert.equal(atWacc.bear.roc, 9.2);
  assert.equal(terminalCases(3, 19.2, 9.2).bear.roc, 15.2, 'above the floor: the usual 4-point cut');
  assert.equal(terminalCases(3, 11, 9.2).bear.roc, 9.2, 'never below the cost of capital when the base case is above it');
  assert.equal(terminalCases(3, 5.5, 9.2).bear.roc, 1.5, 'a base case already below the cost of capital keeps the cut');
});

test('generic SIC 6199 does not force a finance-services company into the bank model', () => {
  const input = { sic: '6199', sicDescription: 'Finance Services', financialClass: 'mature' as const, operatingMarginPct: 0, financialsAvailable: true };
  assert.notEqual(classifyArchetype(input).primary.archetype, 'bank');
  assert.equal(classifyArchetype({ ...input, sic: '6021', sicDescription: 'National Commercial Banks' }).primary.archetype, 'bank');
  assert.equal(classifyArchetype({ ...input, sic: '4700', sicDescription: 'Transportation Services' }).primary.archetype, 'consumer');
  assert.equal(classifyArchetype({ ...input, sic: '1311', sicDescription: 'Crude Petroleum and Natural Gas' }).primary.archetype, 'commodity');
  assert.equal(classifyArchetype({ ...input, sic: '2911', sicDescription: 'Petroleum Refining' }).primary.archetype, 'industrial');
  assert.equal(classifyArchetype({ ...input, sic: '3312', sicDescription: 'Steel Works' }).primary.archetype, 'industrial');
  assert.equal(classifyArchetype({ ...input, sic: '4955', sicDescription: 'Hazardous Waste Management' }).primary.archetype, 'industrial');
  assert.equal(classifyArchetype({ ...input, sic: '4911', sicDescription: 'Electric Services' }).primary.archetype, 'utility');
});

test('REITs are not blocked by an irrelevant market-cap-to-rent-revenue ratio', () => {
  const quality = assessDataQuality({
    loaded: true, price: 97.85, revenueB: 0.013121, sharesB: 0.102363, cashB: 1, debtB: 1,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Shares used in per-share value' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    warnings: [], historyYears: 10, marginHistoryYears: 0, marginHistoryOptional: true,
    revenueOptional: true, debtOptional: true,
  });
  assert.equal(quality.checks.some((check) => check.label === 'Consistency'), false);
  assert.equal(quality.checks.find((check) => check.label === 'Share count')?.status, 'ok');
  assert.notEqual(quality.grade, 'D');
});

test('utilities never fall back to operating-company DCF and commodity firms use finite reserve cash flows', () => {
  assert.equal(specialKindFor('utility', { commercialPharma: false, preRevenue: false, equityRecordYears: 0 }), 'equity');
  assert.equal(specialKindFor('commodity', { commercialPharma: false, preRevenue: false }), 'resource');
  assert.equal(specialKindFor('industrial', { commercialPharma: false, preRevenue: false }), null);
  const finite = finiteReserveValue({ annualCashFlowB: 1, lifeYears: 3, annualDecline: 0, costEquity: 0.1 });
  near(finite, 1 / 1.1 + 1 / 1.1 ** 2 + 1 / 1.1 ** 3, 1e-12);
  assert.equal(finiteReserveValue({ annualCashFlowB: 1, lifeYears: 0, annualDecline: 0, costEquity: 0.1 }), Number.NaN);
  assert.ok(finiteReserveValue({ annualCashFlowB: 1, lifeYears: 3, annualDecline: 0.1, costEquity: 0.1 }) < finite);
  const ctx = { fin: null, sharesB: 1, cashB: 2, debtB: 1, price: 20, costEquityPct: 10, stableGrowthPct: 2, taxPct: 21 };
  const empty = runSpecial('resource', emptySpecialForm(), ctx);
  assert.equal(empty.ok, false);
  assert.ok(empty.missing.includes('normalized annual distributable cash flow'));
  const form = emptySpecialForm();
  form.resource = { ...form.resource, annualCashFlowB: '1', reserveLifeYears: '3', annualDeclinePct: '0', costEquityPct: '10' };
  const result = runSpecial('resource', form, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.terminalShare, 0);
  near(result.base, finite + 1, 1e-12, 'reserve PV plus net cash');
});

test('a >20% annual revenue drop uses CAGR from the pre-drop peak to the latest year', () => {
  // Booking-like trajectory: 2020 contraction, two rapid rebound years, then normalized growth.
  const history = [15.1, 6.8, 11, 17.1, 21.4, 23.7, 28.2].map((value, i) => ({ fy: 2019 + i, value }));
  const adjusted = crashAdjustedRevenueGrowth(history)!;
  near(adjusted.growthPct, 10.99, 0.1);
  assert.deepEqual(
    { peakFY: adjusted.peakFY, dropFY: adjusted.dropFY, latestFY: adjusted.latestFY },
    { peakFY: 2019, dropFY: 2020, latestFY: 2025 },
  );
  const midRecordDrop = crashAdjustedRevenueGrowth([10, 12, 15, 9, 10, 12, 15].map((value, i) => ({ fy: 2019 + i, value })))!;
  assert.equal(midRecordDrop.dropFY, 2022);
  assert.equal(midRecordDrop.peakFY, 2021);
  near(crashAdjustedRevenueGrowth([{ fy: 2024, value: 100 }, { fy: 2025, value: 70 }])!.growthPct, -30, 1e-9);
  assert.equal(crashAdjustedRevenueGrowth([100, 95, 110, 120, 130, 140, 150].map((value, i) => ({ fy: 2019 + i, value }))), null);
});

test('BKNG reported 2019-2025 revenue history normalizes to about 10.2% from its 2019 peak', () => {
  const history = [
    { fy: 2016, value: 10.743 }, { fy: 2017, value: 12.681 },
    { fy: 2018, value: 14.527 }, { fy: 2019, value: 15.066 },
    { fy: 2020, value: 6.796 }, { fy: 2021, value: 10.958 },
    { fy: 2022, value: 17.09 }, { fy: 2023, value: 21.365 },
    { fy: 2024, value: 23.739 }, { fy: 2025, value: 26.917 },
  ];
  const adjusted = crashAdjustedRevenueGrowth(history)!;
  near(adjusted.growthPct, 10.16, 0.02);
  assert.equal(adjusted.peakFY, 2019);
  assert.equal(adjusted.dropFY, 2020);
  assert.equal(adjusted.latestFY, 2025);
});

test('terminal growth uses a conservative nominal baseline at least 0.25 points below the risk-free rate', () => {
  assert.equal(sustainableStableGrowthPct(1.5, 5.2), 2.5);
  assert.equal(sustainableStableGrowthPct(4, 2.5), 2.25);
  assert.equal(sustainableStableGrowthPct(-1, 5.2), 2.5);
  assert.equal(sustainableStableGrowthPct(-20, 2.1), 1.85);
  assert.equal(sustainableStableGrowthPct(3, null), 2.5, 'no market rate: use the conservative baseline');
  assert.equal(sustainableStableGrowthPct(3, 0.1), -0.15, 'preserve the required gap even at very low rates');
});

test('long-run revenue history only modestly adjusts the terminal-growth baseline', () => {
  assert.equal(sustainableStableGrowthPctWithHistory(5, 5.2, 10), 3, 'growth influence is bounded at 3%');
  assert.equal(sustainableStableGrowthPctWithHistory(-2, 5.2, 10), 1.6, 'contraction lowers the estimate modestly');
  assert.equal(sustainableStableGrowthPctWithHistory(-20, 5.2, 10), 1.6, 'extreme contraction is clipped');
  assert.equal(sustainableStableGrowthPctWithHistory(5, 5.2, 7), 2.5, 'short records do not tilt the baseline');
  assert.equal(sustainableStableGrowthPctWithHistory(5, 2.5, 10), 2.25, 'the Treasury guardrail still applies');
});

test('reliable cash-flow value, not a richer peer blend, sets the call value', () => {
  assert.equal(decisionBaseValue(59.82, true, 65.41), 59.82);
  assert.equal(decisionBaseValue(59.82, false, 65.41), 65.41);
});

test('DCF with no growth and stable return equal to the cost of capital equals NOPAT / WACC', () => {
  // No debt, no growth: value = NOPAT ÷ cost of capital.
  const f = { ...dcfDefaults, riskFreePct: '4', erpPct: '5', beta: '1', taxPct: '25', marginNowPct: '20', marginTargetPct: '20', salesToCapital: '1', stableGrowthPct: '0', stableRocPct: '9', discounting: 'end-year' as const };
  const r = runDcf({ price: 10, revenueB: 100, sharesB: 10, cashB: 0, debtB: 0, years: 5, growthPct: 0, exitMultiple: 1 }, f);
  near(r.wacc, 0.09, 1e-9, 'wacc');
  near(r.perShare, (100 * 0.2 * 0.75) / 0.09 / 10, 1e-6, 'value per share');
  // Mid-year timing (R16 default): the same perpetuity, half a year sooner.
  const m = runDcf({ price: 10, revenueB: 100, sharesB: 10, cashB: 0, debtB: 0, years: 5, growthPct: 0, exitMultiple: 1 }, { ...f, discounting: 'mid-year' });
  near(m.perShare, ((100 * 0.2 * 0.75) / 0.09 / 10) * Math.sqrt(1.09), 1e-6, 'mid-year value per share');
});

test('growth path holds the starting rate, then fades to stable growth', () => {
  const p = growthPath(0.1, 0.03, 5, 2);
  assert.deepEqual(p.slice(0, 2), [0.1, 0.1]);
  assert.ok(p[4] > 0.03 && p[4] < 0.1);
});

test('scenario blending rejects invalid active cases instead of silently renormalizing', () => {
  assert.equal(weightedScenarioValue([{ value: 10, weight: 1 }, { value: Number.NaN, weight: 1 }]), Number.NaN);
  assert.equal(weightedScenarioValue([{ value: 10, weight: 1 }, { value: Number.NaN, weight: 0 }]), 10);
  assert.equal(weightedScenarioValue([{ value: 10, weight: -1 }]), Number.NaN);
  assert.equal(weightedScenarioValue([{ value: 10, weight: 0 }]), Number.NaN);
});

test('moat link: long-run return is the cost of capital plus the score spread, capped by the company\'s own numbers', () => {
  assert.equal(moatLink(20, 8, 5).stableRocPct, 8, 'no moat: returns converge to the cost of capital');
  assert.equal(moatLink(100, 8, 5).stableRocPct, 18, 'with no record to cap it, a top score adds 10 pts');
  assert.equal(moatLink(100, 8, 5, false, { recordRocPct: 12 }).stableRocPct, 12, 'never above the company\'s own average return');
  assert.equal(moatLink(100, 8, 5, true, { recordRocPct: 30, forecastRocPct: 14 }).stableRocPct, 8, 'evidence alone does not set a terminal-return premium');
  assert.equal(moatLink(100, 8, 5).holdYears, 2, 'a manually assessed moat may extend only the explicit forecast');
  assert.equal(moatLink(100, 8, 5, true).holdYears, 1, 'an evidence-only score does not alter forecast duration');
  assert.equal(moatLink(100, 8, 5, true).evidenceOnly, true);
});

test('a partial moat assessment cannot set a wide-moat rating or full terminal premium', () => {
  const partial = moatLink(94, 8, 5, false, {}, 1);
  assert.equal(partial.rating, 'Partial assessment');
  assert.equal(partial.scoreSpreadPts, 1.5);
  assert.equal(partial.stableRocPct, 9.5);
  assert.equal(partial.holdYears, 1);
});

test('bank excess-return model: equity worth book when return on equity equals its cost', () => {
  const v = excessReturnValue({ bv0: 50, roeNow: 0.1, roeLong: 0.1, years: 5, payout: 0.5, ke: 0.1, g: 0.03 });
  near(v.value, 50, 1e-9);
});

test('bank excess-return model: no value-destroying growth after the forecast when ROE is below its cost', () => {
  const p = { bv0: 20, roeNow: 0.035, roeLong: 0.035, years: 5, payout: 0.3, ke: 0.095, g: 0.025 };
  const v = excessReturnValue(p);
  // With growth the terminal shortfall would be (ROE − ke) × book ÷ (ke − g); without it, ÷ ke, a smaller loss.
  let bv = p.bv0; for (let t = 1; t <= p.years; t++) bv += p.roeLong * bv * (1 - p.payout);
  const tvNoGrowth = ((p.roeLong - p.ke) * bv / p.ke) / Math.pow(1 + p.ke, p.years);
  near(v.tv, tvNoGrowth, 1e-9);
  assert.ok(v.value > 0, 'a profitable bank below its cost of equity is still worth more than zero');
});

test('a negative bank excess-return output is not presented as a zero share-price target', () => {
  const form = emptySpecialForm();
  form.equity = {
    ...form.equity,
    bookPerShare: '7.76',
    roeNowPct: '2.4',
    roeLongPct: '-6.5',
    years: '8',
    payoutPct: '0',
    costEquityPct: '12.9',
    stableGrowthPct: '3',
  };
  const result = runSpecial('equity', form, {
    fin: null, sharesB: 1, cashB: 0, debtB: 0, price: 14.3,
    costEquityPct: 12.9, stableGrowthPct: 3, taxPct: 21,
  });
  assert.equal(result.ok, false);
  assert.match(result.blocker ?? '', /not evidence that the company is worth \$0/);
  assert.equal(Number.isFinite(result.base), false);
  assert.equal(result.methods[0].value, Number.NaN);
});

test('two-stage value with constant growth matches the growing-perpetuity formula', () => {
  const v = twoStageValue({ cf0: 1, g1: 0.03, g: 0.03, years: 5, k: 0.08 });
  near(v.value, 1.03 / (0.08 - 0.03), 1e-9);
});

test('expected return: price at value gives the cost of equity; a 3-year horizon matches the formula', () => {
  const a = expectedReturn({ value: 100, price: 100, costEquityPct: 9, riskFreePct: 4, erpPct: 5 })!;
  near(a.annualPct, 9, 1e-9); near(a.excessPct, 0, 1e-9);
  const b = expectedReturn({ value: 133.1, price: 100, costEquityPct: 0, riskFreePct: 4, erpPct: 5, years: 3 })!;
  near(b.annualPct, 10, 1e-6);
  near(expectedExcessAt(0.331, 0, 9, 3)!, 1, 1e-6);
});

test('peer mismatch: a company priced below the peer line scores as cheap', () => {
  const peers = [10, 15, 20, 25, 30, 35].map((m) => ({ evRevenue: m / 5, operatingMarginPct: m, revenueGrowth3yPct: null }));
  const r = peerMismatch(peers, { marginPct: 20, growthPct: null, evRevenue: 2 })!;
  near(r.predicted, 4, 1e-6); assert.ok(r.score > 0); assert.ok(r.reliable);
});

test('chance of luck uses Student t with few start dates', () => {
  near(pValueT(2.5, 3)!, 0.088, 0.001);
  near(pValueT(2.5, 9)!, 0.034, 0.001);
  near(pValueT(0, 5)!, 1, 1e-9);
});

test('Newey–West t equals the plain t when there is no overlap', () => {
  const xs = [1, 2, 3, 4, 5, 6];
  const m = 3.5, sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / 5);
  near(neweyWestT(xs, 0)!, m / (sd / Math.sqrt(6)), 1e-9);
});

test('constant series do not get artificial precision from a variance floor', () => {
  assert.equal(neweyWestT([4, 4, 4, 4], 0), null);
});

test('invalid calendar dates are rejected by the backtest start-date generator', () => {
  assert.deepEqual(startDates('2021-02-30', 2, 1), []);
  assert.deepEqual(startDates('2020-02-29', 2, 1), ['2020-02-29', '2021-03-01']);
});

const outcome = (stockPct: number, marketPct: number, beta = 1): BacktestOutcome => ({
  start: '2018-01-01', end: '2021-01-01', years: 3, priceThen: 1, priceNow: 1, returnPct: 0, benchmarkReturnPct: 0, excessPct: 0,
  annualizedPct: stockPct, benchmarkAnnualizedPct: marketPct, complete: true, risk: { beta, volPct: 20, marketVolPct: 15, months: 36 },
});
const row = (symbol: string, asOf: string, gap: number, ex: number, extra: Partial<BacktestRow> = {}): BacktestRow => ({
  symbol, asOf, name: symbol, businessType: 'Industrial', archetype: 'industrial', call: gap > 0.2 ? 'Buy' : gap < -0.2 ? 'Sell' : 'Hold', lean: null, call2: 'Hold', lean2: null, changed: null,
  quality: null, qualityPass: null, deteriorating: null, gap, mismatch: null, mismatchReliable: null, expExcess: null, baseRevB: null, baseMarginPct: null, fcRevB: null, fcMarginPct: null,
  confidence: 'Medium', priceThen: 10, base: 10 * (1 + gap), cashFlowValue: null, buyBelow: 8, sellAbove: 12, odds: null, dataGrade: 'B', outcome: outcome(10 + ex, 10), error: null, riskFreePct: 2, ...extra,
});

test('chronological holdout purges development rows whose outcome windows reach the holdout', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    symbol: `S${i}`, asOf: `${2015 + i}-01-01`,
  } as unknown as BacktestRow));
  const split = purgedChronologicalSplit(rows, 3);
  assert.equal(split.holdoutStart, '2020-01-01');
  assert.equal(purgedChronologicalSplit(rows, 3, '2020-01-01').holdoutStart, '2020-01-01');
  assert.equal(purgedChronologicalSplit(rows.slice(0, 5), 3, '2020-01-01').holdoutStart, null);
  assert.deepEqual(split.developmentDates, ['2015-01-01', '2016-01-01']);
  assert.deepEqual(split.purgedRows.map((r) => r.asOf), ['2017-01-01', '2018-01-01', '2019-01-01']);
  assert.equal(split.validationRows[0].asOf, '2020-01-01');
  assert.deepEqual(purgedChronologicalSplit(rows, 1).developmentDates, [
    '2015-01-01', '2016-01-01', '2017-01-01', '2018-01-01',
  ]);
  assert.equal(purgedChronologicalSplit(rows, 5).developmentDates.length, 0);
  assert.ok(split.developmentRows.every((r) => {
    const end = new Date(`${r.asOf}T00:00:00Z`);
    end.setUTCFullYear(end.getUTCFullYear() + 3);
    return end.toISOString().slice(0, 10) < split.holdoutStart!;
  }));
});

test('holdout buy results average within dates before comparing valuation archetypes', () => {
  const rows = [
    row('A', '2022-01-01', 0.2, 2, { businessType: 'Industrial', call2: 'Buy', outcome: outcome(2, 0) }),
    row('B', '2022-01-01', 0.2, 2, { businessType: 'Industrial', call2: 'Buy', outcome: outcome(4, 0) }),
    row('C', '2023-01-01', 0.2, -2, { businessType: 'Industrial', call2: 'Buy', outcome: outcome(-2, 0) }),
    row('D', '2023-01-01', 0.2, 10, { businessType: 'Industrial', call2: 'Hold', outcome: outcome(10, 0) }),
  ];
  const group = holdoutBuysByArchetype(rows, 'spy')[0];
  assert.deepEqual(
    { archetype: group.archetype, buys: group.buys, dates: group.dates, avgExcess: group.avgExcess, positiveDates: group.positiveDates },
    { archetype: 'industrial', buys: 3, dates: 2, avgExcess: 0.5, positiveDates: 1 },
  );
});

test('risk-adjusted excess return credits only what beta does not explain', () => {
  // Stock +16%, market +10%, risk-free 2%, beta 1.5: required 2 + 1.5 × 8 = 14, so +2 points.
  near(yearlyExcess(outcome(16, 10, 1.5), 'risk', 2)!, 2, 1e-9);
  near(yearlyExcess(outcome(16, 10, 1.5), 'spy')!, 6, 1e-9);
});

test('headline buy-minus-sell spread weights each formation date equally', () => {
  const rows = [
    row('P1', '2018-01-01', 0.3, 10), row('P2', '2018-01-01', 0.4, 10), row('N1', '2018-01-01', -0.3, 0),
    row('P3', '2019-01-01', 0.3, 0), row('N2', '2019-01-01', -0.3, -10), row('N3', '2019-01-01', -0.4, -10),
  ];
  assert.equal(summarize(rows).spread, 10);
});

test('version 3 cuts each date into five near-equal groups, cheapest first', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`S${i}`, '2018-01-01', i / 10, 0));
  const q = quintileOf(rows);
  const counts = [0, 1, 2, 3, 4].map((k) => [...q.values()].filter((v) => v === k).length);
  assert.deepEqual(counts, [2, 2, 2, 2, 2]);
  assert.equal(q.get(rows[9]), 0); // the highest value ÷ price is in the cheapest group
});

test('identical valuation scores do not get split into artificial quintiles by row order', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`T${i}`, '2018-01-01', 0.25, i));
  const q1 = quintileOf(rows);
  const q2 = quintileOf([...rows].reverse());
  assert.deepEqual(rows.map((r) => q1.get(r)), rows.map((r) => q2.get(r)));
  assert.equal(new Set(q1.values()).size, 1);
  assert.equal(quintileTest(rows, 'spy', 1).spread, null);
  assert.equal(rankTest(rows, 'gap', 'spy', false, 1).meanIc, null);
});

test('quintile formation retains rows with missing future outcomes until after ranking', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`M${i}`, '2018-01-01', i / 10, i));
  rows[9].outcome = null;
  const formed = quintileOf(rows);
  assert.equal(formed.size, 10);
  assert.equal(formed.get(rows[9]), 0);
  assert.equal(formed.get(rows[8]), 0);
});

test('a planted signal is found by the ranking test and the quintile spread', () => {
  const dates = ['2015-01-01', '2016-01-01', '2017-01-01', '2018-01-01', '2019-01-01', '2020-01-01'];
  const rows = dates.flatMap((d, di) => Array.from({ length: 20 }, (_, i) => row(`S${i}`, d, (i - 10) / 20, (i - 10) * 0.5 + ((i * 7 + di * 3) % 5) - 2)));
  const r = rankTest(rows, 'gap', 'spy', false, 1);
  assert.ok(r.meanIc! > 0.5, `rank correlation ${r.meanIc}`);
  const q = quintileTest(rows, 'spy', 1);
  assert.ok(q.spread! > 5, `spread ${q.spread}`);
  const s = summarize(rows, 'v1', 'spy', 1);
  assert.equal(s.scored, rows.length);
});

import { ruleCall, ruleTest } from '@/components/backtest-panel';
test('pre-registered version 4: cheap and strong balance sheet is a buy, dearest 40% is a sell', () => {
  const ok = { debt: 'pass', cash: 'pass' } as const, weak = { debt: 'fail', cash: 'pass' } as const;
  const r0 = row('A', '2018-01-01', 0.5, 0, { checks: { ...ok } });
  assert.equal(ruleCall('v4', r0, 0), 'buy');
  assert.equal(ruleCall('v4', row('B', '2018-01-01', 0.5, 0, { checks: { ...weak } }), 1), 'hold');
  assert.equal(ruleCall('v4', r0, 4), 'sell');
  assert.equal(ruleCall('qualityOnly', row('C', '2018-01-01', 0, 0, { checks: { ...weak } }), 2), 'sell');
  assert.equal(ruleCall('qualityOnly', row('D', '2018-01-01', 0, 0, {}), 2), null);
  // Planted: strong balance sheets beat weak ones by 10 points.
  const dates = ['2015-01-01', '2016-01-01', '2017-01-01', '2018-01-01'];
  const rows = dates.flatMap((d) => Array.from({ length: 10 }, (_, i) => row(`S${i}`, d, (10 - i) / 10, i % 2 ? -5 : 5, { checks: i % 2 ? { ...weak } : { ...ok } })));
  assert.ok((ruleTest(rows, 'qualityOnly', 'spy', 1).spread ?? 0) > 9);
});

import { industryOf, simpleCall } from '@/lib/industry-formula';
import { testBeat, testClosure, testRule, scorecard } from '@/lib/scorecard';
import { decisionCall } from '@/lib/quality';
import { assessDataQuality } from '@/lib/data-quality';
import { reviewList, type ScanRow } from '@/components/scanner-panel';
test('industry formula and the single call', () => {
  assert.equal(industryOf('bank'), 'bank');
  assert.equal(industryOf('utility', { specialKind: 'equity' }), 'utility');
  assert.equal(industryOf('utility', { specialKind: null }), 'utility');
  assert.equal(industryOf('commodity', { specialKind: 'resource' }), 'resource');
  assert.equal(industryOf('industrial', { cyclical: true }), 'cyclical');
  assert.equal(industryOf('software'), 'growth');
  assert.equal(industryOf('consumer'), 'mature');
  assert.equal(industryOf('biotech', { specialKind: 'pipeline' }), 'biotech');
  assert.equal(industryOf('unclassified'), null);
  assert.equal(simpleCall(100, 70), 'Undervalued');
  assert.equal(simpleCall(100, 71), 'Fairly valued');
  assert.equal(simpleCall(100, 130), 'Overvalued');
  assert.equal(simpleCall(null, 50), 'No value');
});

test('the final call holds a valuation-only buy when the business is deteriorating', () => {
  const result = decisionCall(
    { action: 'Buy', lean: 'priced below modeled value', why: 'Cheap on valuation.', buyBelow: 65, sellAbove: 160, tone: 'good' },
    { checks: [{ key: 'revenue', label: 'Revenue holding up', status: 'fail', detail: 'Revenue is falling.' }], passed: 2, applicable: 4, pass: false, deteriorating: true, summary: '2 of 4 checks pass · deteriorating', notes: [] },
    41.66,
  );
  assert.equal(result.action, 'Hold');
  assert.equal(result.lean, 'possible value trap');
  assert.equal(result.changed, 'Deteriorating');
});

test('an active acquisition proposal blocks a Buy until deal terms and closing risk are reviewed', () => {
  const result = decisionCall(
    { action: 'Buy', lean: null, why: 'Below modeled value.', buyBelow: 65, sellAbove: 160, tone: 'good' },
    null,
    41.66,
    true,
  );
  assert.equal(result.action, 'Hold');
  assert.equal(result.changed, 'Corporate action pending');
});

test('fewer than three annual margin observations lowers data quality and blocks a Buy', () => {
  const dq = assessDataQuality({
    loaded: true,
    price: 12.51,
    priceSource: { source: 'Market data', currency: 'USD' },
    revenueB: 1.3,
    sharesB: 0.053,
    cashB: 0.069,
    debtB: 0.27,
    sources: [
      { field: 'Revenue (TTM)' },
      { field: 'Diluted shares' },
      { field: 'Cash + short-term investments' },
      { field: 'Total debt' },
    ],
    warnings: [],
    historyYears: 10,
    marginHistoryYears: 1,
  });
  assert.equal(dq.grade, 'C');
  assert.equal(dq.checks.find((c) => c.label === 'Operating-margin history')?.status, 'missing');

  const blocked = decisionCall(
    { action: 'Buy', lean: null, why: 'Below modeled value.', buyBelow: 13.41, sellAbove: 31.77, tone: 'good' },
    null,
    12.51,
    false,
    true,
  );
  assert.equal(blocked.action, 'Hold');
  assert.equal(blocked.changed, 'Margin history incomplete');
});

test('scanner only lists overall Buys, not large valuation gaps rated Hold or Sell', () => {
  const row = (ticker: string, overallCall: string | undefined, gap: number): ScanRow => ({
    ticker, name: ticker, businessType: 'Industrial', floatB: 1, price: 100, value: 100 * (1 + gap),
    gap, buyBelow: 70, call: 'Undervalued', overallCall, lean: null, confidence: 'High', dataGrade: 'A', error: null, industry: 'mature',
  });
  const rows = [
    row('HOLD', 'Hold', 2),
    row('SELL', 'Sell', 1.5),
    row('BUY', 'Buy', 0.1),
    row('OLD', undefined, 1.8),
  ];
  assert.deepEqual(reviewList(rows, 'any', false).map((r) => r.ticker), ['BUY']);
});

test('scorecard: planted results give the expected marks, thin data gives none', () => {
  const dates = ['2015-01-01', '2016-01-01', '2017-01-01', '2018-01-01'];
  // Undervalued stocks (gap 1.0) beat the market by 6 points and close half their gap; fairly valued ones lag by 2.
  const mk = (s: string, d: string, gap: number, ex: number, ey: number) => {
    const r = row(s, d, gap, ex, { industry: 'mature', earningsYield: ey });
    // The scorecard must follow the final business call, not the raw valuation gap.
    r.call2 = s === 'A' ? 'Hold' : gap > 0.2 ? 'Buy' : 'Hold';
    r.outcome = { ...r.outcome!, returnPct: ((1 + gap * 0.5) * 1.3 - 1) * 100, benchmarkReturnPct: 30 };
    return r;
  };
  const rows = dates.flatMap((d) => [mk('A', d, 1, 6, 4), mk('B', d, 1, 6, 5), mk('C', d, 1, 6, 3), mk('D', d, 0.1, -2, 9), mk('E', d, 0.1, -2, 8), mk('F', d, 0.1, -2, 7)]);
  assert.equal(testBeat(rows).mark, 'green');
  assert.equal(testBeat(rows).n, 8); // excludes the raw-undervalued A calls that the final model held
  assert.equal(testClosure(rows).mark, 'green');
  assert.equal(testRule(rows).mark, 'green'); // the low-P/E third (D, E) lagged
  assert.equal(testBeat(rows.slice(0, 6)).mark, 'na');
  const card = scorecard(rows, 3);
  assert.deepEqual(card.map((r) => r.industry), ['mature', 'all']);
});

test('valuation ranking remains testable when the final model issues no Buy calls', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`R${i}`, '2018-01-01', i / 10, i));
  assert.ok(rows.every((r) => r.call2 === 'Hold'));
  const diagnostic = rankTest(rows, 'gap', 'spy', false, 3);
  assert.equal(diagnostic.obs, 10);
  assert.equal(diagnostic.dates, 1);
  assert.ok((diagnostic.meanIc ?? 0) > 0, 'higher value/price ranks should track higher future excess returns in this planted sample');
  assert.equal(diagnostic.pLuck, null, 'one start date is descriptive only, not enough for a significance estimate');
});

test('R19: with no moat factors scored, half the median excess return on capital persists, for every company alike', () => {
  // Record far above the cost of capital: capped at 10 points, and still by the record average and the forecast.
  assert.equal(moatLink(30, 9.3, 7, true, { recordMedianRocPct: 52, recordYears: 10 }).stableRocPct, 19.3);
  assert.equal(moatLink(30, 9.3, 7, true, { recordMedianRocPct: 52, recordYears: 10, forecastRocPct: 15 }).stableRocPct, 15);
  assert.equal(moatLink(30, 9.3, 7, true, { recordMedianRocPct: 52, recordYears: 10 }).rating, 'From the record');
  // A modest record: half of a 3-point excess, rounded to the half point.
  assert.equal(moatLink(30, 9, 7, true, { recordMedianRocPct: 12, recordYears: 8 }).stableRocPct, 10.5);
  // At or below the cost of capital, or too short a record: no premium.
  assert.equal(moatLink(30, 9, 7, true, { recordMedianRocPct: 7, recordYears: 10 }).stableRocPct, 9);
  assert.equal(moatLink(30, 9, 7, true, { recordMedianRocPct: 40, recordYears: 2 }).stableRocPct, 9);
  assert.equal(moatLink(30, 9, 7, true, { recordMedianRocPct: 7, recordYears: 10 }).rating, 'Not assessed');
  // A scored assessment replaces the record rule.
  assert.equal(moatLink(20, 9, 7, false, { recordMedianRocPct: 52, recordYears: 10 }, 7).stableRocPct, 9);
});
