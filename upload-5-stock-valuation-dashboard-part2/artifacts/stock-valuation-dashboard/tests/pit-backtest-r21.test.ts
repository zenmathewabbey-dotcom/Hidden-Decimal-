// R21: point-in-time backtest (SEC data only): jobs, survivorship report and worst-case bound; and a carried-forward
// filing check shows as a warning, not a blank value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { jobsFromPit, rowsMatchReport, survivorshipRows, worstCaseBound, type PitReport } from '../src/lib/pit-backtest';
import PitSurvivorship from '../src/components/pit-survivorship';
import BacktestSimple from '../src/components/backtest-simple';
import { scorecard } from '../src/lib/scorecard';
import { forecastAccuracy, type BacktestRow } from '../src/components/backtest-panel';
import { assessDataQuality, type DataQualityInput } from '../src/lib/data-quality';
import { loadPredictionSnapshots, savePredictionSnapshot } from '../src/lib/prediction-ledger';
import { scanCohortPerformance, wilsonInterval } from '../src/lib/scan-performance';

const member = (cik: string, ticker: string | null, kind?: 'acquired' | 'bankruptcy' | 'other', date: string | null = null) => ({
  cik, name: `Co ${cik}`, floatB: 20, floatEnd: '2018-06-30', ticker, exchange: ticker ? 'NYSE' : null, status: ticker ? 'listed' as const : 'gone' as const,
  ...(kind ? { departure: { kind, date, evidence: `${kind} evidence` } } : {}),
});
const report: PitReport = { band: 'large', perDate: 5, universes: [
  { date: '2016-01-04', band: 'large', label: 'Large cap (public float over $10bn)', count: 300, sampleSize: 5, stoppedBefore: [], method: 'm',
    members: [member('1', 'AAA'), member('2', 'BBB'), member('3', null, 'bankruptcy', '2017-06-01'), member('4', null, 'acquired', '2018-02-01'), member('5', null, 'bankruptcy', '2022-01-01')] },
  { date: '2017-01-03', band: 'large', label: 'Large cap (public float over $10bn)', count: 310, sampleSize: 4, stoppedBefore: [{ cik: '9', name: 'Early', reason: 'x' }], method: 'm',
    members: [member('1', 'AAA'), member('6', 'CCC'), member('7', null, 'other'),
      { ...member('8', 'DDD'), bankruptcy: { kind: 'bankruptcy' as const, date: '2019-02-01', evidence: '8-K Item 1.03 filed 2019-02-01, while still listed' } }] },
] };

const row = (symbol: string, asOf: string, call2: string, ann: number | null, bench: number | null, extra: Partial<BacktestRow> = {}) => ({
  symbol, asOf, name: symbol, businessType: '', archetype: 'software', call: call2, lean: null, call2, lean2: null, changed: null, quality: null, qualityPass: null, deteriorating: null,
  base: 100, priceThen: 80, error: null,
  outcome: ann == null ? null : { start: asOf, end: '2019-01-04', years: 3, priceThen: 80, priceNow: 100, returnPct: 0, benchmarkReturnPct: 0, excessPct: 0, annualizedPct: ann, benchmarkAnnualizedPct: bench, complete: true },
  ...extra,
}) as unknown as BacktestRow;

test('forecast accuracy compares implied operating income with reported results and a no-change baseline', () => {
  const rows = [1, 2, 3].map((i) => row(`T${i}`, '2016-01-04', 'Hold', null, null, {
    baseRevB: 100,
    baseMarginPct: 10,
    fcRevB: 110,
    fcMarginPct: 12,
    realized: { fy: 2019, end: '2019-12-31', revenueB: 100, marginPct: 10 },
  }));
  const result = forecastAccuracy(rows).find((group) => group.label === 'All');
  assert.ok(result);
  assert.equal(result.eN, 3);
  assert.ok(Math.abs(result.operatingIncomeBias! + 0.032) < 1e-12);
  assert.ok(Math.abs(result.operatingIncomeMae! - 0.032) < 1e-12);
  assert.equal(result.operatingIncomeNaiveMae, 0);
});

