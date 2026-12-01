// Version 2 decision layer. The valuation engine estimates what a business is worth; this layer decides whether
// buying at today's price is likely to work, by adding financial-quality and deterioration checks on top of the
// valuation call. The original valuation-only call is kept unchanged as the control.
//
// Thresholds were fixed before any backtest results were examined against them and must not be tuned on the same
// backtest sample (see the backtest panel's development / validation split).

import type { CompanyProfile } from '@workspace/api-client-react';
import type { Call } from '@/components/at-a-glance';
import type { SpecialKind } from '@/lib/special-models';
import { crashAdjustedRevenueGrowth } from '@/lib/assumptions';

export type CheckStatus = 'pass' | 'fail' | 'na';
export type QualityCheck = { key: string; label: string; status: CheckStatus; detail: string };
export type Quality = { checks: QualityCheck[]; passed: number; applicable: number; pass: boolean; deteriorating: boolean; summary: string; notes: string[] };

export const THRESHOLDS = {
  fcfPositiveYears: 4, // of the last 5
  interestCoverage: 4, // operating income ÷ interest expense
  netDebtToEbit: 3,
  marginDropPts: 3, // latest margin below the 5-year median by more than this = deteriorating
  revenueDrop1yPct: -5,
  revenueCagr5yPct: -3,
  dilution3yPct: 3, // a year
  maxFails: 1,
};

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const median = (xs: number[]) => { if (!xs.length) return Number.NaN; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export type QualityInput = {
  profile: CompanyProfile | null | undefined;
  kind: SpecialKind | null;
  waccPct: number;
  costEquityPct: number;
  netDebtB: number;
  revenueB: number;
  oneOffYear: boolean;
  cashB?: number;
  marketCapB?: number;
};

/** Financial-quality and deterioration checks from the filings. Pure. */
export function assessQuality(x: QualityInput): Quality | null {
  const p = x.profile;
  if (!p) return null;
  const T = THRESHOLDS;
  const checks: QualityCheck[] = [];
  const add = (key: string, label: string, status: CheckStatus, detail: string) => checks.push({ key, label, status, detail });
  const fin = p.financials ?? null;

  // 1. Returns above the cost of capital.
  if (x.kind === 'equity') {
    const roes = (fin?.roePct ?? []).map((r) => r.value);
    const m = median(roes);
    add('returns', 'Returns above the cost of capital', !roes.length || !Number.isFinite(x.costEquityPct) ? 'na' : m >= x.costEquityPct ? 'pass' : 'fail', roes.length ? `Median return on equity ${fmt(m)}% vs cost of equity ${fmt(x.costEquityPct)}%.` : 'No return-on-equity record.');
  } else if (x.kind === 'reit') {
    const s = fin?.affoPerShare.length ? fin.affoPerShare : fin?.ffoPerShare ?? [];
    const g = s.length >= 3 && s[0].value > 0 && s.at(-1)!.value > 0 ? (Math.pow(s.at(-1)!.value / s[0].value, 1 / (s.at(-1)!.fy - s[0].fy)) - 1) * 100 : Number.NaN;
    add('returns', 'Income per share growing', !Number.isFinite(g) ? 'na' : g >= 0 ? 'pass' : 'fail', Number.isFinite(g) ? `Cash flow per share changed ${fmt(g)}% a year.` : 'Not enough per-share history.');
  } else if (x.kind === 'pipeline') {
    add('returns', 'Returns above the cost of capital', 'na', 'No profits yet.');
  } else {
    const r = p.roicAvgPct;
    add('returns', 'Returns above the cost of capital', r == null || !Number.isFinite(x.waccPct) ? 'na' : r >= x.waccPct ? 'pass' : 'fail', r != null ? `Average return on capital ${fmt(r)}% vs cost of capital ${fmt(x.waccPct)}%.` : 'No return-on-capital record.');
  }

  // 2. Cash generation (operating companies).
  if (!x.kind || x.kind === 'resource') {
    const y = p.fcfPositiveYearsOf5;
    add('cash', 'Generates free cash flow', y == null ? 'na' : y >= T.fcfPositiveYears ? 'pass' : 'fail', y != null ? `Free cash flow positive in ${y} of the last 5 years (needs ${T.fcfPositiveYears}).` : 'No cash-flow record.');
  }

  // 3. Sustainable debt (operating companies; lenders and REITs carry debt by design).
  if (!x.kind || x.kind === 'resource') {
    const ebit = x.revenueB * ((p.operatingMarginPct ?? Number.NaN) / 100);
    const nd = x.netDebtB;
    const lev = ebit > 0 ? nd / ebit : Number.NaN;
    const cov = p.interestCoverage;
    if (nd <= 0) add('debt', 'Sustainable debt', 'pass', 'Net cash: more cash than debt.');
    else if (Number.isFinite(lev) || cov != null) {
      const ok = (Number.isFinite(lev) ? lev <= T.netDebtToEbit : true) && (cov != null ? cov >= T.interestCoverage : true);
      add('debt', 'Sustainable debt', ok ? 'pass' : 'fail', `${Number.isFinite(lev) ? `Net debt ${fmt(lev)}× operating income (limit ${T.netDebtToEbit}×)` : 'Operating income negative'}${cov != null ? `; interest covered ${fmt(cov)}× (needs ${T.interestCoverage}×)` : ''}.`);
    } else add('debt', 'Sustainable debt', 'fail', 'Debt with no operating income to service it.');
  }

  // 4. Margin deterioration.
  const mh = p.operatingMarginHistory.slice(-5).map((m) => m.value);
  if (x.kind === 'equity') {
    const roes = (fin?.roePct ?? []).map((r) => r.value);
    const last = roes.at(-1), med = median(roes.slice(-5));
    add('margin', 'Profitability holding up', last == null ? 'na' : last >= med - T.marginDropPts ? 'pass' : 'fail', last != null ? `Latest return on equity ${fmt(last)}% vs 5-year median ${fmt(med)}%.` : 'No record.');
  } else if (x.kind !== 'pipeline' && mh.length >= 3) {
    const last = mh.at(-1)!, med = median(mh);
    const status: CheckStatus = x.oneOffYear ? 'pass' : last >= med - T.marginDropPts ? 'pass' : 'fail';
    add('margin', 'Profitability holding up', status, x.oneOffYear ? `Latest year is a one-off drop against a steady record (${fmt(last)}% vs ${fmt(med)}%), treated as non-recurring.` : `Latest operating margin ${fmt(last)}% vs 5-year median ${fmt(med)}% (fails if more than ${T.marginDropPts} pts below).`);
  }
  const quarters = p.quarterlyOperatingMarginHistory ?? [];
  if (x.kind !== 'pipeline' && quarters.length >= 5) {
    const latest = quarters.at(-1)!;
    const latestEnd = Date.parse(latest.end);
    const priorYear = quarters.filter((q) => {
      const daysApart = Math.abs((latestEnd - Date.parse(q.end)) / 86_400_000);
      return daysApart >= 330 && daysApart <= 400;
    }).sort((a, b) => Math.abs((latestEnd - Date.parse(a.end)) / 86_400_000 - 365) - Math.abs((latestEnd - Date.parse(b.end)) / 86_400_000 - 365))[0];
    if (priorYear) {
      const drop = priorYear.value - latest.value;
      add('quarterlyMargin', 'Latest quarterly margin vs year ago', drop <= T.marginDropPts ? 'pass' : 'fail',
        `Latest reported quarter margin ${fmt(latest.value)}% vs ${fmt(priorYear.value)}% in the same period a year earlier${drop > T.marginDropPts ? ` (down ${fmt(drop)} pts)` : ''}.`);
    }
  }

  // 5. Revenue deterioration.
  if (x.kind !== 'pipeline' && x.kind !== 'equity') {
    const g1 = p.revenueGrowth1yPct, g5 = crashAdjustedRevenueGrowth(p.revenueHistory)?.growthPct ?? p.revenueCagr5yPct;
    if (g1 == null && g5 == null) add('revenue', 'Revenue holding up', 'na', 'No revenue record.');
    else {
      const ok = (g1 == null || g1 >= T.revenueDrop1yPct || x.oneOffYear) && (g5 == null || g5 >= T.revenueCagr5yPct);
      add('revenue', 'Revenue holding up', ok ? 'pass' : 'fail', `Last year ${g1 == null ? '—' : `${fmt(g1)}%`}, 5-year trend ${g5 == null ? '—' : `${fmt(g5)}% a year`} (fails below ${T.revenueDrop1yPct}% or ${T.revenueCagr5yPct}% a year).`);
    }
  }

  // 6. Dilution.
  const d = p.dilutedSharesCagr3yPct;
  add('dilution', 'Not diluting shareholders', d == null ? 'na' : d <= T.dilution3yPct ? 'pass' : 'fail', d != null ? `Share count changed ${fmt(d)}% a year over 3 years (limit ${T.dilution3yPct}%).` : 'No share-count record.');

  const applicable = checks.filter((c) => c.status !== 'na');
  const passed = applicable.filter((c) => c.status === 'pass').length;
  const fails = applicable.length - passed;
  const returnsFail = checks.find((c) => c.key === 'returns')?.status === 'fail';
  const deteriorating = checks.some((c) => (c.key === 'margin' || c.key === 'quarterlyMargin' || c.key === 'revenue') && c.status === 'fail');
  const pass = applicable.length >= 3 && fails <= T.maxFails && !returnsFail;
  const summary = applicable.length < 3 ? 'Not enough history to judge quality' : `${passed} of ${applicable.length} quality checks pass${deteriorating ? ' · deteriorating' : ''}`;
  // Cash is worth its face value only if the company can be expected to invest it at least at its cost of capital.
  // A large cash pile in a business earning less than that may be trapped or wasted: a warning, not a check.
  const notes: string[] = [];
  const r = p.roicAvgPct;
  if (!x.kind && x.cashB && x.marketCapB && x.cashB > 0.25 * x.marketCapB && r != null && r < x.waccPct) {
    notes.push(`Cash is ${fmt((x.cashB / x.marketCapB) * 100, 0)}% of market value while returns on capital (${fmt(r)}%) are below the cost of capital (${fmt(x.waccPct)}%): the cash may be worth less than its face value to shareholders if it stays in the business.`);
  }
  return { checks, passed, applicable: applicable.length, pass, deteriorating, summary, notes };
}

/** Version 2 call: the valuation call, kept only when quality and margin of safety support it. Pure. */
export function decisionCall(v1: Call, q: Quality | null, price: number, activeAcquisitionProposal = false, insufficientMarginHistory = false): Call & { changed: string | null } {
  if (insufficientMarginHistory && (v1.action === 'Buy' || (v1.action === 'Hold' && /^lean buy/i.test(v1.lean ?? '')))) {
    return { ...v1, action: 'Hold', lean: 'margin history incomplete', why: `${v1.why} Fewer than three annual operating-margin observations are available, so a sustainable margin is unverified; the model will not issue a Buy.`, tone: 'mid', changed: 'Margin history incomplete' };
  }
  if (activeAcquisitionProposal && (v1.action === 'Buy' || (v1.action === 'Hold' && /^lean buy/i.test(v1.lean ?? '')))) {
    return { ...v1, action: 'Hold', lean: 'proposal pending', why: `${v1.why} An active acquisition proposal is flagged; standalone value does not establish the deal price or closing certainty.`, tone: 'mid', changed: 'Corporate action pending' };
  }
  const buySide = v1.action === 'Buy' || (v1.action === 'Hold' && /^lean buy/i.test(v1.lean ?? ''));
  // Version 5: a deteriorating business becomes a Sell only when the price is also above the bull-case value and the
  // data is verified. A price merely above the base value ("don't add") stays a Hold.
  const aboveBull = Number.isFinite(v1.sellAbove) && price > v1.sellAbove && v1.dataVerified !== false;
  const deteriorationDetail = q?.checks
    .filter((c) => ['margin', 'quarterlyMargin', 'revenue'].includes(c.key) && c.status === 'fail')
    .map((c) => `${c.label}: ${c.detail}`)
    .join(' ') || 'a margin or revenue deterioration threshold was breached';
  if (buySide) {
    if (!q || q.applicable < 3) return { ...v1, action: 'Hold', lean: 'quality unproven', why: `${v1.why} The quality check needs at least three years of record, so this is not a buy yet.`, tone: 'mid', changed: 'Quality unproven' };
    if (q.deteriorating) return { ...v1, action: 'Hold', lean: 'possible value trap', why: `The price looks cheap, but the business is deteriorating. Failed check: ${deteriorationDetail}. A Buy is blocked until results stabilize.`, tone: 'mid', changed: 'Deteriorating' };
    if (!q.pass) return { ...v1, action: 'Hold', lean: 'cheap, but quality fails', why: `The price looks cheap, but the business fails the quality check (${q.summary}): ${q.checks.filter((c) => c.status === 'fail').map((c) => c.label.toLowerCase()).join(', ')}.`, tone: 'mid', changed: 'Quality fails' };
    if (!(price <= v1.buyBelow)) return { ...v1, action: 'Hold', lean: 'discount too small', why: `Quality is good, but the price is above the buy level of $${fmt(v1.buyBelow, 2)}: the discount does not cover the chance that the estimate is wrong.`, tone: 'mid', changed: 'No margin of safety' };
    return { ...v1, changed: null };
  }
  // Business quality helps reject value traps on the Buy side; it does not cancel an extreme
  // price-to-value gap. Strong companies can still be overvalued. Keep the two judgments separate.
  if (aboveBull && v1.action === 'Hold' && q?.deteriorating) return { ...v1, action: 'Sell', lean: 'priced above the bull case and deteriorating', why: `The price is above the strong-case value of $${fmt(v1.sellAbove, 2)} and a deterioration check failed: ${deteriorationDetail}. The Sell rule requires both conditions: price above the strong-case value and verified deterioration.`, tone: 'bad', changed: 'Deteriorating' };
  return { ...v1, changed: null };
}

/** R18: whether a company may be rated Buy at all: the same gates as the decision rule (verified data, enough margin
 *  history, no pending corporate action, quality proven and passing, not deteriorating), without the price test,
 *  which the coverage ranking replaces. Pure. */
export function buyGate(q: Quality | null, flags: { dataVerified: boolean; insufficientMarginHistory: boolean; proposalPending: boolean; cashFlowSupported?: boolean }): { eligible: boolean; reason: string | null } {
  if (!flags.dataVerified) return { eligible: false, reason: 'data not verified' };
  if (flags.cashFlowSupported === false) return { eligible: false, reason: 'no cash-flow support (the value rests on market multiples)' };
  if (flags.insufficientMarginHistory) return { eligible: false, reason: 'margin history incomplete' };
  if (flags.proposalPending) return { eligible: false, reason: 'corporate action pending' };
  if (!q || q.applicable < 3) return { eligible: false, reason: 'quality unproven' };
  if (q.deteriorating) return { eligible: false, reason: 'deteriorating' };
  if (!q.pass) return { eligible: false, reason: 'quality fails' };
  return { eligible: true, reason: null };
}
