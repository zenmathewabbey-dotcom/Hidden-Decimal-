import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { matchedAverageReturns } from '../src/lib/tracked-returns';
import TrackedStocksPanel from '../src/components/tracked-stocks-panel';
import { fetchWithNetworkRetry, TRACKED_NETWORK_RETRY_DELAYS_MS } from '../src/lib/network-retry';

test('tracked refresh retries transient connection failures with a longer backoff', async () => {
  let attempts = 0;
  const waits: number[] = [];
  const result = await fetchWithNetworkRetry(
    async () => {
      attempts += 1;
      if (attempts < 4) throw new TypeError('Failed to fetch');
      return 'ok';
    },
    TRACKED_NETWORK_RETRY_DELAYS_MS,
    async (ms) => { waits.push(ms); },
  );
  assert.equal(result, 'ok');
  assert.equal(attempts, 4);
  assert.deepEqual(waits, [1_000, 2_000, 5_000]);
});

test('tracked refresh does not retry ordinary API errors', async () => {
  let attempts = 0;
  await assert.rejects(fetchWithNetworkRetry(async () => {
    attempts += 1;
    throw new Error('HTTP 404: ticker not found');
  }, TRACKED_NETWORK_RETRY_DELAYS_MS, async () => {}), /ticker not found/);
  assert.equal(attempts, 1);
});

test('tracked refresh retries temporary HTTP 503 responses', async () => {
  let attempts = 0;
  const waits: number[] = [];
  const error = Object.assign(new Error('HTTP 503'), { status: 503 });
  const result = await fetchWithNetworkRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) throw error;
      return 'recovered';
    },
    TRACKED_NETWORK_RETRY_DELAYS_MS,
    async (ms) => { waits.push(ms); },
  );
  assert.equal(result, 'recovered');
  assert.deepEqual(waits, [1_000, 2_000]);
});

test('tracked-list and S&P summaries use paired equal-weighted returns, not sums', () => {
  const result = matchedAverageReturns([
    { trackedPct: 20, benchmarkPct: 10 },
    { trackedPct: -10, benchmarkPct: 0 },
    { trackedPct: null, benchmarkPct: 4 },
  ]);
  assert.deepEqual(result, { trackedPct: 5, benchmarkPct: 5, matchedCount: 2 });
});

test('non-finite or unmatched returns do not enter either average', () => {
  const result = matchedAverageReturns([
    { trackedPct: 12, benchmarkPct: 4 },
    { trackedPct: 8, benchmarkPct: null },
    { trackedPct: Number.NaN, benchmarkPct: 2 },
  ]);
  assert.deepEqual(result, { trackedPct: 12, benchmarkPct: 4, matchedCount: 1 });
  assert.deepEqual(matchedAverageReturns([]), { trackedPct: null, benchmarkPct: null, matchedCount: 0 });
});

test('the tracker displays both aggregate summaries and explains their equal-weighted basis', () => {
  const html = renderToStaticMarkup(createElement(TrackedStocksPanel, {
    active: false,
    stocks: [{ ticker: 'ABC', name: 'Example', entryPrice: 100, addedAt: '2026-01-02T00:00:00.000Z', benchmarkEntryPrice: 500 }],
    onRemove: () => {},
  }));
  assert.match(html, /Tracked stocks · average price return/);
  assert.match(html, /S&amp;P 500 proxy \(SPY\) · same dates/);
  assert.match(html, /Both summaries are equal-weighted averages of matched stock\/benchmark pairs/);
  assert.match(html, /entry prices adjusted for later stock splits/);
});