test('jobs: one valuation per listed company in each date\'s sample', () => {
  assert.deepEqual(jobsFromPit(report), [{ symbol: 'AAA', date: '2016-01-04' }, { symbol: 'BBB', date: '2016-01-04' }, { symbol: 'AAA', date: '2017-01-03' }, { symbol: 'CCC', date: '2017-01-03' }, { symbol: 'DDD', date: '2017-01-03' }]);
});

test('the report belongs to the run only if every row is one of its jobs', () => {
  assert.equal(rowsMatchReport(report, [row('AAA', '2016-01-04', 'Buy', 10, 8)]), true);
  assert.equal(rowsMatchReport(report, [row('AAA', '2016-01-04', 'Buy', 10, 8), row('MSFT', '2016-01-04', 'Buy', 10, 8)]), false, 'a list run on the same dates');
  assert.equal(rowsMatchReport(report, []), false);
  assert.equal(rowsMatchReport(null, [row('AAA', '2016-01-04', 'Buy', 10, 8)]), false);
});

test('survivorship rows: valued, listed but not valued, and gone by reason', () => {
  const rows = [
    { symbol: 'AAA', asOf: '2016-01-04', error: null, base: 120 },
    { symbol: 'BBB', asOf: '2016-01-04', error: 'Lookup failed: no price', base: null },
    { symbol: 'AAA', asOf: '2017-01-03', error: null, base: 130 },
    { symbol: 'CCC', asOf: '2017-01-03', error: null, base: 40 },
  ];
  const t = survivorshipRows(report, rows);
  assert.deepEqual(t[0], { date: '2016-01-04', band: 'Large cap (public float over $10bn)', universe: 300, sample: 5, valued: 1, notValued: 1, acquired: 1, bankruptcy: 2, other: 0, stoppedBefore: 0 });
  assert.deepEqual(t[1], { date: '2017-01-03', band: 'Large cap (public float over $10bn)', universe: 310, sample: 4, valued: 2, notValued: 1, acquired: 0, bankruptcy: 0, other: 1, stoppedBefore: 1 });
});

test('worst case: the scorecard\'s Buys, with bankruptcies in the holding period added at a total loss against their own date\'s S&P 500', () => {
  const rows = [
    row('AAA', '2016-01-04', 'Buy', 14, 10), row('BBB', '2016-01-04', 'Hold', 5, 10),
    row('AAA', '2017-01-03', 'Buy', 14, 12), row('CCC', '2017-01-03', 'Buy', 10, 12),
    row('MSFT', '2016-01-04', 'Buy', 90, 10), // not in the report
  ];
  const b3 = worstCaseBound(report, rows, 3);
  // The scorecard's figure: 2016 +4; 2017 mean(+2, -2) = 0; average over dates +2.
  assert.equal(b3.buys, 3);
  assert.equal(b3.meanExcess, 2);
  // In 3 years: Co 3 (2016, gone, bankrupt 2017) and DDD (2017, listed, bankrupt 2019, not valued). Co 5 (2022) is not.
  assert.equal(b3.bankruptInHorizon, 2);
  assert.equal(b3.listedNotValued, 1);
  // 2016: mean(+4, -100-10) = -53; 2017: mean(+2, -2, -100-12) = -112/3; average over dates.
  assert.ok(Math.abs(b3.worstExcess! - (-53 + -112 / 3) / 2) < 1e-12);
  assert.equal(worstCaseBound(report, rows, 10).bankruptInHorizon, 3);
  // A listed company that went bankrupt but was valued with a finished result is already in the scorecard.
  assert.equal(worstCaseBound(report, [...rows, row('DDD', '2017-01-03', 'Hold', -60, 12)], 3).bankruptInHorizon, 1);
  // No finished rows on a date: its bankruptcies cannot be set against the S&P 500 and are reported as left out.
  const only2017 = worstCaseBound(report, rows.filter((r) => r.asOf === '2017-01-03'), 3);
  assert.equal(only2017.unknownMarket, 1);
  assert.equal(worstCaseBound(report, [], 3).worstExcess, null);
  // The mean matches the scorecard's own first test on the same rows.
  const card = scorecard(rows.filter((r) => r.symbol !== 'MSFT'), 3).find((r) => r.industry === 'all')!;
  assert.ok(Math.abs(card.beat.value! - b3.meanExcess!) < 1e-12);
});

