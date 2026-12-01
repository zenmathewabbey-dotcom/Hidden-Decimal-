// Version 5.19: calculateDynamicWACC, added to market.ts as written by the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDynamicWACC } from '../src/lib/stock-valuation/market';

const params = { yieldCurve: [0.05, 0.048, 0.045, 0.042, 0.04], beta: 1.2, equityRiskPremium: 0.05, costOfDebt: 0.06, taxRate: 0.21, equityWeight: 0.8, debtWeight: 0.2 };

test('one WACC per year of the curve: CAPM on that year\'s yield, constant after-tax debt', () => {
  const w = calculateDynamicWACC(params);
  assert.equal(w.length, 5);
  const kd = 0.06 * (1 - 0.21);
  params.yieldCurve.forEach((rf, i) => assert.ok(Math.abs(w[i] - (0.8 * (rf + 1.2 * 0.05) + 0.2 * kd)) < 1e-12));
  assert.ok(Math.abs(w[0] - 0.09748) < 1e-12, '0.8 x 11% + 0.2 x 4.74%');
  // Only the equity share of each yield change passes through.
  assert.ok(Math.abs((w[0] - w[4]) - 0.8 * 0.01) < 1e-12);
});

test('a flat curve gives the same WACC every year; an empty curve gives none', () => {
  const flat = calculateDynamicWACC({ ...params, yieldCurve: [0.045, 0.045, 0.045] });
  assert.equal(new Set(flat).size, 1);
  assert.deepEqual(calculateDynamicWACC({ ...params, yieldCurve: [] }), []);
});
