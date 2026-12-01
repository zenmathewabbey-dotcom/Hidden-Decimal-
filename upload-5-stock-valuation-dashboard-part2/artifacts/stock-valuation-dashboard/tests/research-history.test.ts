import assert from 'node:assert/strict';
import test from 'node:test';
import { appendResearchSnapshot, latestSnapshotPair, snapshotDelta, type ResearchSnapshot } from '../src/lib/research-history';

const point = (id: string, symbol: string, savedAt: string, price: number): ResearchSnapshot => ({
  id, symbol, savedAt, reportedPeriodEnd: '2025-12-31', price, revenueB: 10, reportedMarginPct: 12, forecastGrowthPct: 8,
  forecastMarginPct: 15, modelValue: 20,
});

test('research history selects the two newest snapshots for the requested ticker only', () => {
  const history = [
    point('a', 'GOOG', '2026-01-01T00:00:00.000Z', 100),
    point('x', 'MSFT', '2026-03-01T00:00:00.000Z', 200),
    point('b', 'GOOG', '2026-02-01T00:00:00.000Z', 110),
  ];
  const pair = latestSnapshotPair(history, 'goog');
  assert.equal(pair.previous?.id, 'a');
  assert.equal(pair.current?.id, 'b');
});

test('research history appends without replacing an existing ID and reports numeric deltas', () => {
  const first = point('a', 'GOOG', '2026-01-01T00:00:00.000Z', 100);
  const next = point('b', 'GOOG', '2026-02-01T00:00:00.000Z', 110);
  assert.deepEqual(appendResearchSnapshot([first], first), [first]);
  assert.deepEqual(appendResearchSnapshot([first], next), [first, next]);
  assert.equal(snapshotDelta(110, 100), 10);
  assert.equal(snapshotDelta(null, 100), null);
});
