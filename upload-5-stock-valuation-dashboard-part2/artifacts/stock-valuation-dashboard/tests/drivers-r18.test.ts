// R18: explicit operating drivers — reinvestment from capital spending, depreciation, acquisitions and working capital,
// and statements laid out with reported years beside the forecast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { extractProfile } from '../../api-server/src/lib/stock-valuation/profile';
import { operatingReinvestment, proposeAssumptions } from '../src/lib/assumptions';
import { runDcf, dcfDefaults } from '../src/lib/valuation-engine';
import { impliedStatements, actualYears, type HistoryRow } from '../src/lib/implied-statements';
import ImpliedStatementsTable from '../src/components/implied-statements-table';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const hist = (rows: [number, number, number | null, number | null, number | null, number | null][]): HistoryRow[] =>
  rows.map(([fy, rev, ebit, dna, capex, nwc]) => ({ fy, end: `${fy}-12-31`, revenueB: rev, ebitB: ebit, dnaB: dna, capexB: capex, nwcB: nwc }));

test('reinvestment is built from capital spending, depreciation, acquisitions and working capital', () => {
  const h = hist([[2022, 100, 15, 5, 8, 10], [2023, 110, 16, 5, 9, 11], [2024, 120, 18, 6, 10, 12], [2025, 130, 20, 6, 11, 13]]);
  const op = operatingReinvestment({ operatingHistory: h, acquisitionsHistory: [{ fy: 2024, end: '2024-12-31', value: 3 }] })!;
  near(op.netCapexB, (9 - 5) + (10 - 6) + (11 - 6));
  assert.equal(op.acquisitionsB, 3);
  near(op.workingCapitalB, 3);
  near(op.reinvestmentB, 13 + 3 + 3);
  near(op.salesToCapital, 30 / 19);
  assert.equal(op.capped, false);
  // Growth with no net reinvestment (capex below depreciation, working capital falling): the 10× ceiling.
  const lean = operatingReinvestment({ operatingHistory: hist([[2022, 100, 15, 5, 4, 10], [2023, 110, 16, 5, 4, 8], [2024, 120, 18, 6, 5, 6], [2025, 130, 20, 6, 5, 4]]) })!;
  assert.equal(lean.capped, true);
  assert.equal(lean.salesToCapital, 10);
  assert.equal(operatingReinvestment({ operatingHistory: h.slice(1) }), null, 'needs four years');
  assert.equal(operatingReinvestment({ operatingHistory: hist([[2022, 100, 1, 1, 1, 1], [2023, 90, 1, 1, 1, 1], [2024, 95, 1, 1, 1, 1], [2025, 99, 1, 1, 1, 1]]) }), null, 'no growth: not measurable');
  assert.equal(operatingReinvestment({ operatingHistory: hist([[2022, 100, 1, 1, 1, 1], [2023, 110, 1, 1, null, 1], [2024, 120, 1, 1, 1, 1], [2025, 130, 1, 1, 1, 1]]) }), null, 'a missing year is not guessed');
  assert.equal(operatingReinvestment({ operatingHistory: hist([[2020, 100, 1, 1, 1, 1], [2023, 110, 1, 1, 1, 1], [2024, 120, 1, 1, 1, 1], [2025, 130, 1, 1, 1, 1]]) }), null, 'years must be consecutive');
});

test('Apple: buybacks no longer make growth look capital-hungry', () => {
  const profile = extractProfile(JSON.parse(readFileSync('../api-server/tests/fixtures/AAPL-facts.json', 'utf8')), null);
  assert.ok(profile.salesToCapital! < 1, `book-capital basis ${profile.salesToCapital}`);
  const op = operatingReinvestment(profile as never)!;
  assert.equal(op.capped, true, 'capital spending about equal to depreciation and working capital falling');
  const s2c = proposeAssumptions(profile as never, null, 'mature' as never, 8).find((p) => p.key === 's2c')!;
  assert.equal(s2c.value, '10');
  assert.match(s2c.basis, /10× ceiling/);
  assert.equal(proposeAssumptions(profile as never, null, 'mature' as never, 8).find((p) => p.key === 's2cTarget'), undefined, 'no blend toward the book-capital history');
});

