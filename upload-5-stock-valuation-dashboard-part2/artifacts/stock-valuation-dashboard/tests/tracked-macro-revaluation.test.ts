import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketContext } from '@/lib/assumptions';
import { requiresInvestmentReview, revalueTrackedStock, type FreshCompanyQuote } from '@/lib/tracked-macro-revaluation';
import type { TrackedStock } from '@/lib/tracked-stocks-storage';
import { simpleCall } from '@/lib/industry-formula';
import { dcfDefaults, runDcf } from '@/lib/valuation-engine';
import { emptySpecialForm } from '@/lib/special-models';

const base = {
  price: 80, revenueB: 10, sharesB: 1, cashB: 1, debtB: 2, otherClaimsB: 0,
  years: 5, growthPct: 8, exitMultiple: 15,
};
const form = { ...dcfDefaults, riskFreePct: '4', erpPct: '4.5', beta: '1.1' };
const originalValue = runDcf(base, form, {}).perShare;
const tracked: TrackedStock = {
  ticker: 'TST', name: 'Test Co', addedAt: '2026-01-01T00:00:00Z', entryPrice: 80,
  valuationSnapshot: {
    capturedAt: '2026-01-01T00:00:00Z', valuePerShare: originalValue,
    call: 'Buy', overallCall: 'Buy', valueSignal: simpleCall(originalValue, 80),
    riskFreePct: 4, riskFreeAsOf: '2026-01-01', erpPct: 4.5, erpAsOf: '2026-01-01',
    costEquityPct: 8.95, dcfInputs: { base, form, overrides: {} },
  },
};

const context = (riskFreePct: number, erpPct: number) => ({
  symbol: 'TST',
  riskFree: { pct: riskFreePct, asOf: '2026-02-01', source: 'Test Treasury' },
  erp: { pct: erpPct, asOf: '2026-02-01', source: 'Test ERP', method: 'test', live: true },
}) as MarketContext;
const freshQuote = (overrides: Partial<FreshCompanyQuote> = {}) => ({
  symbol: 'TST', name: 'Test Co', price: 100, revenueB: 10, sharesB: 1, cashB: 1, debtB: 2,
  sources: [], profile: null,
  ...overrides,
}) as FreshCompanyQuote;

test('macro revaluation uses the saved DCF inputs and reports before/after value', () => {
  const result = revalueTrackedStock(tracked, context(4.2, 4.6), 100, freshQuote());
  assert.equal(result.status, 'ready');
  assert.ok(result.afterValue != null && Number.isFinite(result.afterValue));
  assert.notEqual(result.afterValue, result.beforeValue);
  assert.ok(result.changePct != null && result.macroDrivers.length > 0);
});

test('macro review has no fixed rate cutoff and triggers only on a macro-driven decision-band crossing', () => {
  const unchangedRates = revalueTrackedStock(tracked, context(4, 4.5), 80, freshQuote({ price: 80 }));
  assert.equal(requiresInvestmentReview(unchangedRates), false);

  const changedRates = revalueTrackedStock(tracked, context(4.2, 4.6), 80, freshQuote({ price: 80 }));
  assert.equal(changedRates.macroChanged, true);
  assert.equal(requiresInvestmentReview(changedRates), changedRates.savedSignal != null && changedRates.afterSignal !== changedRates.savedSignal);
  assert.equal(requiresInvestmentReview({ ...changedRates, savedSignal: 'Fairly valued', afterSignal: 'Overvalued' }), true);
});

test('legacy tracked rows without saved DCF inputs are not assigned an estimated value', () => {
  const legacy = { ...tracked, valuationSnapshot: { ...tracked.valuationSnapshot!, dcfInputs: null } };
  const result = revalueTrackedStock(legacy, context(6, 5.5), 100, freshQuote());
  assert.equal(result.status, 'inputs-missing');
  assert.equal(result.afterValue, null);
  assert.equal(requiresInvestmentReview(result), false);
});

test('missing one current macro input withholds the review instead of silently reusing the saved rate', () => {
  const result = revalueTrackedStock(tracked, { riskFree: context(6, 5.5).riskFree, erp: null }, 100, freshQuote());
  assert.equal(result.status, 'macro-missing');
  assert.equal(result.afterValue, null);
  assert.equal(requiresInvestmentReview(result), false);
});

test('fresh company figures update the value while missing critical figures fail closed', () => {
  const updated = revalueTrackedStock(tracked, context(4, 4.5), 100, freshQuote({ revenueB: 12, debtB: 3 }));
  assert.equal(updated.status, 'ready');
  assert.equal(updated.companyChanged, true);
  assert.ok(updated.companyDrivers.some((driver) => driver.startsWith('Revenue:')));
  const incomplete = revalueTrackedStock(tracked, context(4, 4.5), 100, freshQuote({ debtB: null }));
  assert.equal(incomplete.status, 'company-data-missing');
  assert.equal(incomplete.afterValue, null);
  assert.match(incomplete.companyIssues.join(' '), /Debt is missing or unverified/);
});

test('tracked insurer valuations recalculate from saved specialist assumptions and fresh filed equity data', () => {
  const specialForm = emptySpecialForm();
  specialForm.equity = {
    bookPerShare: '50', roeNowPct: '18', roeLongPct: '16', years: '10',
    payoutPct: '70', costEquityPct: '8.95', stableGrowthPct: '2.5', dpsNow: '1.5',
  };
  const specialTracked: TrackedStock = {
    ...tracked,
    valuationSnapshot: {
      ...tracked.valuationSnapshot!,
      modelKind: 'special',
      dcfInputs: null,
      beta: 1.1,
      specialInputs: { kind: 'equity', form: specialForm, base: { price: 80, sharesB: 1, cashB: 1, debtB: 2 } },
    },
  };
  const quote = freshQuote({
    profile: {
      financials: {
        years: 3,
        commonEquityB: [{ fy: 2025, end: '2025-12-31', value: 60 }],
        roePct: [{ fy: 2023, end: '2023-12-31', value: 15 }, { fy: 2024, end: '2024-12-31', value: 17 }, { fy: 2025, end: '2025-12-31', value: 19 }],
        payoutPct3y: 75,
        dpsHistory: [],
      },
    } as FreshCompanyQuote['profile'],
  });
  const result = revalueTrackedStock(specialTracked, context(4.2, 4.6), 100, quote);
  assert.equal(result.status, 'ready');
  assert.ok(result.afterValue != null);
  assert.notEqual(result.afterValue, result.beforeValue);
  assert.ok(result.companyDrivers.some((driver) => driver.startsWith('Book value per share:')));
});

test('legacy tracked specialist rows ask for a saved model instead of claiming the model is unsupported', () => {
  const legacySpecial: TrackedStock = {
    ...tracked,
    valuationSnapshot: { ...tracked.valuationSnapshot!, modelKind: 'special', dcfInputs: null },
  };
  const result = revalueTrackedStock(legacySpecial, context(4.2, 4.6), 100, freshQuote());
  assert.equal(result.status, 'inputs-missing');
  assert.match(result.companyIssues.join(' '), /Open full research once/);
});
