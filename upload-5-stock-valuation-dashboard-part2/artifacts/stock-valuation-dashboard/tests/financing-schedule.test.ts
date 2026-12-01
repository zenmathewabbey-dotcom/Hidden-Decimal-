import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateFinancing } from '../src/lib/financing-schedule';

const projection = [1, 2, 3, 4, 5, 6, 7].map((year) => ({ year, revenueB: 100, fcffB: year === 1 ? -10 : 2 }));
const base = {
  projection,
  initialCashB: 5,
  minCashPctRevenue: 0.05,
  debtTermYears: 2,
  debtRate: 0.08,
  equityIssuePriceBase: 10,
  costEquity: 0.1,
};

test('debt schedule funds interest and repayments and reports refinance sensitivity', () => {
  const noRefinance = simulateFinancing({ ...base, equityFundingPct: 0, refinancePct: 0 });
  const fullRefinance = simulateFinancing({ ...base, equityFundingPct: 0, refinancePct: 1 });
  assert.ok(noRefinance.totalCapitalRaisedB > 0);
  assert.ok(noRefinance.totalInterestB > 0);
  assert.ok(noRefinance.totalPrincipalRepaidB > 0);
  assert.equal(noRefinance.totalRefinancedB, 0);
  assert.ok(fullRefinance.totalRefinancedB > 0);
  assert.ok(fullRefinance.totalPrincipalRepaidB < noRefinance.totalPrincipalRepaidB);
  assert.ok(fullRefinance.endingDebtB > 0);
  assert.ok(fullRefinance.rows.every((row) => row.closingCashB >= 5 - 1e-9));
});

test('fairly priced debt is neutral in present value when interest and terminal debt are included', () => {
  for (const refinancePct of [0, 0.5, 1]) {
    const result = simulateFinancing({ ...base, equityFundingPct: 0, refinancePct });
    assert.ok(Math.abs(result.presentValueNetDebtFlowsB) < 1e-8, `refinance case ${refinancePct}`);
  }
});

test('all-equity funding models dilution while invalid debt terms fail explicitly', () => {
  const equity = simulateFinancing({ ...base, equityFundingPct: 1, refinancePct: 0 });
  assert.equal(equity.rows.reduce((sum, row) => sum + row.newDebtB, 0), 0);
  assert.ok(equity.totalNewSharesB > 0);
  assert.throws(() => simulateFinancing({ ...base, equityFundingPct: 1, refinancePct: 1.2 }), /Refinancing share/);
  assert.throws(() => simulateFinancing({ ...base, debtTermYears: 0, equityFundingPct: 0, refinancePct: 0 }), /Debt term/);
});