test('the report says what the free data cannot see', () => {
  const html = renderToStaticMarkup(createElement(PitSurvivorship, { report, rows: [row('AAA', '2016-01-04', 'Buy', 14, 10)], horizon: 3 }));
  assert.match(html, /Survivorship check/);
  assert.match(html, /44% of the sampled companies are no longer listed/);
  assert.match(html, /Worst case at 3 years/);
  assert.match(html, /1 company in the sample had already left before the start date/);
  assert.match(html, /Alphabet shares/);
  assert.match(html, /Gone: acquired or merged/);
  assert.match(html, /1 company still listed today filed for bankruptcy/);
  const fullHtml = renderToStaticMarkup(createElement(PitSurvivorship, { report: { ...report, fullUniverse: true }, rows: [row('AAA', '2016-01-04', 'Buy', 14, 10)], horizon: 3 }));
  assert.match(fullHtml, /full selected point-in-time band/);
  assert.match(fullHtml, /Included/);
});

test('the Backtest tab focuses on a full historical market scan and compares each result with the S&P 500', () => {
  const props = { running: false, progress: { done: 0, total: 0, current: null }, onRun: () => {}, onStop: () => {}, onOpen: () => {} };
  const empty = renderToStaticMarkup(createElement(BacktestSimple, { ...props, rows: [] }));
  assert.match(empty, /Scan a market on a past date/);
  assert.match(empty, /All large \+ small caps/);
  assert.match(empty, /Full U\.S\. market/);
  const runningHtml = renderToStaticMarkup(createElement(BacktestSimple, {
    ...props, running: true, progress: { done: 5, total: 10, current: 'ABC' }, rows: [],
  }));
  assert.match(runningHtml, /role="progressbar" aria-label="Valuing companies"/);
  assert.match(runningHtml, /50%/);
  assert.match(runningHtml, /estimating completion time/);
  assert.doesNotMatch(empty, /Advanced: Test the model across companies/);
  assert.doesNotMatch(empty, /Development dates|Companies per date/);
  assert.match(empty, /Choose a past date and market coverage to start the backtest/);
  const rows = [row('AAA', '2016-01-04', 'Buy', 14, 10), row('AAA', '2017-01-03', 'Buy', 14, 12)];
  const resultHtml = renderToStaticMarkup(createElement(BacktestSimple, { ...props, rows, pit: report }));
  assert.match(resultHtml, /data-testid="pit-survivorship"/);
  assert.match(resultHtml, /data-testid="backtest-table"/);
  assert.match(resultHtml, /data-testid="scan-performance"/);
  assert.match(resultHtml, /No-call diagnostic cohort/);
  assert.match(resultHtml, /not a probability of future outperformance/);
  assert.match(resultHtml, /S&amp;P \/ yr/);
  assert.match(resultHtml, /Valuation/);
  const unrelatedRun = renderToStaticMarkup(createElement(BacktestSimple, { ...props, rows: [...rows, row('MSFT', '2016-01-04', 'Buy', 9, 10)], pit: report }));
  assert.doesNotMatch(unrelatedRun, /data-testid="pit-survivorship"/, 'survivorship details only match their own run');
  assert.match(renderToStaticMarkup(createElement(BacktestSimple, { ...props, rows: [], blocked: true })), /A stock scan is running/);
});

