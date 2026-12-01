import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCompanyPhase, type CompanyContextProfile } from '@/lib/company-context';

const profile = (overrides: Partial<CompanyContextProfile> = {}): CompanyContextProfile => ({
  revenueHistory: [2021, 2022, 2023, 2024].map((fy, i) => ({ fy, end: `${fy}-12-31`, value: [100, 120, 145, 180][i] })),
  operatingMarginHistory: [2021, 2022, 2023, 2024].map((fy, i) => ({ fy, end: `${fy}-12-31`, value: [10, 11, 13, 15][i] })),
  revenueCagr5yPct: 11,
  grossMarginPct: 40,
  operatingCashFlowB: 20,
  freeCashFlowB: 15,
  freeCashFlowAfterStockCompB: null,
  fcfPositiveYearsOf5: 4,
  dividendYears: 0,
  financials: { payoutPct3y: 0 },
  ...overrides,
});

describe('classifyCompanyPhase', () => {
  it('identifies high growth from a comparable three-year revenue trend', () => {
    const result = classifyCompanyPhase(profile());
    assert.equal(result.label, 'High growth');
    assert.ok((result.revenueGrowthPct ?? 0) > 19);
  });

  it('identifies operating leverage when growth and margin expansion overlap', () => {
    const p = profile({
      revenueHistory: [2021, 2022, 2023, 2024].map((fy, i) => ({ fy, end: `${fy}-12-31`, value: [100, 108, 116, 126][i] })),
      operatingMarginHistory: [2021, 2022, 2023, 2024].map((fy, i) => ({ fy, end: `${fy}-12-31`, value: [5, 7, 9, 10][i] })),
    });
    assert.equal(classifyCompanyPhase(p).label, 'Operating leverage');
  });

  it('calls revenue contraction a recent contraction, not a permanent decline', () => {
    const p = profile({ revenueHistory: [100, 105, 95, 75].map((value, i) => ({ fy: 2021 + i, end: `${2021 + i}-12-31`, value })) });
    assert.equal(classifyCompanyPhase(p).label, 'Recent contraction');
  });

  it('identifies capital return only when growth, positive free cash flow, and payout evidence align', () => {
    const revenueHistory = [100, 108, 116, 125].map((value, i) => ({ fy: 2021 + i, end: `${2021 + i}-12-31`, value }));
    const p = profile({
      revenueHistory,
      financials: { payoutPct3y: 35 },
    });
    const noPayout = profile({ revenueHistory, financials: { payoutPct3y: null } });
    assert.equal(classifyCompanyPhase(p).label, 'Capital return');
    assert.equal(classifyCompanyPhase(noPayout).label, 'Cash-generative');
  });

  it('requires a matching fiscal-year interval and preserves missing values', () => {
    const p = profile({ revenueHistory: [{ fy: 2022, end: '2022-12-31', value: 100 }, { fy: 2024, end: '2024-12-31', value: 120 }] });
    assert.equal(classifyCompanyPhase(p).label, 'Limited history');
    assert.equal(classifyCompanyPhase(p).revenueGrowthPct, null);
  });

  it('does not infer a lifecycle stage for pre-revenue models from revenue history', () => {
    assert.equal(classifyCompanyPhase(profile(), true).label, 'Pre-revenue');
  });
});
