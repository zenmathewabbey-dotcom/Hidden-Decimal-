import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchYahooFundamentals } from '../src/lib/stock-valuation/yahoo-fundamentals';
import { operatingReinvestment } from '../../stock-valuation-dashboard/src/lib/assumptions';

function series(type: string, points: { date: string; value: number }[]) {
  const field = type;
  return {
    meta: { symbol: ['APH'], type: [type] },
    [field]: points.map(({ date, value }) => ({
      asOfDate: date, reportedValue: { raw: value },
    })),
  };
}

test('Yahoo backup maps annual figures with explicit provenance and leaves missing balance data null', async () => {
  const realFetch = globalThis.fetch;
  const periods = ['2022-12-31', '2023-12-31', '2024-12-31', '2025-12-31'];
  const rows = [
    series('annualTotalRevenue', periods.map((date, i) => ({ date, value: (10 + i) * 1e9 }))),
    series('annualOperatingIncome', periods.map((date, i) => ({ date, value: (2 + i * 0.2) * 1e9 }))),
    series('annualOperatingCashFlow', periods.map((date) => ({ date, value: 2e9 }))),
    series('annualCapitalExpenditure', periods.map((date) => ({ date, value: -0.5e9 }))),
    series('annualDepreciationAndAmortization', periods.map((date) => ({ date, value: 0.2e9 }))),
    series('annualWorkingCapital', periods.map((date) => ({ date, value: 3e9 }))),
    series('annualCashCashEquivalentsAndShortTermInvestments', periods.map((date) => ({ date, value: 1e9 }))),
    series('annualCurrentDebt', periods.map((date) => ({ date, value: 0.5e9 }))),
    series('annualPurchaseOfBusiness', periods.map((date) => ({ date, value: -0.1e9 }))),
    series('annualTaxProvision', periods.map((date) => ({ date, value: 0.21e9 }))),
    series('annualPretaxIncome', periods.map((date) => ({ date, value: 1e9 }))),
    series('annualNetIncome', periods.map((date) => ({ date, value: 1e9 }))),
    series('annualDilutedAverageShares', [{ date: periods[3], value: 600e6 }]),
  ];
  globalThis.fetch = (async () => new Response(JSON.stringify({ timeseries: { result: rows } }), { status: 200 })) as typeof fetch;
  try {
    const result = await fetchYahooFundamentals('APH');
    assert.ok(result);
    assert.equal(result.revenueB, 13);
    assert.equal(result.sharesB, 0.6);
    assert.equal(result.cashB, null);
    assert.equal(result.debtB, null);
    assert.equal(result.profile.historyYears, 4);
    assert.equal(result.profile.operatingMarginHistory.length, 4);
    assert.equal(result.profile.revenueHistory.at(-1)?.sources?.[0]?.provider, 'yahoo');
    assert.equal(result.profile.revenueHistory.at(-1)?.sources?.[0]?.filed, null);
    assert.equal(result.profile.taxHistory?.at(-1)?.sources?.[0]?.provider, 'yahoo');
    assert.deepEqual(result.profile.operatingMarginHistory.at(-1)?.sources?.map((source) => source.tag).sort(), ['annualOperatingIncome', 'annualTotalRevenue']);
    assert.equal(result.profile.effectiveTaxPct, 21);
    assert.equal(result.profile.acquisitionsHistory.length, 4);
    const reinvestment = operatingReinvestment(result.profile);
    assert.ok(reinvestment);
    assert.ok(reinvestment.salesToCapital > 0);
    assert.ok(result.sources.every((source) => source.provider === 'yahoo'));
    assert.equal(result.sources.find((source) => source.field === 'Revenue (TTM)')?.unit, 'USD');
    assert.equal(result.sources.find((source) => source.field === 'Shares used in per-share value')?.unit, 'shares');
  } finally {
    globalThis.fetch = realFetch;
  }
});
