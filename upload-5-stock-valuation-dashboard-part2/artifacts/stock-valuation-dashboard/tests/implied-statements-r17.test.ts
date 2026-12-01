// R17: statements implied by the cash-flow forecast reconcile with the rows the value uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runDcf, dcfDefaults } from '../src/lib/valuation-engine';
import { impliedStatements } from '../src/lib/implied-statements';
import ImpliedStatementsTable from '../src/components/implied-statements-table';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const base = { price: 50, revenueB: 100, sharesB: 4, cashB: 10, debtB: 20, years: 6, growthPct: 10, exitMultiple: 2, depreciationPctRevenue: 4 };
const form = { ...dcfDefaults, riskFreePct: '4.5', erpPct: '4.5', beta: '1.1', taxPct: '25', preTaxDebtPct: '6', marginNowPct: '15', marginTargetPct: '20', salesToCapital: '2', stableGrowthPct: '2.5', stableRocPct: '12', maintenanceCapexRatio: '1.2' };

test('cash flow, invested capital, cash and returns reconcile with the value rows', () => {
  const r = runDcf(base, form);
  const s = impliedStatements(base, form, r)!;
  assert.ok(s.checkError < 1e-9);
  near(s.openingInvestedCapital, 50);
  let ic = 50;
  s.years.forEach((y, i) => {
    const row = r.rows[i];
    near(y.fcff, y.nopat - y.growthCapital - y.extraMaintenance);
    near(y.ebit, row.revenue * row.margin);
    near(y.roicPct, (row.nopat / ic) * 100);
    ic += row.reinvestment;
    near(y.investedCapital, ic);
    near(y.netAssets, y.investedCapital + y.cash - y.debt);
  });
  near(s.years[0].interest, 0.06 * 20, 1e-12);
  near(s.years[0].interestIncome, r.rf * 10, 1e-12);
  near(s.years[0].netIncome, (s.years[0].ebit - 1.2 + r.rf * 10) * 0.75);
  assert.ok(s.years[0].extraMaintenance > 0, 'maintenance above depreciation is a cash cost');
});

test('loss years pay no tax and funding raises shares and debt', () => {
  const lossy = { ...form, marginNowPct: '-20', marginTargetPct: '15', minCashPctRevenue: '10', equityFundingPct: '50' };
  const b = { ...base, cashB: 1, growthPct: 30 };
  const r = runDcf(b, lossy);
  const s = impliedStatements(b, lossy, r)!;
  assert.equal(s.years[0].tax, 0);
  assert.ok(s.years.some((y) => y.raised > 0));
  const raisedYear = s.years.find((y) => y.raised > 0)!;
  assert.ok(raisedYear.debt > 20 && raisedYear.shares > 4);
});

test('incomplete inputs give no statements; the table renders with a consensus EPS row', () => {
  assert.equal(impliedStatements(base, { ...form, salesToCapital: '' }, runDcf(base, form)), null);
  const s = impliedStatements(base, form, runDcf(base, form))!;
  const html = renderToStaticMarkup(createElement(ImpliedStatementsTable, { s, consensusEps: [2.5, 2.9, null] }));
  assert.match(html, /Consensus EPS/);
  assert.match(html, /all reconcile/);
});

test('debt raised follows the engine’s own funding split, including a blank equity share (all debt)', () => {
  const lossy = { ...form, marginNowPct: '-20', marginTargetPct: '15', minCashPctRevenue: '10', equityFundingPct: '' };
  const r = runDcf(base, lossy);
  const s = impliedStatements(base, lossy, r)!;
  const raised = r.rows.reduce((a, x) => a + x.raised, 0);
  assert.ok(raised > 0, 'the case needs outside money');
  assert.equal(r.rows.reduce((a, x) => a + x.newShares, 0), 0, 'no shares issued');
  near(s.years.at(-1)!.debt, 20 + raised);
  r.rows.forEach((row) => near(row.newDebt, row.raised));
});
