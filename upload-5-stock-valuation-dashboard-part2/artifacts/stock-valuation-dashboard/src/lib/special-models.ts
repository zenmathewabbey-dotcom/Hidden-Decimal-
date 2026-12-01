// Valuation models for businesses an enterprise cash-flow model cannot value:
//  - equity: banks, insurers and other balance-sheet lenders, valued on book value plus the value of
//    returns on equity above the cost of equity (an excess-return model), with a dividend model cross-check;
//  - reit: real-estate trusts, valued on funds from operations after recurring capital spending (AFFO);
//  - pipeline: companies with no meaningful revenue yet (clinical-stage drug developers and other
//    pre-revenue businesses), valued on net cash plus a risk-weighted product value that the user sets.
//  - resource: reserve-owning extraction companies, valued on a finite-life, declining cash-flow stream.
// Every default comes from the company's filings or from the shared discount-rate inputs, and is editable.

import type { FinancialsBlock } from '@workspace/api-client-react';
import type { Archetype } from '@/lib/archetypes';

export type SpecialKind = 'equity' | 'reit' | 'pipeline' | 'resource';
export type YV = { fy: number; value: number };

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quantile = (xs: number[], q: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * q; const lo = Math.floor(i); const hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const n = (s: string) => (s.trim() === '' ? Number.NaN : Number(s));

/** Which special model fits, if any. Pre-revenue companies are checked first because they have no revenue
 *  for any other model to work with; balance-sheet businesses next. Pure. */
export function specialKindFor(a: Archetype, opts: { commercialPharma: boolean; preRevenue: boolean; sectorFlag?: string | null; equityRecordYears?: number }): SpecialKind | null {
  if (a === 'bank' || a === 'insurance') return 'equity';
  // Utilities are balance-sheet businesses. Always route them away from generic FCFF/WACC; sparse ROE history
  // becomes a missing-input state in the equity model rather than a fallback to an unsuitable operating DCF.
  if (a === 'utility') return 'equity';
  if (a === 'reit') return 'reit';
  // Finite reserves do not support a generic perpetual-growth terminal value. The resource model requires an
  // explicit through-cycle distributable cash flow and proved reserve life before it will produce a value.
  if (a === 'commodity') return 'resource';
  if (opts.preRevenue) return 'pipeline';
  if (a === 'biotech' && !opts.commercialPharma) return 'pipeline';
  return null;
}

export const KIND_LABEL: Record<SpecialKind, string> = {
  equity: 'Excess-return model on equity',
  reit: 'Property cash-flow (AFFO) model',
  pipeline: 'Net cash plus risk-weighted product value',
  resource: 'Finite-life reserve cash-flow model',
};

// ---------------------------------------------------------------- equity (banks, insurers)

export type EquityForm = { bookPerShare: string; roeNowPct: string; roeLongPct: string; years: string; payoutPct: string; costEquityPct: string; stableGrowthPct: string; dpsNow: string };
export type ReitForm = { affoPerShare: string; growthPct: string; years: string; costEquityPct: string; stableGrowthPct: string; dpsNow: string };
export type PipelineForm = { peakSalesB: string; probabilityPct: string; yearsToLaunch: string; marginPct: string; yearsAtPeak: string; costEquityPct: string; taxPct: string };
export type ResourceForm = { annualCashFlowB: string; reserveLifeYears: string; annualDeclinePct: string; standardizedMeasureB: string; costEquityPct: string };
export type SpecialForm = { equity: EquityForm; reit: ReitForm; pipeline: PipelineForm; resource: ResourceForm };

export const emptySpecialForm = (): SpecialForm => ({
  equity: { bookPerShare: '', roeNowPct: '', roeLongPct: '', years: '10', payoutPct: '', costEquityPct: '', stableGrowthPct: '', dpsNow: '' },
  reit: { affoPerShare: '', growthPct: '', years: '5', costEquityPct: '', stableGrowthPct: '', dpsNow: '' },
  pipeline: { peakSalesB: '', probabilityPct: '', yearsToLaunch: '', marginPct: '', yearsAtPeak: '', costEquityPct: '', taxPct: '' },
  resource: { annualCashFlowB: '', reserveLifeYears: '', annualDeclinePct: '', standardizedMeasureB: '', costEquityPct: '' },
});

export type SpecialContext = {
  symbol?: string;
  fin: FinancialsBlock | null | undefined;
  sharesB: number;
  cashB: number;
  debtB: number;
  price: number;
  costEquityPct: number; // shared CAPM cost of equity
  /** Shared cost of capital (WACC). The reserve model discounts before-financing cash flow at this rate (version 5.13). */
  waccPct?: number;
  stableGrowthPct: number; // shared long-run growth
  taxPct: number;
  dpsHistory?: YV[];
  resourceOperatingHistory?: { fy: number; ebitB: number | null; dnaB: number | null; capexB: number | null; nwcB: number | null }[];
};

export type Proposal = { field: string; value: string; label: string; basis: string };

/** Defaults for every special model from the filings and the shared discount-rate inputs. Pure. */
export function proposeSpecial(kind: SpecialKind, c: SpecialContext): Proposal[] {
  const f = c.fin;
  const out: Proposal[] = [];
  const ke = c.costEquityPct;
  const g = Math.min(c.stableGrowthPct, ke - 1);
  const lastDps = f?.dpsHistory.at(-1)?.value;
  if (kind === 'equity') {
    const eq = f?.commonEquityB.at(-1)?.value;
    const roes = (f?.roePct ?? []).map((r) => r.value);
    const last3 = roes.slice(-3);
    if (eq != null && c.sharesB > 0) out.push({ field: 'bookPerShare', value: String(r2(eq / c.sharesB)), label: 'Book value per share', basis: `Common equity of $${fmt(eq, 1)}bn (shareholders' equity less preferred stock) ÷ ${fmt(c.sharesB, 3)}bn shares.${f?.tangibleCommonB != null ? ` Tangible book (less goodwill and intangibles) is $${fmt(f.tangibleCommonB / c.sharesB, 2)} a share.` : ''}` });
    if (last3.length) out.push({ field: 'roeNowPct', value: String(r1(mean(last3)!)), label: 'Return on equity today', basis: `Average of the last ${last3.length} years (${last3.map((v) => `${fmt(v)}%`).join(', ')}): net income to common ÷ average common equity.` });
    if (roes.length) {
      const med = median(roes)!;
      out.push({ field: 'roeLongPct', value: String(r1(med)), label: 'Long-run return on equity', basis: `Median of the ${roes.length}-year record (range ${fmt(Math.min(...roes))}% to ${fmt(Math.max(...roes))}%): what the business has sustained through good and bad years. Returns reach it by the end of the forecast and hold after that.` });
    }
    if (f?.payoutPct3y != null) out.push({ field: 'payoutPct', value: String(r1(clamp(f.payoutPct3y, 0, 100))), label: 'Payout (dividends + buybacks)', basis: `Share of net income returned to shareholders over 3 years${f.payoutPct3y > 100 ? ` (${fmt(f.payoutPct3y)}%, capped at 100%)` : ''}; the rest is retained and grows book value.` });
    if (lastDps != null) out.push({ field: 'dpsNow', value: String(lastDps), label: 'Dividend per share', basis: 'Latest annual dividend declared per share; used by the dividend cross-check.' });
  }
  if (kind === 'reit') {
    const affo = f?.affoPerShare.at(-1)?.value;
    const ffo = f?.ffoPerShare.at(-1)?.value;
    const series = (f?.affoPerShare.length ?? 0) >= 4 ? f!.affoPerShare : f?.ffoPerShare ?? [];
    if (affo != null) out.push({ field: 'affoPerShare', value: String(affo), label: 'AFFO per share', basis: `Funds from operations (net income + depreciation − gains on property sales + impairments) less capital improvements, per diluted share.${ffo != null ? ` FFO before capital improvements is $${fmt(ffo, 2)}.` : ''}` });
    else if (ffo != null) out.push({ field: 'affoPerShare', value: String(ffo), label: 'AFFO per share', basis: 'Funds from operations per diluted share. Capital improvements are not tagged in the filings, so this is FFO, which overstates cash available to shareholders; lower it by the recurring capital spending in the annual report.' });
    if (series.length >= 4) {
      const a = series.at(-1)!.value, b0 = series[Math.max(0, series.length - 6)];
      const yrs = series.at(-1)!.fy - b0.fy;
      if (a > 0 && b0.value > 0 && yrs > 0) {
        const cg = (Math.pow(a / b0.value, 1 / yrs) - 1) * 100;
        out.push({ field: 'growthPct', value: String(r1(clamp(cg, -3, 8))), label: 'Starting growth per share', basis: `Per-share growth over ${yrs} years was ${fmt(cg)}% a year${cg > 8 || cg < -3 ? ', held within −3% to 8%' : ''}; it fades to stable growth over the forecast.` });
      }
    }
    if (lastDps != null) out.push({ field: 'dpsNow', value: String(lastDps), label: 'Dividend per share', basis: 'Latest annual dividend declared per share; used by the dividend cross-check.' });
  }
  if (kind === 'pipeline') {
    out.push({ field: 'taxPct', value: String(r1(c.taxPct)), label: 'Tax rate on product profits', basis: 'Shared tax-rate input.' });
  }
  if (kind === 'resource') {
    if (c.symbol?.toUpperCase() === 'EOG') {
      out.push({
        field: 'reserveLifeYears',
        value: '12.3',
        label: 'SEC proved-reserve / production ratio (2025)',
        basis: 'Calculated: 5,514 MMBoe proved reserves at 2025-12-31 ÷ 449.8 MMBoe produced in 2025 = 12.26 years, rounded to 12.3. Latest available EOG 10-K reserve/production figures; this is an R/P estimate, not a company-reported reserve-life metric. Source: https://www.sec.gov/Archives/edgar/data/821189/000082118926000054/eog-20251231.htm',
      });
      out.push({
        field: 'standardizedMeasureB',
        value: '41.317',
        label: 'SEC standardized measure (2025)',
        basis: 'EOG 2025 10-K standardized measure of discounted future net cash flows from proved reserves: United States $40.877bn + Trinidad $0.440bn = $41.317bn. SEC-prescribed 10% discount and 12-month average prices; the filing warns this is not current fair value. Used as a sourced reserve-value cross-check when an operating decline forecast is unavailable. Source: https://www.sec.gov/Archives/edgar/data/821189/000082118926000054/eog-20251231.htm',
      });
    }
    const history = (c.resourceOperatingHistory ?? []).filter((row) => Number.isInteger(row.fy))
      .sort((a, b) => a.fy - b.fy);
    const taxRate = c.taxPct / 100;
    const cashFlows = history.slice(1).flatMap((row, index) => {
      const prior = history[index];
      if (row.fy !== prior.fy + 1 || ![row.ebitB, row.dnaB, row.capexB, row.nwcB, prior.nwcB].every((value) => value != null && Number.isFinite(value))) return [];
      return [{
        fy: row.fy,
        ebitAfterTaxB: row.ebitB! * (1 - taxRate),
        dnaB: row.dnaB!,
        capexB: row.capexB!,
        changeNwcB: row.nwcB! - prior.nwcB!,
        fcffB: row.ebitB! * (1 - taxRate) + row.dnaB! - row.capexB! - (row.nwcB! - prior.nwcB!),
      }];
    }).slice(-5);
    const normalizedCashFlow = Number.isFinite(taxRate) && taxRate >= 0 && taxRate < 1 && cashFlows.length >= 3
      ? median(cashFlows.map((row) => row.fcffB)) : null;
    if (normalizedCashFlow != null && normalizedCashFlow > 0) {
      out.push({
        field: 'annualCashFlowB',
        value: String(r2(normalizedCashFlow)),
        label: '5-year median SEC unlevered cash-flow proxy',
        basis: `Median EBIT after tax + depreciation − reported capital spending − change in working capital across ${cashFlows[0].fy}–${cashFlows.at(-1)!.fy}; uses the shared ${fmt(c.taxPct)}% tax assumption. This is an editable filing-based proxy, not commodity-price-normalized; check it against a mid-cycle price deck and sustaining-capital needs.`,
      });
    }
  }
  // Version 5.13: the reserve model's cash flow is before financing and net debt is subtracted afterwards, so it is
  // discounted at the cost of capital. Discounting it at the cost of equity and then subtracting debt counted
  // the debt twice (once in the higher rate, once in the subtraction).
  if (kind === 'resource' && c.waccPct != null && Number.isFinite(c.waccPct) && c.waccPct > 0) out.push({ field: 'costEquityPct', value: String(r2(c.waccPct)), label: 'Discount rate (cost of capital)', basis: 'Shared cost of capital (WACC): the cash flow entered is before financing, and net debt is subtracted afterwards.' });
  else out.push({ field: 'costEquityPct', value: String(r2(ke)), label: 'Cost of equity', basis: 'Shared CAPM cost of equity: risk-free rate + beta × equity risk premium.' });
  if (kind !== 'pipeline' && kind !== 'resource') out.push({ field: 'stableGrowthPct', value: String(r2(g)), label: 'Stable growth', basis: 'Shared long-run growth, kept below the cost of equity.' });
  return out;
}

export type SpecialMethod = { label: string; value: number; weight: number; note: string };
export type SpecialResult = {
  kind: SpecialKind;
  ok: boolean;
  missing: string[];
  blocker: string | null;
  base: number;
  low: number;
  high: number;
  methods: SpecialMethod[];
  terminalShare: number;
  implied: { label: string; value: number; unit: '%' | '$bn' | '$'; compare: string } | null;
  rows: { label: string; value: string }[];
  notes: string[];
  recordYears: number;
  speculative: boolean;
};

/** Excess-return value per share: book value + PV of (ROE − ke) × opening book, ROE moving in a straight line
 *  from today to the long-run level over the forecast, then a growing perpetuity of the long-run excess return. Pure. */
export function excessReturnValue(p: { bv0: number; roeNow: number; roeLong: number; years: number; payout: number; ke: number; g: number }) {
  if (!Object.values(p).every(Number.isFinite) || !(p.bv0 > 0 && p.ke > 0 && p.g > -1 && p.g < p.ke)
    || !Number.isInteger(p.years) || p.years < 1 || p.years > 100 || p.payout < 0 || p.payout > 1
    || Math.min(p.roeNow,p.roeLong)*(1-p.payout) <= -1) return {value:NaN,tv:NaN,pv:NaN,terminalShare:NaN};
  let bv = p.bv0;
  let pv = 0;
  for (let t = 1; t <= p.years; t++) {
    const roe = p.roeNow + (p.roeLong - p.roeNow) * (t / p.years);
    pv += ((roe - p.ke) * bv) / Math.pow(1 + p.ke, t);
    bv += roe * bv * (1 - p.payout);
  }
  // A business earning less than its cost of equity destroys value with every dollar it retains, so it is not
  // assumed to keep growing its book forever: below the cost of equity, the terminal value has no growth (the shortfall
  // is still charged on today's book, every year). At or above it, book grows at the stable rate as usual.
  const gT = p.roeLong < p.ke ? Math.min(0, p.g) : p.g;
  const tv = p.ke > gT ? (((p.roeLong - p.ke) * bv) / (p.ke - gT)) / Math.pow(1 + p.ke, p.years) : Number.NaN;
  const value = p.bv0 + pv + tv;
  return { value, tv, pv, terminalShare: value > 0 ? Math.max(0, tv) / value : Number.NaN };
}

/** Two-stage growing cash flow per share: grows from g1 fading to g over N years, then a perpetuity. Pure. */
export function twoStageValue(p: { cf0: number; g1: number; g: number; years: number; k: number }) {
  if (!Object.values(p).every(Number.isFinite) || !(p.cf0 > 0 && p.k > 0 && p.g > -1 && p.g < p.k && p.g1 > -1)
    || !Number.isInteger(p.years) || p.years < 1 || p.years > 100) return {value:NaN,tv:NaN,terminalShare:NaN};
  let cf = p.cf0;
  let pv = 0;
  for (let t = 1; t <= p.years; t++) {
    const gt = p.g1 + (p.g - p.g1) * ((t - 1) / Math.max(1, p.years - 1));
    cf *= 1 + gt;
    pv += cf / Math.pow(1 + p.k, t);
  }
  const tv = p.k > p.g ? ((cf * (1 + p.g)) / (p.k - p.g)) / Math.pow(1 + p.k, p.years) : Number.NaN;
  const value = pv + tv;
  return { value, tv, terminalShare: value > 0 ? tv / value : Number.NaN };
}

/** Risk-weighted product value in $bn: sales ramp to peak over 4 years after launch, hold for the years at
 *  peak, then fall away over 3 years as exclusivity ends; after-tax operating profit is discounted. Pure. */
export function productValue(p: { peakB: number; prob: number; launch: number; margin: number; atPeak: number; k: number; tax: number }) {
  if (!Object.values(p).every(Number.isFinite) || !(p.peakB >= 0 && p.prob >= 0 && p.prob <= 1 && p.margin >= 0 && p.margin <= 1 && p.k > 0 && p.tax >= 0 && p.tax <= 1)
    || !Number.isInteger(p.launch) || p.launch < 0 || p.launch > 100 || !Number.isInteger(p.atPeak) || p.atPeak < 0 || p.atPeak > 100) return NaN;
  let pv = 0;
  const ramp = 4;
  const fall = 3;
  const end = p.launch + ramp + p.atPeak + fall;
  for (let t = 1; t <= end; t++) {
    let share = 0;
    if (t > p.launch && t <= p.launch + ramp) share = (t - p.launch) / ramp;
    else if (t > p.launch + ramp && t <= p.launch + ramp + p.atPeak) share = 1;
    else if (t > p.launch + ramp + p.atPeak) share = Math.max(0, 1 - (t - p.launch - ramp - p.atPeak) / fall);
    pv += (p.peakB * share * p.margin * (1 - p.tax)) / Math.pow(1 + p.k, t);
  }
  return pv * p.prob;
}

/** Present value of a declining, finite-life reserve cash-flow stream. There is no terminal value. */
export function finiteReserveValue(p: { annualCashFlowB: number; lifeYears: number; annualDecline: number; costEquity: number }) {
  if (!(p.lifeYears >= 1) || !(p.costEquity > 0) || !Number.isFinite(p.annualCashFlowB)
    || !Number.isFinite(p.annualDecline) || p.annualDecline < 0 || p.annualDecline >= 1) return Number.NaN;
  let value = 0;
  for (let year = 1; year <= Math.floor(p.lifeYears); year += 1) {
    value += p.annualCashFlowB * Math.pow(1 - p.annualDecline, year - 1) / Math.pow(1 + p.costEquity, year);
  }
  return value;
}

const bisect = (f: (x: number) => number, lo: number, hi: number, target: number) => {
  let a = lo, b = hi, fa = f(a) - target, fb = f(b) - target;
  if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) return Number.NaN;
  for (let i = 0; i < 80; i++) { const m = (a + b) / 2; const fm = f(m) - target; if (!Number.isFinite(fm)) return Number.NaN; if (fa * fm <= 0) { b = m; fb = fm; } else { a = m; fa = fm; } }
  return (a + b) / 2;
};

