// Version 5.2 forecast changes: shorter growth hold, through-cycle growth for cyclicals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultHoldYears, growthAdjustedHold, moatLink, runDcf, dcfDefaults, revenueAfterPath } from '../src/lib/valuation-engine';
import { throughCycleGrowth, proposeAssumptions, type MarketContext } from '../src/lib/assumptions';
import { assessDataQuality } from '../src/lib/data-quality';

test('starting growth is held 1 year by default, 2 for a wide moat, 0 for no moat', () => {
  assert.equal(defaultHoldYears(7), 1);
  assert.equal(defaultHoldYears(1), 0);
  assert.equal(moatLink(85, 8, 7).holdYears, 2);
  assert.equal(moatLink(55, 8, 7).holdYears, 1);
  assert.equal(moatLink(20, 8, 7).holdYears, 0);
  assert.equal(growthAdjustedHold(0, 30), 0); // a zero hold is not raised to 1 for fast growers
  assert.equal(growthAdjustedHold(2, 30), 1);
  assert.equal(growthAdjustedHold(2, 10), 2);
});

test('a fast grower is no longer forecast to keep its starting rate for most of the forecast', () => {
  // 26% starting growth, 7-year forecast: 3-year revenue multiple with the new 2-year hold vs the old 6-year hold.
  const newHold = growthAdjustedHold(moatLink(85, 8, 7).holdYears, 26);
  const oldHold = growthAdjustedHold(6, 26);
  const after3 = (hold: number) => revenueAfterPath(1, 0.26, 0.03, 3, hold);
  assert.ok(after3(newHold) < after3(oldHold));
  const base = { price: 100, revenueB: 50, sharesB: 1, cashB: 5, debtB: 10, years: 7, growthPct: 26, exitMultiple: 3 };
  const f = { ...dcfDefaults, marginNowPct: '25', marginTargetPct: '25' };
  assert.ok(runDcf(base, f, { holdYears: newHold }).perShare < runDcf(base, f, { holdYears: oldHold }).perShare);
});

const series = (start: number, values: number[]) => values.map((value, i) => ({ fy: start + i, value }));
const trendPct = (values: number[]) => {
  const xs = values.map((_, i) => i), ys = values.map(Math.log);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return (Math.exp(slope) - 1) * 100;
};

test('through-cycle growth fits a trend through every year of an unbroken record of at least 6 years', () => {
  const v = [100, 112, 95, 104, 120, 108, 115];
  const g = throughCycleGrowth(series(2009, v))!;
  assert.equal(g.fromFY, 2009);
  assert.equal(g.toFY, 2015);
  assert.ok(Math.abs(g.growthPct - trendPct(v)) < 1e-9);
  assert.equal(g.flooredAfterDrop, false);
  assert.equal(throughCycleGrowth(series(2010, v.slice(-5))), null, 'fewer than 6 years');
  // A gap breaks the run: only the unbroken years ending at the latest year count.
  const gapped = [{ fy: 2005, value: 50 }, ...series(2011, [100, 90, 95, 105, 98])];
  assert.equal(throughCycleGrowth(gapped), null);
});

test('a business whose revenue never fell is not treated as cyclical for growth', () => {
  assert.equal(throughCycleGrowth(series(2010, [10, 13, 17, 22, 29, 38, 50])), null);
});

test('a falling trend is not extended from a crash year', () => {
  const g = throughCycleGrowth(series(2009, [400, 420, 430, 410, 390, 380, 250]))!;
  assert.equal(g.growthPct, 0);
  assert.equal(g.flooredAfterDrop, true);
});

