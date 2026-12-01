// Version 5.19: does the cash-flow model behave the way valuation logic says it must? 2,000 made-up companies
// (fixed seed, so every run checks the same ones) across sizes, growth, margins, capital intensity, risk and debt.
// These are checks of logic, not of returns: a model can pass them all and still pick bad stocks, which only the
// backtest on real filings can show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDcf, dcfDefaults, monteCarloDcf, monteCarloSpreads, sumOfParts, type DcfForm } from '../src/lib/valuation-engine';

let seed = 20261017;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const u = (a: number, b: number) => a + (b - a) * rnd();
const lu = (a: number, b: number) => Math.exp(u(Math.log(a), Math.log(b)));
const s = (x: number) => String(x);
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-9, Math.abs(b));

type Company = { base: Parameters<typeof runDcf>[0]; form: DcfForm; o: { holdYears: number }; m: number; s2c: number };
const companies: Company[] = Array.from({ length: 2000 }, () => {
  const revenueB = lu(0.5, 500), sharesB = lu(0.05, 15), rf = u(3.5, 5.5);
  const base = { price: (revenueB * lu(0.5, 10)) / sharesB, revenueB, sharesB, cashB: revenueB * u(0, 0.3), debtB: revenueB * u(0, 0.8), years: Math.round(u(5, 10)), growthPct: u(-5, 30), exitMultiple: 3 };
  const form: DcfForm = { ...dcfDefaults, riskFreePct: s(rf), erpPct: s(u(4, 6)), beta: s(u(0.6, 1.8)), preTaxDebtPct: s(rf + u(1, 4)), taxPct: s(u(15, 25)),
    marginNowPct: s(u(-10, 45)), marginTargetPct: s(u(5, 45)), salesToCapital: s(u(0.5, 4)), salesToCapitalTarget: rnd() < 0.5 ? '' : s(u(0.5, 4)),
    stableGrowthPct: s(u(1, 3.4)), stableRocPct: s(u(6, 30)) };
  return { base, form, o: { holdYears: Math.round(u(0, 2)) }, m: u(5, 40), s2c: u(0.5, 4) };
});
const each = (fn: (c: Company) => void) => companies.forEach(fn);

test('every company gets a finite value, and raising money never adds value per share', () => each(({ base, form, o }) => {
  const r = runDcf(base, form, o);
  assert.ok(Number.isFinite(r.perShare) && Number.isFinite(r.perShareBeforeDilution));
  assert.ok(r.perShare <= r.perShareBeforeDilution + 1e-9);
}));

test('size does not matter: three times the company and the shares is the same value per share', () => each(({ base, form, o }) => {
  const r = runDcf(base, form, o);
  const k = runDcf({ ...base, revenueB: base.revenueB * 3, cashB: base.cashB * 3, debtB: base.debtB * 3, sharesB: base.sharesB * 3 }, form, o);
  assert.ok(rel(k.perShare, r.perShare) < 1e-9);
}));

test('extra cash adds exactly that cash per share', () => each(({ base, form, o }) => {
  const r = runDcf(base, form, o), dc = base.revenueB * 0.1;
  const c = runDcf({ ...base, cashB: base.cashB + dc }, form, o);
  assert.ok(Math.abs(c.perShareBeforeDilution - r.perShareBeforeDilution - dc / base.sharesB) < 1e-6 * Math.max(1, Math.abs(r.perShareBeforeDilution)));
}));

test('a higher target margin always gives a higher value', () => each(({ base, form, o }) => {
  const r = runDcf(base, form, o);
  assert.ok(runDcf(base, { ...form, marginTargetPct: s(Number(form.marginTargetPct) + 2) }, o).perShareBeforeDilution > r.perShareBeforeDilution);
}));

test('a higher risk premium gives a lower value when every cash flow is positive', () => {
  let n = 0;
  each(({ base, form, o }) => {
    const r = runDcf(base, form, o);
    if (!(r.rows.every((x) => x.fcff > 0) && r.terminalValue > 0)) return;
    n++;
    assert.ok(runDcf(base, { ...form, erpPct: s(Number(form.erpPct) + 1) }, o).perShareBeforeDilution < r.perShareBeforeDilution);
  });
  assert.ok(n > 1000);
});

