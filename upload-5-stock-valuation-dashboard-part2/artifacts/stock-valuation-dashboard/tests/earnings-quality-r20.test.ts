// R20: earnings-quality checks (Berman and Knight, Financial Intelligence) and the forward-test data recorded with
// every call. None of it changes a value or a call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { extractProfile } from '../../api-server/src/lib/stock-valuation/profile';
import { LedgerRowInput } from '../../../lib/api-zod/src/ledger';
import { earningsQuality, EQ_THRESHOLDS, type QualityYear } from '../src/lib/earnings-quality';
import EarningsQualityPanel from '../src/components/earnings-quality-panel';
import { ledgerRow, secondaryLines } from '../src/components/forward-test-panel';
import type { ScanRow } from '../src/components/scanner-panel';

const year = (fy: number, o: Partial<QualityYear> = {}): QualityYear => ({ fy, end: `${fy}-12-31`, revenueB: 100, cogsB: 60, receivablesB: 12, inventoryB: 10, payablesB: 8,
  ocfB: 15, netIncomeB: 12, depreciationB: 5, ppeInServiceB: 50, ...o });
const steady = [2021, 2022, 2023, 2024, 2025].map((fy) => year(fy));
const flagsOf = (h: QualityYear[]) => earningsQuality(h)!.flags.map((f) => f.key);

test('a steady company raises no flags', () => {
  const q = earningsQuality(steady)!;
  assert.deepEqual(q.flags, []);
  assert.equal(q.checks.length, 5);
  const r = q.rows.at(-1)!;
  assert.ok(Math.abs(r.dso! - (12 / 100) * 365) < 1e-9);
  assert.ok(Math.abs(r.dio! - (10 / 60) * 365) < 1e-9);
  assert.ok(Math.abs(r.ccc! - (r.dso! + r.dio! - r.dpo!)) < 1e-9);
  assert.equal(r.cashConversion, 15 / 12);
});

test('each flag fires on its own pattern', () => {
  // Profit not arriving as cash: operating cash flow 70% of net income for three years.
  assert.deepEqual(flagsOf(steady.map((y, i) => (i >= 2 ? { ...y, ocfB: 8.4 } : y))), ['cash']);
  // Receivables up 40% while revenue grows 10%.
  assert.deepEqual(flagsOf([...steady.slice(0, 4), year(2025, { revenueB: 110, cogsB: 66, receivablesB: 16.8, inventoryB: 11, payablesB: 8.8 })]), ['receivables']);
  // Inventory up 30% while cost of sales is flat.
  assert.deepEqual(flagsOf([...steady.slice(0, 4), year(2025, { inventoryB: 13 })]), ['inventory']);
  // Payables up 30% while cost of sales is flat: suppliers paid later.
  assert.deepEqual(flagsOf([...steady.slice(0, 4), year(2025, { payablesB: 10.4 })]), ['payables']);
  // Depreciation rate falls from 10% to 7% of property in service.
  assert.deepEqual(flagsOf([...steady.slice(0, 4), year(2025, { depreciationB: 3.5 })]), ['depreciation']);
});

test('growth and shrinkage are judged alike, on days of sales', () => {
  // Revenue +80%, receivables +96%: days sales outstanding 43.8 → 47.7 (+9%), not a flag.
  const fast = [...steady.slice(0, 4), year(2025, { revenueB: 180, cogsB: 108, receivablesB: 23.52, inventoryB: 18, payablesB: 14.4 })];
  assert.equal(earningsQuality(fast)!.checks.find((c) => c.key === 'receivables')!.status, 'ok');
  // Revenue −50%, receivables −40%: days 43.8 → 52.6 (+20%), a flag.
  const shrink = [...steady.slice(0, 4), year(2025, { revenueB: 50, cogsB: 30, receivablesB: 7.2, inventoryB: 5, payablesB: 4 })];
  const r = earningsQuality(shrink)!.checks.find((c) => c.key === 'receivables')!;
  assert.equal(r.status, 'flag');
  assert.match(r.detail, /Days sales outstanding 44 in FY2024, 53 in FY2025/);
});

test('the depreciation rate uses average property, so a burst of purchases is not a change in asset lives', () => {
  // Ten-year lives throughout (depreciation 10% of average property in service), property growing fast then flat.
  const ppe = [50, 80, 128, 128, 128];
  const h = ppe.map((p, i) => year(2021 + i, { ppeInServiceB: p, depreciationB: i ? ((ppe[i - 1] + p) / 2) * 0.1 : 5 }));
  assert.equal(earningsQuality(h)!.checks.find((c) => c.key === 'depreciation')!.status, 'ok');
});

test('small balances and missing years do not raise flags', () => {
  // Receivables doubling from 2% to 4% of revenue: under 5% of revenue, not material.
  const small = [...steady.slice(0, 4).map((y) => ({ ...y, receivablesB: 2 })), year(2025, { receivablesB: 4 })];
  assert.equal(earningsQuality(small)!.checks.find((c) => c.key === 'receivables')!.status, 'ok');
  // A gap between the last two years: no year-over-year comparison.
  const gap = [year(2021), year(2022), year(2024, { receivablesB: 30 })];
  assert.equal(earningsQuality(gap)!.checks.find((c) => c.key === 'receivables')!.status, 'na');
  // A loss-maker: no cash-conversion ratio.
  assert.equal(earningsQuality(steady.map((y) => ({ ...y, netIncomeB: -2 })))!.checks.find((c) => c.key === 'cash')!.status, 'na');
  // Banks, insurers and REITs are not checked, and one year is not enough.
  assert.equal(earningsQuality(steady, true), null);
  assert.equal(earningsQuality([year(2025)]), null);
  assert.equal(EQ_THRESHOLDS.daysRisePct, 15);
});