export function runSpecial(kind: SpecialKind, form: SpecialForm, c: SpecialContext): SpecialResult {
  const fin = c.fin;
  const res: SpecialResult = { kind, ok: false, missing: [], blocker: null, base: Number.NaN, low: Number.NaN, high: Number.NaN, methods: [], terminalShare: Number.NaN, implied: null, rows: [], notes: kind === 'reit' ? [...(fin?.notes ?? [])] : [], recordYears: fin?.years ?? 0, speculative: kind === 'pipeline' };

  if (kind === 'equity') {
    const e = form.equity;
    const bv0 = n(e.bookPerShare), roeNow = n(e.roeNowPct) / 100, roeLong = n(e.roeLongPct) / 100, years = n(e.years), payout = n(e.payoutPct) / 100, ke = n(e.costEquityPct) / 100, g = n(e.stableGrowthPct) / 100;
    if (!(bv0 > 0)) res.missing.push('book value per share');
    if (!Number.isFinite(roeNow)) res.missing.push('return on equity today');
    if (!Number.isFinite(roeLong)) res.missing.push('long-run return on equity');
    if (!(ke > 0)) res.missing.push('cost of equity');
    if (!(Number.isInteger(years) && years >= 1 && years <= 100)) res.missing.push('forecast years (integer 1–100)');
    if (res.missing.length) return res;
    if (!(Number.isFinite(payout) && payout >= 0 && payout <= 1)) res.missing.push('explicit payout between 0% and 100%');
    if (!(Number.isFinite(g) && g > -1 && g < ke)) res.missing.push('explicit stable growth below cost of equity and above -100%');
    if (g > 0 && roeLong >= ke && g > roeLong) res.missing.push('terminal growth cannot exceed sustainable return on equity without external capital');
    if (res.missing.length) return res;
    const pay = payout;
    const gg = g;
    const run = (rl: number, k: number) => excessReturnValue({ bv0, roeNow, roeLong: rl, years, payout: pay, ke: k, g: gg });
    const base = run(roeLong, ke);
    if (roeLong < ke) res.notes.push(`Long-run return on equity (${fmt(roeLong * 100)}%) is below the cost of equity (${fmt(ke * 100)}%), so the book is not assumed to keep growing after the forecast: growth at a return below the cost of equity would destroy value.`);
    const roes = (fin?.roePct ?? []).map((r) => r.value / 100);
    const lowRoe = Math.min(roeLong, quantile(roes, 0.25) ?? roeLong - 0.02);
    const highRoe = Math.max(roeLong, quantile(roes, 0.75) ?? roeLong + 0.02);
    const low = run(lowRoe, ke + 0.0075).value;
    const high = run(highRoe, Math.max(gg + 0.01, ke - 0.0075)).value;
    // Cross-check: cash returned to shareholders (dividends + buybacks) per share, growing at the rate the
    // retained part of earnings can sustain and fading to stable growth. Buybacks count, because many
    // lenders return as much through them as through dividends.
    const gSust = clamp(roeLong * (1 - pay), -0.02, 0.08);
    const returned0 = roeNow * bv0 * pay;
    const cashReturned = Number.isFinite(payout) && pay >= 0.2 && returned0 > 0 ? twoStageValue({ cf0: returned0, g1: gSust, g: gg, years, k: ke }).value : Number.NaN;
    const crUsable = Number.isFinite(cashReturned);
    res.methods = [
      { label: 'Excess-return model on equity', value: base.value > 0 ? base.value : Number.NaN, weight: 1, note: base.value > 0 ? 'Book value plus the value of returns above the cost of equity' : 'Raw estimate is nonpositive; it is not a supported share-price estimate.' },
      { label: 'Cash returned to shareholders', value: crUsable && cashReturned > 0 ? cashReturned : Number.NaN, weight: 0, note: crUsable ? `Diagnostic only, zero weight. Dividends + buybacks of $${fmt(returned0, 2)} a share, growing ${fmt(gSust * 100)}% (retained return on equity), fading to stable growth` : 'No weight: payout unknown or under 20% of earnings' },
    ];
    const used = res.methods.filter((m) => m.weight > 0 && Number.isFinite(m.value));
    const w = used.reduce((a, m) => a + m.weight, 0);
    res.base = w > 0 ? used.reduce((a, m) => a + m.value * m.weight, 0) / w : Number.NaN;
    res.low = Math.min(res.base, Math.max(0, low));
    res.high = Math.max(res.base, 0, high);
    res.terminalShare = base.terminalShare;
    const impliedRoe = c.price > 0 ? bisect((rl) => run(rl, ke).value, -0.2, 0.6, c.price) : Number.NaN;
    if (Number.isFinite(impliedRoe)) res.implied = { label: 'Price-implied long-run return on equity', value: impliedRoe * 100, unit: '%', compare: `record median ${fmt(median(roes.map((r) => r * 100)) ?? Number.NaN)}%, cost of equity ${fmt(ke * 100)}%` };
    const pb = c.price / bv0;
    const tbv = fin?.tangibleCommonB != null && c.sharesB > 0 ? fin.tangibleCommonB / c.sharesB : Number.NaN;
    res.rows = [
      { label: 'Price ÷ book value', value: `${fmt(pb, 2)}×` },
      { label: 'Price ÷ tangible book', value: tbv > 0 ? `${fmt(c.price / tbv, 2)}×` : '—' },
      { label: 'Justified price ÷ book', value: ke > gg ? `${fmt((roeLong - gg) / (ke - gg), 2)}×` : '—' },
      { label: 'Book value growth, 5 years', value: fin?.bookGrowth5yPct != null ? `${fmt(fin.bookGrowth5yPct)}% a year` : '—' },
      { label: 'Excess return today', value: `${fmt((roeNow - ke) * 100)} pts` },
      { label: 'Share of value that is book value today', value: base.value > 0 ? `${fmt((bv0 / base.value) * 100, 0)}%` : '—' },
    ];
    if (roeLong < ke) res.notes.push(`The long-run return on equity (${fmt(roeLong * 100)}%) is below the cost of equity (${fmt(ke * 100)}%), so the business is worth less than its book value on these inputs.`);
    if (Number.isFinite(base.value) && base.value <= 0) {
      res.blocker = `The raw excess-return estimate is ${fmt(base.value)} per share. A nonpositive model output is not evidence that the company is worth $0; no price target is supported until the long-run ROE assumptions are validated.`;
      res.notes.push(res.blocker);
      res.base = res.low = res.high = Number.NaN;
      res.terminalShare = Number.NaN;
      res.ok = false;
      return res;
    }
    if (roes.length < 5) res.notes.push(`Only ${roes.length} years of return on equity are available, so the long-run level is uncertain.`);
    res.ok = Number.isFinite(res.base);
    return res;
  }

  if (kind === 'reit') {
    const r = form.reit;
    const affo = n(r.affoPerShare), g1 = n(r.growthPct) / 100, years = n(r.years), k = n(r.costEquityPct) / 100, g = n(r.stableGrowthPct) / 100;
    if (!(affo > 0)) res.missing.push('AFFO per share (positive)');
    if (!(k > 0)) res.missing.push('cost of equity');
    if (!(Number.isInteger(years) && years >= 1 && years <= 100)) res.missing.push('forecast years (integer 1–100)');
    if (res.missing.length) return res;
    if (!(Number.isFinite(g) && g > -1 && g < k)) res.missing.push('explicit stable growth below cost of equity and above -100%');
    if (!(Number.isFinite(g1) && g1 > -1)) res.missing.push('explicit forecast AFFO growth above -100%');
    if (res.missing.length) return res;
    const gg = g;
    const g0 = g1;
    const run = (gs: number, kk: number) => twoStageValue({ cf0: affo, g1: gs, g: gg, years, k: kk });
    const base = run(g0, k);
    const dps = n(r.dpsNow);
    const ddm = dps > 0 ? twoStageValue({ cf0: dps, g1: g0, g: gg, years, k }).value : Number.NaN;
    res.methods = [
      { label: 'AFFO cash-flow model', value: base.value, weight: 1, note: 'Cash available to shareholders after recurring property spending' },
      { label: 'Dividend model', value: ddm, weight: 0, note: dps > 0 ? 'Diagnostic only, zero weight. Dividends grow with AFFO' : 'No weight: no dividend' },
    ];
    const used = res.methods.filter((m) => m.weight > 0 && Number.isFinite(m.value));
    const w = used.reduce((a, m) => a + m.weight, 0);
    res.base = w > 0 ? used.reduce((a, m) => a + m.value * m.weight, 0) / w : Number.NaN;
    res.low = Math.min(run(g0 - 0.02, k + 0.0075).value, res.base);
    res.high = Math.max(run(g0 + 0.02, Math.max(gg + 0.01, k - 0.0075)).value, res.base);
    res.terminalShare = base.terminalShare;
    const impliedG = c.price > 0 ? bisect((gs) => run(gs, k).value, -0.15, 0.3, c.price) : Number.NaN;
    if (Number.isFinite(impliedG)) res.implied = { label: 'Price-implied starting growth per share', value: impliedG * 100, unit: '%', compare: `model ${fmt(g0 * 100)}%, fading to ${fmt(gg * 100)}%` };
    res.rows = [
      { label: 'Price ÷ AFFO', value: `${fmt(c.price / affo, 1)}×` },
      { label: 'AFFO yield', value: `${fmt((affo / c.price) * 100)}%` },
      { label: 'Dividend ÷ AFFO', value: dps > 0 ? `${fmt((dps / affo) * 100, 0)}%` : '—' },
    ];
    res.notes.push('Growth is assumed to be funded the way it has been; buying property with new shares or debt at fair prices adds income but little value per share.');
    res.ok = Number.isFinite(res.base);
    return res;
  }

  if (kind === 'resource') {
    const r = form.resource;
    const annualCashFlowB = n(r.annualCashFlowB);
    const lifeYears = n(r.reserveLifeYears);
    const annualDecline = n(r.annualDeclinePct) / 100;
    const standardizedMeasureB = n(r.standardizedMeasureB);
    const k = n(r.costEquityPct) / 100;
    const hasCompleteOperatingForecast = Number.isFinite(annualCashFlowB)
      && lifeYears >= 1 && lifeYears <= 100
      && Number.isFinite(annualDecline) && annualDecline >= 0 && annualDecline < 1
      && k > 0;
    // A filed standardized measure already discounts the proved-reserve production schedule, including its
    // decline, using the SEC-prescribed 10% rate. It is a disclosed benchmark—not current fair value—so use it
    // only as a clearly labeled fallback when the operating forecast is incomplete.
    if (standardizedMeasureB > 0 && c.sharesB > 0 && !hasCompleteOperatingForecast) {
      const netCashB = c.cashB - c.debtB;
      const equityValueB = standardizedMeasureB + netCashB;
      const lowEquityB = standardizedMeasureB * 0.75 + netCashB;
      const highEquityB = standardizedMeasureB * 1.25 + netCashB;
      res.base = Math.max(0, equityValueB / c.sharesB);
      res.low = Math.max(0, Math.min(res.base, lowEquityB / c.sharesB));
      res.high = Math.max(res.base, highEquityB / c.sharesB);
      res.methods = [{
        label: 'SEC standardized reserve measure',
        value: res.base,
        weight: 1,
        note: 'Filed PV-10 benchmark plus net cash/(debt); not a current fair-value estimate',
      }];
      res.rows = [
        { label: 'SEC standardized measure (proved reserves)', value: `$${fmt(standardizedMeasureB, 3)}bn` },
        { label: 'Net cash / (debt)', value: `$${fmt(netCashB, 2)}bn` },
        { label: 'Reserve-value sensitivity', value: '−25% / +25% around the filed measure' },
      ];
      res.notes.push('Fallback valuation uses the company’s filed proved-reserve production schedule, so a separate decline input is not required for this benchmark. It is not a substitute for a commodity-normalized operating forecast.');
      res.notes.push('The SEC standardized measure uses a prescribed 10% discount rate and historical 12-month average prices. EOG cautions it is not representative of current value; the range is an illustrative ±25% sensitivity, not a statistical confidence interval.');
      res.ok = Number.isFinite(res.base);
      return res;
    }
    if (!Number.isFinite(annualCashFlowB)) res.missing.push('normalized annual distributable cash flow');
    if (!(lifeYears >= 1 && lifeYears <= 100)) res.missing.push('proved reserve life (1–100 years)');
    if (!Number.isFinite(annualDecline) || annualDecline < 0 || annualDecline >= 1) res.missing.push('annual production / cash-flow decline (0% to <100%)');
    if (!(k > 0)) res.missing.push('discount rate (cost of capital)');
    res.rows = [
      { label: 'Normalized annual cash flow', value: Number.isFinite(annualCashFlowB) ? `$${fmt(annualCashFlowB, 2)}bn` : '—' },
      { label: 'Proved reserve life', value: Number.isFinite(lifeYears) ? `${fmt(lifeYears, 0)} years` : '—' },
      { label: 'Annual decline assumption', value: Number.isFinite(annualDecline) ? `${fmt(annualDecline * 100)}%` : '—' },
      { label: 'Net cash / (debt)', value: `$${fmt(c.cashB - c.debtB, 2)}bn` },
    ];
    res.notes.push('No perpetual-growth terminal value is used. Enter through-cycle cash flow after operating costs, corporate costs, sustaining capital, reclamation and taxes; use proved-reserve life and a documented commodity-price deck.');
    res.notes.push('SEC standardized-measure and PV-10 disclosures are reference points, not fair value. They use prescribed pricing and discount assumptions and may omit corporate costs, financing and other claims.');
    if (res.missing.length || !(c.sharesB > 0)) return res;
    const netCashB = c.cashB - c.debtB;
    const baseOperating = finiteReserveValue({ annualCashFlowB, lifeYears, annualDecline, costEquity: k });
    const lowOperating = finiteReserveValue({ annualCashFlowB: annualCashFlowB * 0.75, lifeYears: Math.max(1, lifeYears - 2), annualDecline: Math.min(0.95, annualDecline + 0.02), costEquity: k + 0.0075 });
    const highOperating = finiteReserveValue({ annualCashFlowB: annualCashFlowB * 1.25, lifeYears: Math.min(100, lifeYears + 2), annualDecline: Math.max(0, annualDecline - 0.02), costEquity: Math.max(0.02, k - 0.0075) });
    const equityValueB = baseOperating + netCashB;
    const lowValue = Math.max(0, lowOperating + netCashB) / c.sharesB;
    const highValue = Math.max(0, highOperating + netCashB) / c.sharesB;
    res.base = Math.max(0, equityValueB / c.sharesB);
    res.low = Math.min(res.base, lowValue);
    res.high = Math.max(res.base, highValue);
    res.terminalShare = 0;
    res.methods = [{ label: 'Finite-life reserve cash flow', value: res.base, weight: 1, note: `Present value of ${fmt(lifeYears, 0)} years of declining through-cycle cash flow, plus net cash; no terminal value.` }];
    const factor = finiteReserveValue({ annualCashFlowB: 1, lifeYears, annualDecline, costEquity: k });
    const requiredOperatingB = c.price * c.sharesB - netCashB;
    if (factor > 0 && requiredOperatingB >= 0) res.implied = { label: 'Price-implied normalized annual cash flow', value: requiredOperatingB / factor, unit: '$bn', compare: `model input $${fmt(annualCashFlowB, 2)}bn` };
    res.rows.push({ label: 'Present value of finite reserve cash flows', value: `$${fmt(baseOperating, 2)}bn` });
    if (equityValueB < 0) res.notes.push('Net debt exceeds the modeled value of proved reserve cash flows; common-equity value is floored at $0 per share.');
    res.ok = Number.isFinite(res.base);
    return res;
  }

  // pipeline
  const p = form.pipeline;
  const netCashB = c.cashB - c.debtB;
  const netCashPs = c.sharesB > 0 ? netCashB / c.sharesB : Number.NaN;
  const burn = fin?.burnB ?? null;
  const runway = burn && burn > 0 ? c.cashB / burn : null;
  const pipelineB = c.sharesB > 0 && c.price > 0 ? (c.price - netCashPs) * c.sharesB : Number.NaN;
  res.rows = [
    { label: 'Net cash per share', value: Number.isFinite(netCashPs) ? `$${fmt(netCashPs, 2)}` : '—' },
    { label: 'Cash burn, a year', value: burn == null ? '—' : burn > 0 ? `$${fmt(burn, 2)}bn` : 'Not burning cash' },
    { label: 'Cash runway', value: runway == null ? '—' : `${fmt(runway, 1)} years` },
    { label: 'Market value of the products', value: Number.isFinite(pipelineB) ? `$${fmt(pipelineB, 2)}bn` : '—' },
  ];
  const peak = n(p.peakSalesB), prob = n(p.probabilityPct) / 100, launch = n(p.yearsToLaunch), margin = n(p.marginPct) / 100, atPeak = n(p.yearsAtPeak), k = n(p.costEquityPct) / 100, tax = n(p.taxPct) / 100;
  if (!(peak > 0)) res.missing.push('peak sales');
  if (!(prob > 0 && prob <= 1)) res.missing.push('probability of success');
  if (!(Number.isInteger(launch) && launch >= 0 && launch <= 100)) res.missing.push('years to launch (integer 0–100)');
  if (!(margin > 0 && margin <= 1)) res.missing.push('operating margin at peak (0% to 100%)');
  if (!(Number.isFinite(tax) && tax >= 0 && tax <= 1)) res.missing.push('explicit tax rate between 0% and 100%');
  if (!(Number.isInteger(atPeak) && atPeak >= 0 && atPeak <= 100)) res.missing.push('years at peak sales (integer 0–100)');
  if (!(k > 0)) res.missing.push('cost of equity');
  if (Number.isFinite(pipelineB)) res.implied = { label: 'The price pays for products worth', value: pipelineB, unit: '$bn', compare: 'today, risk-weighted, beyond net cash' };
  if (res.missing.length || !(c.sharesB > 0)) return res;
  // Cash spent before launch comes out of today's cash; the shortfall would be raised from shareholders.
  const preLaunchCost = burn && burn > 0 ? Array.from({ length: Math.ceil(launch) }, (_, i) => burn / Math.pow(1 + k, i + 1)).reduce((a, b) => a + b, 0) : 0;
  const prodB = productValue({ peakB: peak, prob, launch, margin, atPeak, k, tax });
  const valueB = netCashB - preLaunchCost + prodB;
  const lowValue = (netCashB - preLaunchCost + productValue({ peakB: peak * 0.6, prob: prob * 0.6, launch: launch + 1, margin, atPeak, k: k + 0.01, tax })) / c.sharesB;
  const highValue = (netCashB - preLaunchCost + productValue({ peakB: peak * 1.4, prob: Math.min(1, prob * 1.3), launch: Math.max(0, launch - 1), margin, atPeak, k: Math.max(0.02, k - 0.01), tax })) / c.sharesB;
  res.base = Math.max(0, valueB / c.sharesB);
  res.low = Math.min(res.base, Math.max(0, lowValue));
  res.high = Math.max(res.base, 0, highValue);
  res.methods = [{ label: 'Net cash + risk-weighted products', value: res.base, weight: 1, note: `Net cash $${fmt(netCashB, 2)}bn − pre-launch spending $${fmt(preLaunchCost, 2)}bn + products $${fmt(prodB, 2)}bn (risk-weighted)` }];
  res.terminalShare = Number.NaN;
  res.notes.push('The product value is only as good as your peak-sales, timing and success-odds inputs; the filings do not contain them.');
  if (valueB < 0) res.notes.push('At these inputs, net cash after launch spending and risk-weighted products is below zero. Common-equity value is floored at $0 per share; a funding gap may require new capital and dilute shareholders.');
  const impliedPeak = c.price > 0 ? bisect((pk) => (netCashB - preLaunchCost + productValue({ peakB: pk, prob, launch, margin, atPeak, k, tax })) / c.sharesB, 0, 1000, c.price) : Number.NaN;
  if (Number.isFinite(impliedPeak)) res.implied = { label: 'Price-implied peak sales', value: impliedPeak, unit: '$bn', compare: `at your ${fmt(prob * 100, 0)}% odds and timing; you assume $${fmt(peak, 2)}bn` };
  res.ok = Number.isFinite(res.base);
  return res;
}
