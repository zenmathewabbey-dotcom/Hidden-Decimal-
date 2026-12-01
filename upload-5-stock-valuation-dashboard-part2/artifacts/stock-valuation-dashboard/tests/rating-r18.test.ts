// R18: 12-month price targets and ratings relative to the coverage universe (the scanned companies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LedgerRowInput } from '../../../lib/api-zod/src/ledger';
import { priceTarget, coverageThresholds, relativeRating, ratingPrices, rateCoverage, excessReturn, MIN_COVERAGE, COVERAGE_BUY_SHARE, COVERAGE_SELL_SHARE } from '../src/lib/rating';
import { withCoverageRatings, type ScanRow } from '../src/components/scanner-panel';
import { ledgerRow } from '../src/components/forward-test-panel';
import { buyGate } from '../src/lib/quality';
import ValueCard from '../src/components/value-card';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test('the price target rolls the value forward a year at the cost of equity, less the dividend', () => {
  const p = priceTarget(100, 80, 9, 2)!;
  near(p.target, 107);
  near(p.expectedReturnPct, (109 / 80 - 1) * 100);
  near(priceTarget(100, 80, 9)!.expectedReturnPct, (109 / 80 - 1) * 100, 1e-12);
  assert.equal(priceTarget(null, 80, 9), null);
  assert.equal(priceTarget(-5, 80, 9), null);
  assert.equal(priceTarget(100, 0, 9), null);
});

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ticker: `T${String(i).padStart(2, '0')}`, expectedReturnPct: 9 + i, costEquityPct: 9, rated: true, eligibleBuy: true }));

test('Buy is the top 30% of the coverage universe on return above the cost of equity, Sell the bottom 15%', () => {
  assert.equal(COVERAGE_BUY_SHARE, 0.3);
  assert.equal(COVERAGE_SELL_SHARE, 0.15);
  assert.equal(coverageThresholds(rows(MIN_COVERAGE - 1), 'x'), null, 'too few companies for a relative rating');
  const c = coverageThresholds([...rows(30), { ticker: 'U', expectedReturnPct: 99, costEquityPct: 9, rated: false }], 'test')!;
  assert.equal(c.n, 30, 'unrated companies do not move the thresholds');
  assert.equal(c.buyAbovePct, 21, 'the 9th best of 30 (excess 29 down to 21)');
  assert.equal(c.sellBelowPct, 3, 'the 4th worst (excess 0, 1, 2, 3)');
  assert.equal(relativeRating({ expectedReturnPct: 35, costEquityPct: 9, rated: true, eligibleBuy: true }, c), 'Buy');
  assert.equal(relativeRating({ expectedReturnPct: 35, costEquityPct: 9, rated: true, eligibleBuy: false }, c), 'Hold', 'cheap but fails the quality gate');
  assert.equal(relativeRating({ expectedReturnPct: 11, costEquityPct: 9, rated: true, eligibleBuy: true }, c), 'Sell');
  assert.equal(relativeRating({ expectedReturnPct: 20, costEquityPct: 9, rated: true, eligibleBuy: true }, c), 'Hold');
  assert.equal(relativeRating({ expectedReturnPct: 35, costEquityPct: 9, rated: false, eligibleBuy: true }, c), 'No call');
  // Risk-adjusted: a high-beta stock priced at its value is not ranked above a low-beta one priced at its value.
  near(excessReturn(priceTarget(100, 100, 13)!)!, 0);
  near(excessReturn(priceTarget(100, 100, 7)!)!, 0);
  const { ratings } = rateCoverage(rows(40), 'x');
  assert.equal([...ratings.values()].filter((r) => r === 'Buy').length, 12);
  assert.equal([...ratings.values()].filter((r) => r === 'Sell').length, 6);
  // Ties never push a scan past its quotas.
  const tied = Array.from({ length: 20 }, (_, i) => ({ ticker: `X${String(i).padStart(2, '0')}`, expectedReturnPct: i < 10 ? 20 : 10, costEquityPct: 9, rated: true, eligibleBuy: true }));
  const t = rateCoverage(tied, 'x').ratings;
  assert.equal([...t.values()].filter((r) => r === 'Buy').length, 6);
  assert.equal([...t.values()].filter((r) => r === 'Sell').length, 3);
  const prices = ratingPrices(priceTarget(100, 80, 9, 2)!, c);
  assert.ok(Math.abs(prices.buyBelow - 109 / (1 + (9 + 21) / 100)) < 1e-9);
});