test('an oil company after a price crash is not forecast to keep shrinking at the crash rate', () => {
  const revenue = [310, 370, 470, 480, 438, 411, 269];
  const profile = {
    revenueHistory: revenue.map((value, i) => ({ fy: 2009 + i, end: `${2009 + i}-12-31`, value })),
    operatingMarginHistory: [9, 11, 12, 11, 10, 9, 4].map((value, i) => ({ fy: 2009 + i, end: `${2009 + i}-12-31`, value })),
    operatingMarginPct: 4, revenueGrowth1yPct: -34.5, revenueCagr5yPct: -6.2, revenueCagr10yPct: null,
    operatingMarginVolatilityPts: 2.5, acquisitionsHistory: [], acquisitionsPctRevenue3y: null,
  } as unknown as Parameters<typeof proposeAssumptions>[0];
  const range = { p25: null, median: null, p75: null, count: 0 };
  const market = { symbol: 'OILCO', sic: '2911', sicDescription: 'Petroleum Refining', period: '2015', beta: null, peerSource: 'none', peers: [],
    summary: { evRevenue: range, operatingMarginPct: range, revenueGrowth3yPct: range, beta: range }, segments: null, notes: [] } as MarketContext;
  const growth = proposeAssumptions(profile, market, 'mature', 1.2).find((p) => p.key === 'growth')!;
  const g = Number(growth.value);
  const expected = Math.max(0, trendPct(revenue)); // latest year fell 35%, so a falling trend would be floored at 0
  assert.ok(Math.abs(g - Math.round(Math.min(10, expected) * 10) / 10) < 1e-9, `growth ${g}`);
  assert.ok(g > -5, 'not the -10% crash-trend floor');
  assert.match(growth.basis, /Cyclical business/);
  // A pre-profit company with swinging margins is valued on its ramp, not on a cycle.
  const ramp = proposeAssumptions({ ...(profile as object), operatingMarginVolatilityPts: 40 } as typeof profile, { ...market, sic: '7372', sicDescription: 'Prepackaged software' }, 'preprofit', 5).find((p) => p.key === 'growth')!;
  assert.doesNotMatch(ramp.basis, /Cyclical business/);
  const margin = proposeAssumptions(profile, market, 'mature', 1.2).find((p) => p.key === 'marginTarget')!;
  assert.equal(margin.method, 'cyclical');
});

test('debt flagged as unverified caps the data grade at C, except where the value does not use debt', () => {
  const base = {
    loaded: true, price: 12, priceSource: { source: 'Market data', currency: 'USD' }, revenueB: 150, sharesB: 4, cashB: 20, debtB: 13,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Diluted shares' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    historyYears: 10, marginHistoryYears: 10,
  };
  const warning = 'Debt is unverified: interest expense of $4.00bn implies a 31% rate on the $13.00bn of debt found.';
  assert.equal(assessDataQuality({ ...base, warnings: [] }).grade, 'A');
  assert.equal(assessDataQuality({ ...base, warnings: [warning] }).grade, 'C');
  const bank = assessDataQuality({ ...base, warnings: [warning], debtOptional: true });
  assert.equal(bank.grade, 'A');
  assert.ok(!bank.checks.some((c) => /Debt is unverified/.test(c.detail)));
});

test('unreconciled investment and convertible-preferred items prevent an A-grade full valuation', () => {
  const base = {
    loaded: true, price: 12, priceSource: { source: 'Market data', currency: 'USD' }, revenueB: 150, sharesB: 4, cashB: 20, debtB: 13,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Diluted shares' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    historyYears: 10, marginHistoryYears: 10,
  };
  const result = assessDataQuality({
    ...base,
    warnings: ['Unreconciled long-term/nonmarketable investments of $131.46bn are excluded from the bridge.'],
  });
  assert.equal(result.grade, 'D');
  assert.match(result.mode, /no fair value/);
  assert.ok(result.checks.some((check) => check.label === 'Accounting bridge'));
});

test('financial-company investments already in common equity do not cause an accounting-bridge no-call', () => {
  const result = assessDataQuality({
    loaded: true,
    price: 156.99,
    priceSource: { source: 'Market data', currency: 'USD' },
    revenueB: 6.192,
    sharesB: 0.07685,
    cashB: 0.455,
    debtB: 2.943,
    sources: [
      { field: 'Revenue (TTM)' },
      { field: 'Shares used in per-share value' },
      { field: 'Cash + short-term investments' },
      { field: 'Total debt' },
    ],
    warnings: [
      'Period-end common shares differ by more than 2% from weighted-average diluted shares; review recent issuance, buybacks and potential dilution.',
      "Other long-term investments of $1.467bn are part of the financial company's investment portfolio and are already reflected in common equity used by the equity model; they are not added separately.",
    ],
    historyYears: 10,
    marginHistoryYears: 10,
    marginHistoryOptional: true,
    revenueOptional: true,
    debtOptional: true,
  });
  assert.equal(result.grade, 'B', 'the real share-count warning remains visible without blocking the insurer equity model');
  assert.ok(!result.checks.some((check) => check.label === 'Accounting bridge'));
});
