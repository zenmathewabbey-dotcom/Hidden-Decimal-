import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unavailableMarketContext } from '../src/lib/stock-valuation/market';

test('unavailable SEC market context retains the ticker and explicitly omits unsupported comparisons', () => {
  const context = unavailableMarketContext('aph', 'SEC access cooldown after HTTP 403');
  assert.equal(context.symbol, 'APH');
  assert.equal(context.peerSource, 'none');
  assert.equal(context.peers.length, 0);
  assert.equal(context.sic, null);
  assert.equal(context.segments, null);
  assert.match(context.notes[0], /SEC market context unavailable/);
  assert.match(context.notes[0], /quote and financial history are retained/);
});