const base = { price: 50, revenueB: 130, sharesB: 4, cashB: 10, debtB: 20, years: 6, growthPct: 8, exitMultiple: 12, depreciationPctRevenue: 4 };
const form = { ...dcfDefaults, riskFreePct: '4.5', erpPct: '4.2', beta: '1.1', taxPct: '25', preTaxDebtPct: '6', marginNowPct: '15', marginTargetPct: '18', salesToCapital: '1.6', stableGrowthPct: '4.5', stableRocPct: '12', maintenanceCapexRatio: '1.2' };

test('the forecast cash flow reconciles line by line with explicit drivers', () => {
  const r = runDcf(base, form);
  const h = hist([[2022, 100, 15, 5, 8, 10], [2023, 110, 16, 5, 9, 11], [2024, 120, 18, 6, 10, 12], [2025, 130, 20, 6, 11, 13]]);
  const s = impliedStatements(base, form, r, { nwcPctRevenue: 10, history: h, amortizationPctRevenue: 1, acquisitions: [{ fy: 2024, value: 3 }] })!;
  assert.ok(s.checkError < 1e-9);
  let wc = 13, prev = 130;
  s.years.forEach((y, i) => {
    near(y.fcff, y.nopat + y.depreciation - y.capex - y.workingCapitalChange);
    near(y.workingCapitalChange, 0.1 * (r.rows[i].revenue - prev));
    near(y.depreciation, (6 / 130) * r.rows[i].revenue, 1e-12); // the reported total D&A share of revenue
    wc += y.workingCapitalChange; near(y.workingCapital, wc);
    prev = r.rows[i].revenue;
  });
  assert.equal(s.lastFiscalYear, 2025);
  assert.deepEqual(s.actuals.map((a) => a.fy), [2023, 2024, 2025]);
  const fy24 = s.actuals[1];
  near(fy24.capex!, 10 + 3, 1e-12);
  near(fy24.workingCapitalChange!, 1);
  near(fy24.fcff!, 18 * 0.75 + 6 - 13 - 1);
  const html = renderToStaticMarkup(createElement(ImpliedStatementsTable, { s }));
  assert.match(html, /FY2023A/);
  assert.match(html, /FY2026E/);
  assert.match(html, /Capital spending and acquisitions/);
});

test('reported years skip gaps rather than invent a change', () => {
  const a = actualYears(hist([[2021, 90, 9, 4, 5, 8], [2023, 110, 16, 5, 9, 11], [2024, 120, -2, 6, 10, 12]]), 0.25);
  assert.equal(a[0].workingCapitalChange, null, '2021 to 2023 is not a one-year change');
  assert.equal(a[0].growthPct, null);
  assert.equal(a[1].nopat, -2, 'no tax credit on an operating loss');
});

test('working capital never pushes capital spending below depreciation, and a shrinking business releases none', () => {
  const r = runDcf(base, { ...form, salesToCapital: '10' });
  const s = impliedStatements(base, { ...form, salesToCapital: '10' }, r, { nwcPctRevenue: 25, history: [] })!;
  assert.ok(s.checkError < 1e-9);
  for (const y of s.years) assert.ok(y.capex >= y.depreciation - 1e-9, `capex ${y.capex} below D&A ${y.depreciation}`);
  assert.ok(s.notes.some((n) => /held to the growth capital/.test(n)));
  const shrinking = runDcf({ ...base, growthPct: -6 }, form);
  const s2 = impliedStatements({ ...base, growthPct: -6 }, form, shrinking, { nwcPctRevenue: 10, history: [] })!;
  assert.ok(s2.years.slice(0, 2).every((y) => y.workingCapitalChange === 0));
});
