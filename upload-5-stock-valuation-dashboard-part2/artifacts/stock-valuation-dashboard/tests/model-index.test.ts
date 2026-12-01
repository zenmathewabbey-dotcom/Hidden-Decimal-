import assert from 'node:assert/strict';
import test from 'node:test';
import type { BacktestRow } from '../src/components/backtest-panel';
import { buildModelIndex, summarizeModelIndex } from '../src/lib/model-index';

function row({
  symbol, date = '2020-01-02', confidence = 'Medium', stock, spy = 10, eligible = true, call = 'Buy', complete = true,
}: {
  symbol: string; date?: string; confidence?: string | null; stock?: number; spy?: number;
  eligible?: boolean; call?: string; complete?: boolean;
}): BacktestRow {
  return {
    symbol, asOf: date, call2: call, eligibleBuy: eligible, confidence,
    outcomes: stock == null ? {} : { '3': { start: date, end: '2023-01-03', years: 3, priceThen: 10, priceNow: 10, returnPct: stock, benchmarkReturnPct: spy, excessPct: stock - spy, annualizedPct: 1, benchmarkAnnualizedPct: 1, complete } },
  } as BacktestRow;
}

test('model index compares the same eligible Buy basket with equal and ordinal confidence weights', () => {
  const cohorts = buildModelIndex([
    row({ symbol: 'HIGH', confidence: 'High', stock: 20 }),
    row({ symbol: 'LOW', confidence: 'Low', stock: -10 }),
    row({ symbol: 'HOLD', call: 'Hold', stock: 200 }),
    row({ symbol: 'BLOCKED', eligible: false, stock: 200 }),
  ]);
  assert.equal(cohorts.length, 1);
  assert.equal(cohorts[0].signals, 2);
  assert.equal(cohorts[0].equalWeight?.totalReturnPct, 5);
  assert.ok(Math.abs(cohorts[0].confidenceTilted!.totalReturnPct - (20 * 1.25 - 10 * 0.5) / 1.75) < 1e-12);
  assert.equal(cohorts[0].equalWeight?.benchmarkReturnPct, 10);
});

test('one incomplete eligible outcome leaves the whole signal-date basket unresolved', () => {
  const cohorts = buildModelIndex([
    row({ symbol: 'GOOD', stock: 20 }),
    row({ symbol: 'MISSING', stock: 5, complete: false }),
  ]);
  assert.equal(cohorts[0].unresolved, 1);
  assert.equal(cohorts[0].equalWeight, null);
  assert.equal(cohorts[0].confidenceTilted, null);
  assert.equal(summarizeModelIndex(cohorts).scoredCohorts, 0);
});

test('results are summarized across dates as equally weighted signal-date cohorts', () => {
  const cohorts = buildModelIndex([
    row({ symbol: 'A', date: '2020-01-02', stock: 20, spy: 10 }),
    row({ symbol: 'B', date: '2021-01-04', stock: 0, spy: 10 }),
  ]);
  const summary = summarizeModelIndex(cohorts);
  assert.equal(summary.cohorts, 2);
  assert.equal(summary.scoredCohorts, 2);
  assert.equal(summary.signals, 2);
  assert.equal(summary.equalWeight.totalReturnPct, 10);
  assert.equal(summary.equalWeight.excessPct, 0);
});
