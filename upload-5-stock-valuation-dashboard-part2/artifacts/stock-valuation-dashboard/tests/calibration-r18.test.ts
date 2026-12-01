// R18: calibration — the market-implied premium, long-run growth consistent with it, and the reverse check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDcf, dcfDefaults, impliedErpPct } from '../src/lib/valuation-engine';
import { proposeAssumptions, sustainableStableGrowthPct, type MarketContext } from '../src/lib/assumptions';
import { marketCalibration, type ScanRow } from '../src/components/scanner-panel';
import { erpCheck } from '../src/components/cash-flow-valuation-panel';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const base = { price: 50, revenueB: 100, sharesB: 4, cashB: 10, debtB: 20, years: 8, growthPct: 8, exitMultiple: 2 };
const form = { ...dcfDefaults, riskFreePct: '4.5', erpPct: '4.2', beta: '1.1', taxPct: '22', marginNowPct: '18', marginTargetPct: '22', salesToCapital: '1.8', stableGrowthPct: '4.5', stableRocPct: '14' };

test('the reverse valuation finds the premium that makes the value equal the price', () => {
  // The price also sets the market-value weights in the cost of capital, so the check is the defining property.
  const e = impliedErpPct(base, form)!;
  near(runDcf(base, { ...form, erpPct: String(e) }).perShare, base.price, 1e-6);
  const dearer = impliedErpPct({ ...base, price: 70 }, form)!;
  assert.ok(dearer < e, 'a higher price needs a lower premium to be justified');
  near(runDcf({ ...base, price: 70 }, { ...form, erpPct: String(dearer) }).perShare, 70, 1e-6);
  assert.equal(impliedErpPct({ ...base, price: 5000 }, form), null, 'out of range: no figure');
  assert.equal(impliedErpPct({ ...base, price: 0 }, form), null);
});

test('higher terminal growth raises value as a sensitivity, while the default remains conservative', () => {
  const higherGrowth = runDcf(base, form).perShare;
  const baseline = runDcf(base, { ...form, stableGrowthPct: '2.5' }).perShare;
  assert.ok(higherGrowth > baseline * 1.1, `${higherGrowth} vs ${baseline}`);
  assert.equal(sustainableStableGrowthPct(null, 4.5), 2.5);
});

const market = (): MarketContext => ({ symbol: 'TEST', sic: null, sicDescription: null, period: 'CY2025', beta: null, peerSource: 'none', peers: [],
  summary: { evRevenue: { p25: null, median: null, p75: null, count: 0 }, operatingMarginPct: { p25: null, median: null, p75: null, count: 0 }, revenueGrowth3yPct: { p25: null, median: null, p75: null, count: 0 }, beta: { p25: null, median: null, p75: null, count: 0 } },
  segments: null, notes: [], riskFree: { pct: 4.61, asOf: '2026-10-20' },
  erp: { pct: 4.2, asOf: '2026-10-01', source: 'Damodaran', method: 'x', live: true } });

test('the market premium keeps its publication date; terminal growth stays a conservative default', () => {
  const p = proposeAssumptions(null as never, market(), 'mature' as never, 3);
  const erp = p.find((x) => x.key === 'erp')!;
  assert.equal(erp.value, '4.2');
  assert.equal(erp.source, 'Market');
  assert.match(erp.basis, /2026-10-01/);
  const g = p.find((x) => x.key === 'stableGrowth')!;
  assert.equal(g.value, '2.5');
  assert.equal(g.source, 'Default');
  assert.match(g.basis, /at least 0.25 percentage points below/);
  const noRate = proposeAssumptions(null as never, { ...market(), riskFree: null, erp: null }, 'mature' as never, 3);
  assert.equal(noRate.find((x) => x.key === 'stableGrowth')!.source, 'Default');
  assert.equal(noRate.find((x) => x.key === 'erp'), undefined, 'no market figure: the dated default stays');
});

const row = (impliedErpPct: number | null, value = 100, price = 100): ScanRow => ({ ticker: 'X', name: 'X', businessType: '', floatB: 20, price, value, gap: value / price - 1, buyBelow: null,
  call: 'Hold', lean: null, confidence: null, dataGrade: 'A', error: null, impliedErpPct, erpPct: 4.2 });

test('the scanner compares the premium prices imply for the forecasts with the market premium', () => {
  const c = marketCalibration(Array.from({ length: 30 }, (_, i) => row(2.5 + i * 0.05)))!;
  near(c.impliedErp!.median, 2.5 + 14.5 * 0.05);
  assert.equal(c.marketErp, 4.2);
  assert.equal(marketCalibration(Array.from({ length: 30 }, () => row(null)))!.impliedErp, null);
  assert.match(erpCheck(3.1, 4.2)[0].text, /more cautious than the price/);
  assert.match(erpCheck(4.3, 4.2)[0].text, /close to what the market prices in/);
  assert.equal(erpCheck(null, 4.2).length, 0);
});
