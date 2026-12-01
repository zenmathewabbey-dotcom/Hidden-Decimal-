// Version 5 decision rule (registered 16 Oct 2026): 20% margin of safety, data gate, Sell only far above the bull case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, DEFAULT_MARGIN_OF_SAFETY, type SummaryInputs } from '../src/components/valuation-summary';
import { modelCall, SELL_FAR_ABOVE_BULL, type Call } from '../src/components/at-a-glance';
import { decisionCall, type Quality } from '../src/lib/quality';
import { industryOf, simpleCall } from '../src/lib/industry-formula';
import { valuationIssues, isExtremeGap, EXTREME_GAP } from '../src/lib/valuation-diagnostics';
import { runDcf, dcfDefaults, defaultStableGrowthPct } from '../src/lib/valuation-engine';
import { bucketOf, startDates } from '../src/components/backtest-panel';
import { buildExport, exportFileName, HOLDOUT_FROM, DEVELOPMENT_DATES } from '../src/lib/backtest-export';

// Base value 215.72, bear 140, bull 277 (the GOOG report fixture), with the new default margin of safety.
const fixture: SummaryInputs = {
  price: 343.65,
  dcf: { perShare: 210, baseCaseValue: 215.72, low: 140, high: 277, terminalShare: 0.7, impliedExitMultiple: 3.6, evToFcf: 30, stableRocPct: 19.3, reliability: { score: 1, level: 'High', checks: [] }, runwayYears: null, capitalRaisedB: 0, dilutionPct: 0, breakevenYear: 1, horizon: 7 },
  safety: { earningsGrowthValue: 335, earningsBookCeiling: 79, marginOfSafety: DEFAULT_MARGIN_OF_SAFETY, priceToBook: 10.19 },
  revenueMultipleBase: 230, revenueMultipleWeighted: 225, revenueMultipleBear: 160, revenueMultipleBull: 290, priceImpliedGrowthPct: 7.8, startingGrowthPct: 10, exitMultiple: 6, currentEvRevenue: 6,
  company: { cls: 'mature', label: 'Mature', framework: 'DCF', reasons: [], auto: true, confidence: 'High', archetype: 'software', archetypeLabel: 'Software', support: 'full', method: 'DCF', cautions: [], drivers: [], tags: [] },
  dataQuality: { grade: 'A', label: 'Filings', mode: 'Full valuation', checks: [] }, marketMultipleWeighted: 225, peerEvRevenue: null, sotp: null, impliedMargin: null, targetMarginPct: 30, provenance: { loaded: true, symbol: 'TEST' },
};
const at = (price: number, extra: Partial<SummaryInputs> = {}): SummaryInputs => ({ ...fixture, price, ...extra });
const gradeC = { dataQuality: { grade: 'C' as const, label: 'Partial', mode: 'Indicative', checks: [] } };
const passing: Quality = { checks: [], passed: 5, applicable: 5, pass: true, deteriorating: false, summary: '5 of 5 quality checks pass', notes: [] };
const deteriorating: Quality = { checks: [{ key: 'revenue', label: 'Revenue holding up', status: 'fail', detail: 'Revenue is falling.' }], passed: 4, applicable: 5, pass: true, deteriorating: true, summary: '4 of 5 quality checks pass · deteriorating', notes: [] };

test('default margin of safety is 20%: buy level = 80% of the base value', () => {
  assert.equal(DEFAULT_MARGIN_OF_SAFETY, 0.2);
  const s = buildSummary({ ...fixture, safety: null });
  assert.ok(Math.abs(s.buyBelow - 215.72 * 0.8) < 1e-9);
  // The buy level now sits well above the bear case (140) instead of at it.
  assert.ok(s.buyBelow > s.conservative * 1.2);
});

test('stable-growth default is conservative and remains below the risk-free rate', () => {
  assert.equal(dcfDefaults.stableGrowthPct, '2.5');
  assert.equal(defaultStableGrowthPct(5.24), 2.5);
  assert.equal(defaultStableGrowthPct(2), 1.75);
});

