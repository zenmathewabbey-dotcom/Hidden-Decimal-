import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateForwardPe, projectModelEps } from '../src/lib/forward-pe';

test('forward P/E is price divided by positive expected EPS', () => {
  assert.deepEqual(calculateForwardPe(100, 5), { kind: 'available', value: 20 });
});

test('nonpositive expected earnings are not assigned a P/E', () => {
  assert.deepEqual(calculateForwardPe(100, 0), { kind: 'not-meaningful', reason: 'nonpositive-earnings' });
  assert.deepEqual(calculateForwardPe(100, -2), { kind: 'not-meaningful', reason: 'nonpositive-earnings' });
});

test('missing estimates and invalid prices remain unavailable', () => {
  assert.deepEqual(calculateForwardPe(100, null), { kind: 'unavailable', reason: 'missing-input' });
  assert.deepEqual(calculateForwardPe(0, 5), { kind: 'unavailable', reason: 'invalid-price' });
});

test('model EPS scales latest common earnings by year-one sales and after-tax margin change', () => {
  const estimate = projectModelEps({
    latestAnnualRevenueB: 100,
    latestAnnualNetIncomeCommonB: 10,
    latestAnnualOperatingMarginPct: 15,
    forecastRevenueB: 110,
    forecastOperatingMarginPct: 17,
    taxPct: 25,
    dilutedSharesB: 10,
  });
  assert.equal(estimate.kind, 'available');
  if (estimate.kind === 'available') {
    assert.ok(Math.abs(estimate.eps - 1.265) < 1e-12);
    assert.equal(estimate.netIncomeMarginPct, 11.5);
  }
});

test('model EPS fails closed when reported common earnings or share count is missing', () => {
  const estimate = projectModelEps({
    latestAnnualRevenueB: 100,
    latestAnnualNetIncomeCommonB: null,
    latestAnnualOperatingMarginPct: 15,
    forecastRevenueB: 110,
    forecastOperatingMarginPct: 17,
    taxPct: 25,
    dilutedSharesB: 10,
  });
  assert.deepEqual(estimate, { kind: 'unavailable', reason: 'Latest annual net income attributable to common shareholders is missing.' });
});
