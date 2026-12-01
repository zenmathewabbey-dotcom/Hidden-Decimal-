// Version 5.20: fixes from the IONQ, VRT, APLD and CBRS reports of 17 October 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cyclicalMarginSpread, proposeAssumptions, type MarketContext } from '../src/lib/assumptions';
import { classifyCompany, runDcf, dcfDefaults, moatLink } from '../src/lib/valuation-engine';
import { classifyArchetype } from '../src/lib/archetypes';
import { claimsOf } from '../src/lib/claims';
import { extremeGapReason } from '../src/lib/valuation-diagnostics';
import { evidenceNotes } from '../src/components/moat-score-panel';
import ReportDownloadButton from '../src/components/report-download';
import ValueCard from '../src/components/value-card';

type Profile = Parameters<typeof proposeAssumptions>[0];
const yrs = (vals: number[], start: number) => vals.map((value, i) => ({ fy: start + i, end: `${start + i}-12-31`, value }));
const range = { p25: null, median: null, p75: null, count: 0 };
const market = (sic: string | null, desc: string | null) => ({ symbol: 'X', sic, sicDescription: desc, period: '2025', beta: null, peerSource: 'none', peers: [],
  summary: { evRevenue: range, operatingMarginPct: range, revenueGrowth3yPct: range, beta: range }, segments: null, notes: [] }) as unknown as MarketContext;

// Vertiv's shape (illustrative record matching the report's 7-year median 5.6%, 5-year median 12.7% and 18.1% today).
const rising = {
  revenueHistory: yrs([4.4, 4.4, 5.0, 5.7, 6.9, 8.0, 10.2, 11.5], 2018),
  operatingMarginHistory: yrs([2.3, 5.6, 5.5, 5.6, 12.7, 16.8, 18.1], 2019),
  operatingMarginPct: 18.1, revenueGrowth1yPct: 27, revenueCagr5yPct: 18.5, revenueCagr10yPct: null,
  operatingMarginVolatilityPts: 6.5, acquisitionsHistory: [], acquisitionsPctRevenue3y: null,
} as unknown as Profile;
// A real cycle: margins up and down with no trend.
const cycling = { ...(rising as object), operatingMarginHistory: yrs([12, 4, 13, 5, 14, 6, 12], 2019), operatingMarginPct: 12 } as unknown as Profile;

test('a steady rise in margins is a trend, not a cycle', () => {
  assert.equal(cyclicalMarginSpread(rising), null);
  assert.equal(cyclicalMarginSpread(cycling), 6.5);
  assert.equal(cyclicalMarginSpread({ ...(cycling as object), operatingMarginVolatilityPts: 3 } as unknown as Profile), null, 'small swings are not cyclical');
  assert.equal(cyclicalMarginSpread(null), null);
  // A recovery to levels reached earlier in the record is still a cycle (independent review): construction machinery.
  const recovery = { ...(rising as object), operatingMarginHistory: yrs([12, 14, 15, 8, 3, 6, 10, 15, 20, 24], 2016), operatingMarginPct: 24 } as unknown as Profile;
  assert.equal(cyclicalMarginSpread(recovery), 6.5);
  // Too short a record to tell a trend from an upswing: stays cyclical, as before.
  const short = { ...(rising as object), operatingMarginHistory: yrs([5.5, 5.6, 12.7, 16.8, 18.1], 2021) } as unknown as Profile;
  assert.equal(cyclicalMarginSpread(short), 6.5);
});

test('Vertiv-shaped margins get the trend target and normal growth; real cycles keep the mid-cycle rules', () => {
  const p = proposeAssumptions(rising, market(null, null), 'mature', 7);
  const m = p.find((x) => x.key === 'marginTarget')!;
  assert.equal(m.method, 'trend');
  assert.ok(Number(m.value) > 15 && Number(m.value) <= 18.1, `target ${m.value}, not the 5.6% seven-year median`);
  assert.doesNotMatch(p.find((x) => x.key === 'growth')!.basis, /Cyclical business/);
  const c = proposeAssumptions(cycling, market(null, null), 'mature', 7);
  assert.equal(c.find((x) => x.key === 'marginTarget')!.method, 'cyclical');
  // An industry classified as cyclical stays on mid-cycle margins even when its record is rising.
  const steel = proposeAssumptions(rising, market('3312', 'Steel Works, Blast Furnaces'), 'mature', 7);
  assert.equal(steel.find((x) => x.key === 'marginTarget')!.method, 'cyclical');
});

test('that one change moves the Vertiv value from $17.64 to about $59 on the same other inputs', () => {
  const base = { price: 206.42, revenueB: 11.4796, sharesB: 0.392746991, cashB: 2.8106, debtB: 3.0218, years: 5, growthPct: 10, exitMultiple: 7.1 };
  const f = { ...dcfDefaults, riskFreePct: '5.24', erpPct: '4.23', beta: '1', preTaxDebtPct: '6', taxPct: '24.2', marginNowPct: '18.1', salesToCapital: '6.02', salesToCapitalTarget: '1.43', stableGrowthPct: '3', yearsToTargetMargin: '3', marginPath: 'linear' as const, discounting: 'end-year' as const }; // report made before R16
  const value = (target: string) => {
    const pre = runDcf(base, { ...f, marginTargetPct: target });
  const link = moatLink(42, pre.stableWacc * 100, 5, false, { recordRocPct: 17.5, forecastRocPct: pre.steadyStateRoc * 100 });
    return runDcf(base, { ...f, marginTargetPct: target }, { stableRocPct: link.stableRocPct, holdYears: link.holdYears }).perShare;
  };
  assert.ok(Math.abs(value('5.6') - 17.64) < 0.01, 'the report is reproduced');
  assert.ok(Math.abs(value('18.1') - 58.63) < 0.5);
});