test('Buy when the price is at or below 80% of base value and the data is verified', () => {
  const c = modelCall(at(170));
  assert.equal(c.action, 'Buy');
  assert.equal(c.dataVerified, true);
  assert.equal(decisionCall(c, passing, 170).action, 'Buy');
});

test('low confidence is a warning on the Buy, not a silent Hold', () => {
  const lowConfidence = at(170, { dcf: { ...fixture.dcf!, terminalShare: 0.9 } });
  assert.notEqual(buildSummary(lowConfidence).overall, 'High');
  const c = modelCall(lowConfidence);
  assert.equal(c.action, 'Buy');
  assert.match(c.lean ?? '', /low confidence/);
});

test('quality still decides: a cheap stock that fails quality or is deteriorating is a Hold', () => {
  const c = modelCall(at(170));
  assert.equal(decisionCall(c, { ...passing, pass: false, passed: 2 }, 170).action, 'Hold');
  const held = decisionCall(c, deteriorating, 170);
  assert.equal(held.action, 'Hold');
  assert.match(held.why ?? '', /Revenue is falling/);
  assert.equal(decisionCall(c, null, 170).action, 'Hold');
});

test('a Sell explains the actual failed deterioration test and both trigger conditions', () => {
  const c = modelCall(at(300));
  const result = decisionCall(c, deteriorating, 300);
  assert.equal(result.action, 'Sell');
  assert.match(result.why ?? '', /Revenue is falling/);
  assert.match(result.why ?? '', /both conditions/);
});

test('grade-C data gets a range-based value view, never a Buy/Hold/Sell recommendation', () => {
  const cheap = modelCall(at(170, gradeC));
  assert.equal(cheap.action, 'No call');
  assert.ok(cheap.valueView);
  assert.ok(Number.isNaN(cheap.buyBelow));
  assert.ok(Number.isNaN(cheap.sellAbove));
  assert.match(cheap.lean ?? '', /Value-only read/);
  assert.match(cheap.why ?? '', /not a Buy, Hold or Sell recommendation/);
  assert.equal(decisionCall(cheap, passing, 170).action, 'No call');
  const dear = modelCall(at(277 * 1.6, gradeC));
  assert.equal(dear.action, 'No call');
  assert.equal(dear.valueView, 'Above the strong case');
  assert.equal(decisionCall(dear, deteriorating, 277 * 1.6).action, 'No call');
});