test('real filings: the history is extracted on one tag per item and the checks run', () => {
  for (const t of ['AAPL', 'XOM']) {
    const p = extractProfile(JSON.parse(readFileSync(`../api-server/tests/fixtures/${t}-facts.json`, 'utf8')), null) as { qualityHistory?: QualityYear[] };
    const h = p.qualityHistory!;
    assert.equal(h.length, 5, t);
    assert.ok(h.every((y) => y.revenueB > 0));
    assert.ok(h.at(-1)!.receivablesB != null && h.at(-1)!.ocfB != null && h.at(-1)!.netIncomeB != null, t);
    const q = earningsQuality(h)!;
    assert.ok(q.checks.some((c) => c.status !== 'na'), t);
    if (t === 'AAPL') {
      // Regression on the extracted figures (FY2025, $bn), as filed.
      const y = h.at(-1)!;
      assert.deepEqual([y.fy, y.revenueB, y.receivablesB, y.inventoryB, y.payablesB, y.ocfB, y.netIncomeB], [2025, 416.161, 39.777, 5.718, 69.86, 111.482, 112.01]);
    } else {
      // Exxon tags depreciation, depletion and amortization together: the fallback gives a depreciation series.
      assert.ok(h.slice(-3).every((y) => y.depreciationB != null && y.depreciationB > 0), JSON.stringify(h.map((y) => y.depreciationB)));
    }
    const html = renderToStaticMarkup(createElement(EarningsQualityPanel, { q }));
    assert.match(html, /do not change the value or the call/);
  }
});

test('the scan row records the secondary-test data and the ledger accepts it', () => {
  const row = { ticker: 'TEST', name: 'Test Co', businessType: 'Software', floatB: 50, price: 10, value: 14, gap: 0.4, buyBelow: 11, call: 'Buy', overallCall: 'Buy', lean: null,
    confidence: 'High', dataGrade: 'A', error: null, ebitYield: 7.5, roic: 22, return12mPct: -35, earningsFiled: '2026-10-28', earningsZ: -2.1, earningsDaysAgo: 24,
    accountingFlags: 1, accountingFlagKeys: 'receivables', secondaryData: true } as ScanRow;
  const l = ledgerRow(row);
  assert.equal(l.ebitYield, 7.5);
  assert.equal(l.return12mPct, -35);
  assert.equal(l.accountingFlagKeys, 'receivables');
  const parsed = LedgerRowInput.parse(l);
  assert.equal(parsed.earningsZ, -2.1);
  assert.equal(parsed.earningsFiled, '2026-10-28');
  assert.equal(parsed.secondaryData, true);
  // A row from a scan valued before R20 is recorded as not carrying the data.
  assert.equal(LedgerRowInput.parse(ledgerRow({ ...row, secondaryData: undefined } as ScanRow)).secondaryData, false);
  // Rows from before R20 still record.
  assert.equal(LedgerRowInput.parse(ledgerRow({ ...row, ebitYield: undefined, roic: undefined, return12mPct: undefined, earningsZ: undefined } as ScanRow)).ebitYield, null);
});

test('secondary results read as plain sentences, and nothing shows before data exists', () => {
  assert.deepEqual(secondaryLines(null), []);
  assert.deepEqual(secondaryLines({ cohorts: 0, randomP: null, informationRatio: null, longestLosingRun: null, worst: null, meanBenchmarkExcess: null, meanBuyMinusBenchmark: null, benchmarkCohorts: 0, splits: null }), []);
  const lines = secondaryLines({ cohorts: 12, randomP: 0.031, informationRatio: 0.62, longestLosingRun: 3, worst: -8.4, meanBenchmarkExcess: 1.2, meanBuyMinusBenchmark: 2.3, benchmarkCohorts: 12,
    splits: { falling: { flagged: -2, flaggedN: 30, other: 4, otherN: 78 }, badNews: { flagged: null, flaggedN: 0, other: 2, otherN: 108 }, accounting: { flagged: 1, flaggedN: 12, other: 3, otherN: 96 } } });
  assert.match(lines[0], /3\.1% of random lists/);
  assert.match(lines[1], /information ratio 0\.62/);
  assert.match(lines[2], /Buys minus the ranking \+2\.3 pts/);
  assert.match(lines.join(' '), /bottom third by 12-month total return -2\.0 pts \(30\)/);
  assert.match(secondaryLines({ cohorts: 12, randomP: 0.0004, informationRatio: null, longestLosingRun: 0, worst: 1, meanBenchmarkExcess: null, meanBuyMinusBenchmark: null, benchmarkCohorts: 0, splits: null })[0], /fewer than 1 in 1,000/);
});