test('loss-makers are not called cyclical, in the reasons or the business type', () => {
  const pre = classifyCompany({ operatingMarginPct: -486, startingGrowthPct: 40, historyYears: 6, profitableYearsOf10: 0, marginVolatilityPts: 1360 });
  assert.equal(pre.cls, 'preprofit');
  assert.ok(!pre.reasons.some((r) => /cyclical/.test(r)));
  const mature = classifyCompany({ operatingMarginPct: 12, startingGrowthPct: 4, historyYears: 9, profitableYearsOf10: 9, marginVolatilityPts: 6.5 });
  assert.ok(mature.reasons.some((r) => /Margins are cyclical/.test(r)));
  const tags = classifyArchetype({ sic: null, sicDescription: null, financialClass: 'preprofit', operatingMarginPct: -38, marginVolatilityPts: 15.5, financialsAvailable: true });
  assert.ok(!tags.tags.some((t) => t.archetype === 'industrial'), 'APLD was tagged industrial for its swinging losses');
});

test('claims ahead of shareholders are subtracted and named', () => {
  const apld = claimsOf({ minorityInterestB: 0.01, redeemableNciB: 2.01, preferredB: 0.18, equityInvestmentsB: 0 });
  assert.ok(Math.abs(apld.net - 2.2) < 1e-9);
  assert.match(apld.note, /redeemable stakes in subsidiaries \(\$2\.01bn\)/);
  assert.match(apld.note, /preferred stock \(\$0\.18bn\)/);
  const ionq = claimsOf({ minorityInterestB: 0.01, derivativeLiabilitiesB: 3.05 });
  assert.ok(Math.abs(ionq.net - 3.06) < 1e-9);
  assert.match(ionq.note, /warrants \(\$3\.05bn\)/);
  const stakes = claimsOf({ minorityInterestB: 0, equityInvestmentsB: 1.5 });
  assert.equal(stakes.net, -1.5);
  assert.match(stakes.note, /nothing is subtracted and non-operating\/unconsolidated investments \(\$1\.50bn\) are added/);
  assert.equal(claimsOf({}).net, 0);
});

test('the data gate blames the data only when the data is unverified', () => {
  assert.match(extremeGapReason('A'), /model's assumptions/);
  assert.match(extremeGapReason('B'), /model's assumptions/);
  assert.match(extremeGapReason('C'), /data problem/);
  assert.match(extremeGapReason(undefined), /data problem/);
});

test('moat evidence below the cost of capital is not called value creation', () => {
  const below = evidenceNotes(11, { source: 'filings', incrementalRocPct: 1.6, waccPct: 16, operatingMarginPct: -486, roicHistoryAvgPct: -324.4, years: 5 }, true);
  const text = below.map((n) => n.text).join(' ');
  assert.doesNotMatch(text, /supports value creation/);
  assert.match(text, /below the cost of capital: so far the business has not earned its cost of capital/);
  const above = evidenceNotes(42, { source: 'filings', incrementalRocPct: 6.1, waccPct: 9.3, operatingMarginPct: 18, roicHistoryAvgPct: 17.5, years: 5 }, true);
  assert.match(above.map((n) => n.text).join(' '), /8\.2 pts above the cost of capital\. This supports value creation/);
});

test('the PDF button waits while market data loads', () => {
  const waiting = renderToStaticMarkup(createElement(ReportDownloadButton, { ticker: 'VRT', provenance: 'x', waitingFor: 'Loading market data…' }));
  assert.match(waiting, /disabled=""/);
  assert.match(waiting, /Loading market data…/);
  const ready = renderToStaticMarkup(createElement(ReportDownloadButton, { ticker: 'VRT', provenance: 'x' }));
  assert.doesNotMatch(ready, /disabled=""/);
  assert.match(ready, /Download PDF/);
});

test('a company that cannot be classified is not headed "Mature company"', () => {
  const call = { action: 'No call', lean: 'inputs missing', why: null, buyBelow: Number.NaN, sellAbove: Number.NaN, tone: 'none' } as never;
  const html = renderToStaticMarkup(createElement(ValueCard, { symbol: 'CBRS', name: 'Cerebras Systems Inc.', asOf: null, industry: null, value: null, price: 127.21, call, inputs: [], warnings: [], trust: { label: 'Low' } as never, unclassifiedLabel: 'Not enough filing data to classify' }));
  assert.match(html, /Not enough filing data to classify/);
  assert.doesNotMatch(html, /Mature company/);
});

test('an unsupported specialist valuation is not described as a blank lookup', () => {
  const call = { action: 'No call', lean: 'valuation unsupported', why: 'No supported estimate.', buyBelow: Number.NaN, sellAbove: Number.NaN, tone: 'none' } as never;
  const html = renderToStaticMarkup(createElement(ValueCard, { symbol: 'SOFI', name: 'SoFi Technologies, Inc.', asOf: null, industry: 'financial', value: null, price: 14.3, call, inputs: [], warnings: [], trust: 'na' }));
  assert.match(html, /No supported price target/);
  assert.doesNotMatch(html, /No value on these inputs/);
});