test('extreme gaps keep a provisional value direction but never expose a rated call', () => {
  assert.equal(EXTREME_GAP, 3);
  const tooCheap = modelCall(at(60)); // value 3.6x the price
  assert.equal(tooCheap.action, 'No call');
  assert.ok(Number.isNaN(tooCheap.buyBelow));
  assert.ok(Number.isNaN(tooCheap.sellAbove));
  // Version 5.20: with verified data (grade A here) the gap is put down to the model's assumptions, not the data.
  assert.equal(tooCheap.valueView, 'Price is far below model value');
  assert.match(tooCheap.lean ?? '', /provisional value view/i);
  assert.match(tooCheap.why!, /model's assumptions/);
  const unverified = modelCall({ ...at(60), dataQuality: { ...at(60).dataQuality, grade: 'C' } });
  assert.equal(unverified.action, 'No call');
  assert.equal(unverified.valueView, 'Price is far below model value');
  const tooDear = modelCall(at(700)); // value under a third of the price
  assert.equal(tooDear.action, 'No call');
  assert.equal(tooDear.valueView, 'Price is far above model value');
  assert.equal(decisionCall(tooDear, deteriorating, 700).action, 'No call');
  assert.equal(isExtremeGap(215.72, 72), false);
  assert.equal(isExtremeGap(215.72, 71), true);
  assert.equal(simpleCall(215.72, 60), 'No value');
  assert.equal(simpleCall(100, 70), 'Undervalued');
});

test('Sell only when the price is more than 1.5x the bull-case value', () => {
  assert.equal(SELL_FAR_ABOVE_BULL, 1.5);
  const justAbove = modelCall(at(350)); // 1.26x the bull case of 277
  assert.equal(justAbove.action, 'Hold');
  assert.match(justAbove.lean ?? '', /^expensive/);
  const farAbove = modelCall(at(277 * 1.51));
  assert.equal(farAbove.action, 'Sell');
});

test('above the bull case and deteriorating is a Sell; merely above base value and deteriorating is not', () => {
  const aboveBull = modelCall(at(350));
  const sold = decisionCall(aboveBull, deteriorating, 350);
  assert.equal(sold.action, 'Sell');
  assert.equal(sold.changed, 'Deteriorating');
  assert.equal(decisionCall(aboveBull, passing, 350).action, 'Hold');
  const dontAdd = modelCall(at(250)); // above 1.1x base (237) but below the bull case (277)
  assert.equal(dontAdd.action, 'Hold');
  assert.equal(decisionCall(dontAdd, deteriorating, 250).action, 'Hold');
});

test('the decision layer leaves a legacy call without dataVerified unchanged in kind', () => {
  const legacy: Call = { action: 'Hold', lean: 'expensive', why: '', buyBelow: 100, sellAbove: 150, tone: 'bad' };
  assert.equal(decisionCall(legacy, deteriorating, 160).action, 'Sell');
  assert.equal(decisionCall({ ...legacy, dataVerified: false }, deteriorating, 160).action, 'Hold');
});

test('blank required cash-flow inputs are missing, never a silent 0', () => {
  const base = { price: 100, revenueB: 50, sharesB: 1, cashB: 5, debtB: 10, years: 5, growthPct: 5, exitMultiple: 3 };
  const f = { ...dcfDefaults, marginNowPct: '20', marginTargetPct: '20' };
  assert.ok(Number.isFinite(runDcf(base, f).perShare));
  for (const field of ['beta', 'taxPct', 'marginNowPct', 'marginTargetPct', 'salesToCapital', 'riskFreePct', 'erpPct'] as const) {
    assert.ok(Number.isNaN(runDcf(base, { ...f, [field]: '' }).perShare), `${field} blank should give no value`);
  }
  // A blank target for sales-to-capital still means "no change", as before.
  assert.ok(Number.isFinite(runDcf(base, { ...f, salesToCapitalTarget: '' }).perShare));
});

test('diagnostics name the missing inputs and the extreme gap', () => {
  const common = { loaded: true, grade: 'A', checks: [], industry: 'mature', specialKind: null, special: null };
  const missing = valuationIssues({ ...common, value: Number.NaN, price: 50, missingDcfInputs: ['operating margin today', 'target operating margin'] });
  assert.deepEqual(missing.map((i) => i.code), ['MODEL_INPUTS_REQUIRED']);
  assert.match(missing[0].message, /operating margin today, target operating margin/);
  const gap = valuationIssues({ ...common, value: 232.48, price: 12.05 });
  assert.deepEqual(gap.map((i) => i.code), ['EXTREME_GAP']);
  assert.deepEqual(valuationIssues({ ...common, value: 120, price: 100 }), []);
});

test('backtest buckets: an expensive hold is on the sell side, an unverified lean buy on the buy side', () => {
  assert.equal(bucketOf('Hold', 'expensive · priced above modeled range'), 'Lean sell');
  assert.equal(bucketOf('Hold', 'lean buy · data unverified'), 'Lean buy');
  assert.equal(bucketOf('Buy', 'below the buy level · low confidence'), 'Buy');
  assert.equal(bucketOf('No call', 'check data'), 'No call');
});

test('missing cash-flow inputs give no value and No call, even when market multiples would give one', () => {
  const missing = at(110, { missingInputs: ['operating margin today', 'target operating margin'] });
  const s = buildSummary(missing);
  assert.equal(s.exploratory, true);
  assert.ok(Number.isNaN(s.base));
  assert.match(s.headline, /Cash-flow inputs missing/);
  const c = modelCall(missing);
  assert.equal(c.action, 'No call');
  assert.equal(c.lean, 'inputs missing');
  assert.equal(decisionCall(c, deteriorating, 110).action, 'No call');
  assert.equal(simpleCall(s.base, 110), 'No value');
});

test('negative cash-flow value explains why a revenue multiple cannot support a call', () => {
  const x = at(61.39, {
    dcf: {
      ...fixture.dcf!, perShare: -95.78, baseCaseValue: -95.78,
      reliability: { score: 0.4, level: 'Low', checks: [true, true, false, false, false].map((pass, i) => ({ label: `check ${i + 1}`, pass })) },
    },
    revenueMultipleBase: 150.96,
    revenueMultipleWeighted: Number.NaN,
    peerEvRevenue: null,
    salesToCapital: { used: 0.24, history: [0.24], exAcquisitions: null },
    startingGrowthPct: 40,
    targetMarginPct: 10,
  });
  const c = modelCall(x);
  assert.equal(c.action, 'No call');
  assert.equal(c.lean, 'cash-flow value unsupported');
  assert.match(c.why, /does not support a positive value/);
  assert.match(c.why, /2 of 5 integrity checks/);
  assert.match(c.why, /\$4\.17 invested for each \$1 of added annual revenue/);
  assert.match(c.why, /market comparison, not cash-flow-supported value/);
});

test('software remains a growth business when short margin history is volatile', () => {
  assert.equal(industryOf('software', { cyclical: true, growth: true }), 'growth');
  assert.equal(industryOf('industrial', { cyclical: true }), 'cyclical');
});

test('backtest export counts development and hold-out rows; development dates stay before the hold-out', () => {
  const row = (symbol: string, asOf: string) => ({ symbol, asOf } as unknown as Parameters<typeof buildExport>[0][number]);
  const e = buildExport([row('AAPL', '2016-10-15'), row('KO', '2016-10-15'), row('AAPL', '2021-10-15')], '2026-10-20T10:00:00.000Z');
  assert.equal(e.format, 'evl-backtest-export');
  assert.deepEqual(e.counts, { rows: 3, development: 2, holdout: 1, tickers: 2, dates: 2 });
  assert.equal(exportFileName(e.exportedAt), 'evl-backtest-2026-10-20.json');
  const dev = startDates(DEVELOPMENT_DATES.first, DEVELOPMENT_DATES.count, 1);
  assert.deepEqual(dev, ['2015-10-15', '2016-10-15', '2017-10-15', '2018-10-15', '2019-10-15']);
  assert.ok(dev.every((d) => d < HOLDOUT_FROM));
});

test('strong quality does not override a price more than 1.5x the bull-case value', () => {
  const far = modelCall(at(277 * 1.6)); // a Sell before the quality layer
  assert.equal(far.action, 'Sell');
  const allPass: Quality = { checks: [], passed: 5, applicable: 5, pass: true, deteriorating: false, summary: '5 of 5 quality checks pass', notes: [] };
  const stillSell = decisionCall(far, allPass, 277 * 1.6);
  assert.equal(stillSell.action, 'Sell');
  assert.equal(stillSell.changed, null);
  // Quality is a separate business assessment and cannot erase an extreme valuation signal.
  assert.equal(decisionCall(far, { ...allPass, passed: 4, summary: '4 of 5 quality checks pass' }, 277 * 1.6).action, 'Sell');
  assert.equal(decisionCall(far, null, 277 * 1.6).action, 'Sell');
  assert.equal(decisionCall(far, { ...allPass, passed: 2, applicable: 2 }, 277 * 1.6).action, 'Sell');
  // Deteriorating businesses above the bull case still become a Sell.
  assert.equal(decisionCall(modelCall(at(350)), deteriorating, 350).action, 'Sell');
});
