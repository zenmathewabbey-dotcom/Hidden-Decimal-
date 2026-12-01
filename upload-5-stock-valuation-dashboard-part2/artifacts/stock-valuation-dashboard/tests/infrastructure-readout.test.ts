import assert from 'node:assert/strict';
import test from 'node:test';
import { infrastructureMetrics } from '../src/components/infrastructure-readout';

test('infrastructure readout keeps backlog coverage separate from revenue and computes debt metrics', () => {
  const metrics = infrastructureMetrics({
    revenueB: 7.59,
    cashB: 5.539,
    debtB: 35.289,
    profile: {
      backlogB: 103.7,
      nonRecourseDebtB: 3.663,
      leaseLiabilityB: 16.319,
      operatingCashFlowB: 3.058,
      capexB: 0.5,
      freeCashFlowB: 2.558,
      operatingMarginHistory: [
        { fy: 2024, end: '2024-12-31', value: 16.92 },
        { fy: 2025, end: '2025-12-31', value: -0.9 },
      ],
    },
  });
  assert.ok(Math.abs(metrics.backlogCoverage! - 13.6627) < 0.001);
  assert.ok(Math.abs(metrics.debtToRevenue! - 4.6495) < 0.001);
  assert.ok(Math.abs(metrics.netDebtB - 29.75) < 0.001);
  assert.deepEqual(metrics.marginRange, { low: -0.9, high: 16.92 });
});

test('infrastructure readout leaves unavailable backlog coverage blank', () => {
  const metrics = infrastructureMetrics({
    revenueB: 7.59,
    cashB: 5.539,
    debtB: 35.289,
    profile: {
      backlogB: null,
      nonRecourseDebtB: null,
      leaseLiabilityB: null,
      operatingCashFlowB: null,
      capexB: null,
      freeCashFlowB: null,
      operatingMarginHistory: [],
    },
  });
  assert.equal(metrics.backlogCoverage, null);
  assert.equal(metrics.marginRange, null);
});