test('growth adds value only when the return on new capital beats the cost of capital', () => {
  let up = 0, down = 0;
  each(({ base, form, m, s2c }) => {
    const roc = s2c * (m / 100) * (1 - Number(form.taxPct) / 100) * 100;
    const f = { ...form, beta: '1', marginNowPct: s(m), marginTargetPct: s(m), salesToCapital: s(s2c), salesToCapitalTarget: '', stableRocPct: s(roc) };
    const slow = runDcf(base, f, { holdYears: 2, growthPct: 5 }), fast = runDcf(base, f, { holdYears: 2, growthPct: 15 });
    const w = slow.wacc * 100;
    if (roc > 1.25 * w) { up++; assert.ok(fast.perShareBeforeDilution > slow.perShareBeforeDilution); }
    if (roc < 0.8 * w) { down++; assert.ok(fast.perShareBeforeDilution < slow.perShareBeforeDilution); }
    // A long-run return equal to the cost of capital: long-run growth neither adds nor destroys value.
    const fe = { ...f, stableRocPct: s(slow.stableWacc * 100) };
    const g1 = runDcf(base, { ...fe, stableGrowthPct: '1' }, { holdYears: 2, growthPct: 5 }), g3 = runDcf(base, { ...fe, stableGrowthPct: '3' }, { holdYears: 2, growthPct: 5 });
    assert.ok(rel(g3.terminalValue / (g3.revN * 1.03), g1.terminalValue / (g1.revN * 1.01)) < 1e-9);
  });
  assert.ok(up > 1000 && down > 50);
});

test('a business already in steady state is worth the same with a 5- or 10-year forecast', () => each(({ base, form, m, s2c }) => {
  const gs = Number(form.stableGrowthPct);
  // Steady state: growth at the long-run rate, flat margin and sales-to-capital, beta 1 (so the forecast and
  // long-run costs of capital match), and the long-run return equal to the forecast's on start-of-year capital.
  const roc = s2c * (m / 100) * (1 - Number(form.taxPct) / 100);
  const f = { ...form, beta: '1', marginNowPct: s(m), marginTargetPct: s(m), salesToCapital: s(s2c), salesToCapitalTarget: '', stableRocPct: s(roc * (1 + gs / 100) * 100) };
  const five = runDcf({ ...base, years: 5 }, f, { holdYears: 0, growthPct: gs }), ten = runDcf({ ...base, years: 10 }, f, { holdYears: 0, growthPct: gs });
  assert.ok(rel(ten.operatingValue, five.operatingValue) < 1e-9);
  assert.ok(rel(five.steadyStateRoc, roc * (1 + gs / 100)) < 1e-12, 'runDcf reports that return as steadyStateRoc');
}));

test('one segment that is the whole company gives the consolidated value', () => each(({ base, form, o }) => {
  const r = runDcf(base, form, o);
  const sp = sumOfParts(base, form, o, [{ key: 'a', name: 'All', revenueB: base.revenueB, growthPct: base.growthPct, marginNowPct: Number(form.marginNowPct), marginTargetPct: Number(form.marginTargetPct) }], 0);
  assert.ok(rel(sp.perShare, r.perShareBeforeDilution) < 1e-9);
}));

test('Monte Carlo: ordered percentiles with the single best estimate inside the 10th-90th band', () => {
  companies.slice(0, 40).forEach(({ base, form, o }, i) => {
    const r = runDcf(base, form, o);
    const mc = monteCarloDcf(base, form, o, monteCarloSpreads({ stableRocPct: Number(form.stableRocPct), stableWaccPct: r.stableWacc * 100 }), { runs: 2000, price: base.price, seed: i + 1 });
    assert.ok(mc.p10 <= mc.p50 && mc.p50 <= mc.p90);
    assert.ok(r.perShare >= mc.p10 && r.perShare <= mc.p90);
  });
});

