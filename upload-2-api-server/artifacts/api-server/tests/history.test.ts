// Regression tests for historical prices and risk. Run with `pnpm --filter @workspace/api-server test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustEntryPriceForSplits, entryDateStatus, priceOn, splitAdjustedPrice, splitFactorAfter, riskOf } from '../src/lib/stock-valuation/history';

const ts = (d: string) => Date.parse(d + 'T14:30:00Z') / 1000;

test('a future next-session close stays pending instead of failing historical entry validation', () => {
  assert.equal(entryDateStatus('2026-10-26', '2026-10-23', '2026-10-25'), 'pending');
  assert.equal(entryDateStatus('2026-10-24', '2026-10-23', '2026-10-25'), 'ready');
  assert.equal(entryDateStatus('2026-10-23', '2026-10-23', '2026-10-25'), 'invalid');
  assert.equal(entryDateStatus('2026-02-30', '2026-10-23', '2026-10-25'), 'invalid');
});

test('a historical price is undone for later splits (Apple, 2017, before its 4-for-1 split)', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ chart: { result: [{
    timestamp: [ts('2017-10-09'), ts('2017-10-10'), ts('2017-10-11'), ts('2020-09-01')],
    events: { splits: { a: { date: ts('2020-08-31'), numerator: 4, denominator: 1 }, b: { date: ts('2010-01-04'), numerator: 2, denominator: 1 } } },
    indicators: { quote: [{ close: [38.5, 38.97, 40, 134] }], adjclose: [{ adjclose: [36, 36.4, 37, 130] }] } }] } }), { status: 200 })) as typeof fetch;
  try {
    const bar = await priceOn('AAPL', '2017-10-10');
    assert.ok(Math.abs(bar.close - 155.88) < 1e-9, `got ${bar.close}`);
    assert.equal(bar.nextTradingDate, '2017-10-11');
    assert.equal(bar.nextTradingClose, 160, 'the entry close is expressed in the same pre-split share units');
    assert.equal(await adjustEntryPriceForSplits('AAPL', 400, '2017-10-10'), 100);
  } finally { globalThis.fetch = real; }
});

test('reverse splits and multiple splits combine', () => {
  assert.equal(splitFactorAfter([{ date: '2021-08-02', factor: 1 / 8 }, { date: '2023-01-04', factor: 2 }], '2017-01-01'), 0.25);
  assert.equal(splitFactorAfter([{ date: '2016-01-01', factor: 4 }], '2017-01-01'), 1);
  assert.equal(splitAdjustedPrice(400, [{ date: '2020-08-31', factor: 4 }], '2017-01-01'), 100);
  assert.equal(splitAdjustedPrice(100, [{ date: '2020-08-31', factor: 4 }], '2020-08-31'), 100, 'a split on the entry date does not change the basis');
});

test('beta is 1 for a stock that moves exactly with the market, 2 for twice the moves', () => {
  const market = Array.from({ length: 24 }, (_, i) => ({ month: `20${10 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, r: ((i * 7) % 11 - 5) / 100 }));
  const k = (m: typeof market) => m.map((x) => ({ m: x.month, r: x.r }));
  const r1 = riskOf(k(market), k(market))!;
  assert.ok(Math.abs((r1.beta ?? 0) - 1) < 1e-9);
  const r2 = riskOf(k(market).map((x) => ({ ...x, r: 2 * x.r })), k(market))!;
  assert.ok(Math.abs((r2.beta ?? 0) - 2) < 1e-9);
});
