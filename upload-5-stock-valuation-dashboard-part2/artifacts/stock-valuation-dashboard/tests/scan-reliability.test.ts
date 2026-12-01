import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeScanAttempts, type ScanAttempt } from '../src/lib/scan-reliability';

const attempt = (id: string, status: ScanAttempt['status'], overrides: Partial<ScanAttempt> = {}): ScanAttempt => ({
  id, band: 'large', status, startedAt: '2026-10-01T12:00:00.000Z', updatedAt: '2026-10-01T12:00:00.000Z',
  finishedAt: null, universeCount: 10, rowsProcessed: 10, retryAttempts: 0, providerFailures: 0,
  valuationNoCalls: 0, note: null, ...overrides,
});

test('scan reliability includes interrupted and failed attempts in completion denominator', () => {
  const summary = summarizeScanAttempts([
    attempt('a', 'completed'),
    attempt('b', 'interrupted', { rowsProcessed: 4, retryAttempts: 2 }),
    attempt('c', 'failed', { rowsProcessed: 0 }),
    attempt('d', 'running'),
  ], Date.parse('2026-10-25T12:00:00.000Z'));
  assert.equal(summary.runs90d, 4);
  assert.equal(summary.completed90d, 1);
  assert.equal(summary.interrupted90d, 1);
  assert.equal(summary.failed90d, 1);
  assert.equal(summary.running90d, 1);
  assert.equal(summary.completionRate90d, 1 / 3);
  assert.equal(summary.retries90d, 2);
});

test('scan reliability excludes attempts older than 90 days', () => {
  const summary = summarizeScanAttempts([
    attempt('old', 'completed', { startedAt: '2026-06-01T12:00:00.000Z' }),
    attempt('recent', 'completed'),
  ], Date.parse('2026-10-25T12:00:00.000Z'));
  assert.equal(summary.runs90d, 1);
  assert.equal(summary.completionRate90d, 1);
});
