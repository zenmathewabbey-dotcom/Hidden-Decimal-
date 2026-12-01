import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePredictionSnapshots, parsePredictionSnapshotExport } from '@/lib/prediction-ledger';
import type { PredictionSnapshot } from '@/components/backtest-panel';

const snapshot = (id: string): PredictionSnapshot => ({
  id,
  modelVersion: 'test-model',
  recordedAt: '2026-01-02T03:04:05.000Z',
  signalDate: '2026-01-01',
  signalPriceDate: '2026-01-01',
  signalPrice: 100,
  entryDate: '2026-01-02',
  entryPrice: 101,
  informationCutoffExclusive: '2026-01-02',
  dataRetrievedAt: null,
  financialInputs: { revenueB: 50, sharesB: 2, cashB: 3, debtB: 4 },
  sources: [{ field: 'revenue', periodEnd: '2025-09-30', filed: '2025-11-01', form: '10-Q' }],
  valuationCall: 'Buy',
  qualityAdjustedCall: 'Buy',
  valuePerShare: 120,
});

test('snapshot import accepts the versioned export and validates complete records', () => {
  const parsed = parsePredictionSnapshotExport(JSON.stringify({
    format: 'hidden-decimal-prediction-ledger',
    version: 1,
    snapshots: [snapshot('a')],
  }));
  assert.equal(parsed.error, null);
  assert.deepEqual(parsed.snapshots, [snapshot('a')]);
});

test('snapshot import rejects unsupported, malformed, or oversized exports without partial import', () => {
  assert.match(parsePredictionSnapshotExport('not json').error ?? '', /valid JSON/);
  assert.match(parsePredictionSnapshotExport(JSON.stringify({ format: 'other', version: 1, snapshots: [] })).error ?? '', /supported/);
  assert.match(parsePredictionSnapshotExport(JSON.stringify({
    format: 'hidden-decimal-prediction-ledger', version: 1, snapshots: [{ ...snapshot('a'), valuePerShare: '120' }],
  })).error ?? '', /invalid fields/);
  assert.match(parsePredictionSnapshotExport(' '.repeat(10_000_001)).error ?? '', /10 MB/);
});

test('snapshot merge appends new IDs and keeps existing records on collisions', () => {
  const old = snapshot('same');
  const imported = snapshot('same');
  imported.valuationCall = 'Sell';
  const merged = mergePredictionSnapshots([old], [imported, snapshot('new')]);
  assert.equal(merged.imported, 1);
  assert.equal(merged.skipped, 1);
  assert.deepEqual(merged.snapshots, [old, snapshot('new')]);
});
