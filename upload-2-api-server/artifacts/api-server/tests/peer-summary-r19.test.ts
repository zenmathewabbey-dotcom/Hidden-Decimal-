// R19: weak peer matches are shown for reference only; the medians the model uses leave them out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peerSummary, type PeerRow } from '../src/lib/stock-valuation/market';

const peer = (symbol: string, evRevenue: number, beta: number, weak = false): PeerRow =>
  ({ symbol, name: symbol, revenueB: 10, revenueGrowth3yPct: 5, operatingMarginPct: 20, evRevenue, beta, score: 50, ...(weak ? { weak: true } : {}) });

test('peer medians leave weak matches out', () => {
  const weakOnly = peerSummary([peer('W1', 6, 1.7, true), peer('W2', 7, 1.6, true), peer('W3', 8, 1.8, true)]);
  assert.equal(weakOnly.evRevenue.count, 0);
  assert.equal(weakOnly.beta.count, 0);
  assert.equal(weakOnly.operatingMarginPct.median, null);
  const mixed = peerSummary([peer('A', 2, 1, false), peer('B', 3, 1, false), peer('C', 4, 1, false), peer('W', 40, 3, true)]);
  assert.equal(mixed.evRevenue.count, 3);
  assert.equal(mixed.evRevenue.median, 3);
  assert.equal(mixed.beta.median, 1);
});