test('scan cohort summary uses equal-weight total returns, separates no-calls, and excludes incomplete outcomes', () => {
  const outcome = (returnPct: number, benchmarkReturnPct: number, complete = true) => ({
    start: '2020-01-03', end: '2021-01-04', years: 1, priceThen: 100, priceNow: 100,
    returnPct, benchmarkReturnPct, excessPct: returnPct - benchmarkReturnPct,
    annualizedPct: returnPct, benchmarkAnnualizedPct: benchmarkReturnPct, complete,
  });
  const rows = [
    { ...row('BUY1', '2020-01-02', 'Buy', null, null), outcomes: { '1': outcome(20, 10) } },
    { ...row('BUY2', '2020-01-02', 'Buy', null, null), outcomes: { '1': outcome(-10, 0) } },
    { ...row('NC1', '2020-01-02', 'No call', null, null), outcomes: { '1': outcome(5, 10) } },
    { ...row('NC2', '2020-01-02', 'No call', null, null), outcomes: { '1': outcome(50, 10, false) } },
    { ...row('HOLD', '2020-01-02', 'Hold', null, null), outcomes: { '1': outcome(50, 10) } },
  ] as unknown as BacktestRow[];
  const buy = scanCohortPerformance(rows, 1, 'Buy');
  assert.equal(buy.groupSize, 2);
  assert.equal(buy.n, 2);
  assert.equal(buy.avgTotalReturnPct, 5);
  assert.equal(buy.avgBenchmarkReturnPct, 5);
  assert.equal(buy.avgExcessPct, 0);
  assert.equal(buy.beatCount, 1);
  assert.equal(buy.beatRatePct, 50);
  assert.ok(buy.beatRateCi95Pct && buy.beatRateCi95Pct[0] < 50 && buy.beatRateCi95Pct[1] > 50);
  const noCall = scanCohortPerformance(rows, 1, 'No call');
  assert.equal(noCall.groupSize, 2);
  assert.equal(noCall.n, 1);
  assert.equal(noCall.incomplete, 1);
  assert.equal(noCall.avgExcessPct, -5);
  assert.equal(scanCohortPerformance(rows, 1, 'Buy').groupSize, 2, 'Hold is not mixed into either cohort');
  assert.deepEqual(wilsonInterval(0, 0), null);
});

test('prediction snapshots append once and a rerun never overwrites the original call', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
  try {
    const snapshot = {
      id: 'run-1:ABC@2020-01-02', modelVersion: 'v1', recordedAt: '2020-01-03T00:00:00.000Z',
      signalDate: '2020-01-02', signalPriceDate: '2020-01-02', signalPrice: 10,
      entryDate: '2020-01-03', entryPrice: 11, informationCutoffExclusive: '2020-01-02',
      dataRetrievedAt: '2020-01-03T00:00:00.000Z', financialInputs: { revenueB: 1, sharesB: 2, cashB: 3, debtB: 4 },
      sources: [], valuationCall: 'Undervalued', qualityAdjustedCall: 'Buy', valuePerShare: 15,
    };
    assert.equal(savePredictionSnapshot(snapshot), true);
    assert.equal(savePredictionSnapshot({ ...snapshot, valuationCall: 'Fairly valued' }), true);
    assert.deepEqual(loadPredictionSnapshots().map((item) => item.valuationCall), ['Undervalued']);
    assert.equal(savePredictionSnapshot({ ...snapshot, id: 'run-2:ABC@2020-01-02', valuationCall: 'Fairly valued' }), true);
    assert.deepEqual(loadPredictionSnapshots().map((item) => item.valuationCall), ['Undervalued', 'Fairly valued']);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete (globalThis as typeof globalThis & { localStorage?: Storage }).localStorage;
  }
});

test('a filing check carried forward is a warning (grade B), not a withheld value (grade D)', () => {
  const quality: DataQualityInput = { loaded: true, price: 20, priceSource: { source: 'fixture', currency: 'USD' }, revenueB: 100, sharesB: 10, cashB: 20, debtB: 30,
    sources: ['Revenue (TTM)', 'Shares used in per-share value', 'Cash + short-term investments', 'Total debt'].map((field) => ({ field })), warnings: [], historyYears: 5 };
  assert.equal(assessDataQuality({ ...quality, warnings: ['Carried forward: Alphabet Inc.\'s filing check (the composition of long-term investments and the convertible preferred terms) was made against the 2026-06-30 balance sheet; the amounts are from the 2026-09-30 filing. Re-check by 2027-06-30.'] }).grade, 'B');
  assert.equal(assessDataQuality({ ...quality, warnings: ['Unreconciled long-term/nonmarketable investments: Alphabet Inc.\'s investments ...'] }).grade, 'D');
});