const scanRow = (i: number, extra: Partial<ScanRow> = {}): ScanRow => ({ ticker: `T${String(i).padStart(2, '0')}`, name: `T${i}`, businessType: '', floatB: 20, price: 100, value: 100 + i, gap: i / 100, buyBelow: 80,
  call: 'Hold', overallCall: 'Hold', lean: null, confidence: 'High', dataGrade: 'A', error: null, expectedReturnPct: 9 + i, costEquityPct: 9, rated: true, eligibleBuy: true, priceTarget: 100 + i, ...extra });

test('a completed scan is rated against itself, and that is what the forward test records', () => {
  const all = [...Array.from({ length: 30 }, (_, i) => scanRow(i)), scanRow(99, { error: 'Lookup failed', overallCall: 'No call', rated: false })];
  const { rows: rated, coverage } = withCoverageRatings(all);
  assert.ok(coverage);
  assert.equal(rated.find((r) => r.ticker === 'T29')!.overallCall, 'Buy');
  assert.equal(rated.find((r) => r.ticker === 'T00')!.overallCall, 'Sell');
  assert.equal(rated.find((r) => r.ticker === 'T99')!.overallCall, 'No call', 'failed lookups untouched');
  near(rated.find((r) => r.ticker === 'T29')!.buyBelow!, 100 * 1.38 / (1 + (9 + coverage!.buyAbovePct) / 100));
  const small = Array.from({ length: 5 }, (_, i) => scanRow(i, { overallCall: 'Buy' }));
  assert.equal(withCoverageRatings(small).rows[0].overallCall, 'Buy', 'too small: the page call stands');
  const lr = ledgerRow(rated.find((r) => r.ticker === 'T29')!);
  assert.equal(lr.call, 'Buy');
  assert.equal(lr.expectedReturnPct, 38);
  assert.equal(lr.costEquityPct, 9);
  assert.equal(LedgerRowInput.parse(lr).priceTarget, 129);
});

test('the Buy gate mirrors the decision rule, without the price test', () => {
  const q = { pass: true, deteriorating: false, applicable: 5 } as never;
  assert.deepEqual(buyGate(q, { dataVerified: true, insufficientMarginHistory: false, proposalPending: false }), { eligible: true, reason: null });
  assert.equal(buyGate(q, { dataVerified: false, insufficientMarginHistory: false, proposalPending: false }).reason, 'data not verified');
  assert.equal(buyGate({ pass: true, deteriorating: true, applicable: 5 } as never, { dataVerified: true, insufficientMarginHistory: false, proposalPending: false }).reason, 'deteriorating');
  assert.equal(buyGate({ pass: false, deteriorating: false, applicable: 5 } as never, { dataVerified: true, insufficientMarginHistory: false, proposalPending: false }).reason, 'quality fails');
  assert.equal(buyGate(null, { dataVerified: true, insufficientMarginHistory: false, proposalPending: false }).reason, 'quality unproven');
  assert.equal(buyGate(q, { dataVerified: true, insufficientMarginHistory: false, proposalPending: true }).reason, 'corporate action pending');
  assert.match(buyGate(q, { dataVerified: true, insufficientMarginHistory: false, proposalPending: false, cashFlowSupported: false }).reason!, /no cash-flow support/);
});

test('the value card leads with the price target and expected return', () => {
  const call = { action: 'Buy' as const, lean: null, why: 'x', buyBelow: 90, sellAbove: 120, tone: 'good' as const };
  const html = renderToStaticMarkup(createElement(ValueCard, { symbol: 'T', name: 'T', asOf: null, industry: null, value: 100, price: 80, call, inputs: [], warnings: [], trust: 'na', target: { target: 107, expectedReturnPct: 36.25 }, relative: true }));
  assert.match(html, /12-month target/);
  assert.match(html, /\$107\.00/);
  assert.match(html, /\+36\.3%/);
  assert.match(html, /Sell above/);
});

test('a single page lookup agrees with the scan for the same company (no ties)', () => {
  const universe = Array.from({ length: 57 }, (_, i) => ({ ticker: `C${String(i).padStart(2, '0')}`, expectedReturnPct: 5 + ((i * 37) % 57) * 0.31, costEquityPct: 6 + (i % 7) * 0.5, rated: true, eligibleBuy: i % 5 !== 0 }));
  const { coverage, ratings } = rateCoverage(universe, 'x');
  for (const r of universe) assert.equal(relativeRating(r, coverage!), ratings.get(r.ticker), r.ticker);
});
