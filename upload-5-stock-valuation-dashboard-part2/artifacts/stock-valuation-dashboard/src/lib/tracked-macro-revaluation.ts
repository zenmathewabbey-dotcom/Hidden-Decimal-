import type { MarketContext } from '@/lib/assumptions';
import type { CompanyProfile } from '@workspace/api-client-react';
import { claimsOf } from '@/lib/claims';
import { simpleCall } from '@/lib/industry-formula';
import { runSpecial, type SpecialForm } from '@/lib/special-models';
import type { TrackedStock } from '@/lib/tracked-stocks-storage';
import { runDcf } from '@/lib/valuation-engine';

export type FreshCompanyQuote = {
  symbol: string;
  price: number | null;
  priceSource?: { asOf: string | null } | null;
  revenueB: number | null;
  sharesB: number | null;
  cashB: number | null;
  debtB: number | null;
  sources: { form: string; periodEnd: string }[];
  profile?: CompanyProfile | null;
  warnings?: string[];
};

export type MacroRevaluation = {
  stock: TrackedStock;
  beforeValue: number | null;
  afterValue: number | null;
  changePct: number | null;
  beforeSignal: string | null;
  afterSignal: string | null;
  savedSignal: string | null;
  macroDrivers: string[];
  companyDrivers: string[];
  companyIssues: string[];
  companyDataAsOf: string | null;
  macroChanged: boolean;
  companyChanged: boolean;
  status: 'waiting' | 'inputs-missing' | 'unavailable' | 'macro-missing' | 'company-data-missing' | 'calculation-failed' | 'ready';
};

export type MacroValuationInputs = Pick<MarketContext, 'riskFree' | 'erp'>;

const moneyB = (value: number) => `$${value.toFixed(2)}bn`;
const changed = (before: number, after: number) => Math.abs(after - before) >= Math.max(0.005, Math.abs(before) * 0.005);

export function revalueTrackedStock(
  stock: TrackedStock,
  current: MacroValuationInputs | null | undefined,
  currentPrice: number | null | undefined,
  freshQuote?: FreshCompanyQuote | null,
  freshQuoteError?: string | null,
): MacroRevaluation {
  const baseline = stock.valuationSnapshot;
  const inputs = baseline?.dcfInputs;
  const hasSpecialInputs = baseline?.modelKind === 'special' && baseline.specialInputs != null;
  if (!baseline || (!inputs && !hasSpecialInputs) || !current) {
    return {
      stock, beforeValue: baseline?.valuePerShare ?? null, afterValue: null, changePct: null,
      beforeSignal: baseline?.valueSignal ?? null, afterSignal: null, macroDrivers: [], companyDrivers: [],
      companyIssues: baseline?.modelKind === 'special' && !baseline.specialInputs
        ? ['Open full research once to save this specialist model’s assumptions.'] : [],
      savedSignal: baseline?.valueSignal ?? null, companyDataAsOf: null, macroChanged: false, companyChanged: false,
      status: !current ? 'waiting' : !inputs && baseline?.modelKind === 'special' ? 'inputs-missing' : !inputs ? 'inputs-missing' : 'unavailable',
    };
  }
  const oldRf = baseline.riskFreePct ?? Number(inputs?.form.riskFreePct);
  const oldErp = baseline.erpPct ?? Number(inputs?.form.erpPct);
  if (!current.riskFree || !current.erp) {
    return {
      stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
      beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers: [], companyDrivers: [],
      companyIssues: [], savedSignal: baseline.valueSignal ?? null, companyDataAsOf: null, macroChanged: false, companyChanged: false, status: 'macro-missing',
    };
  }
  const valid = (value: number | null | undefined, allowZero = true) =>
    value != null && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0);
  const companyDataMissing = !freshQuote || !valid(freshQuote.price, false)
    || !valid(freshQuote.revenueB, false) || !valid(freshQuote.sharesB, false)
    || !valid(freshQuote.cashB) || !valid(freshQuote.debtB) || freshQuote.symbol !== stock.ticker;
  const companyIssues = freshQuote ? [
    ...(!valid(freshQuote.price, false) ? ['Current price is missing'] : []),
    ...(!valid(freshQuote.revenueB, false) ? ['Revenue is missing'] : []),
    ...(!valid(freshQuote.sharesB, false) ? ['Share count is missing'] : []),
    ...(!valid(freshQuote.cashB) ? ['Cash is missing or unverified'] : []),
    ...(!valid(freshQuote.debtB) ? ['Debt is missing or unverified'] : []),
    ...(freshQuote.symbol !== stock.ticker ? [`Quote returned for ${freshQuote.symbol}, not ${stock.ticker}`] : []),
    ...(freshQuote.warnings ?? []).slice(0, 2),
  ] : [freshQuoteError ?? 'Waiting for a current company-data refresh'];
  if (companyDataMissing || !freshQuote) {
    return {
      stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
      beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers: [], companyDrivers: [],
      companyIssues, savedSignal: baseline.valueSignal ?? null, companyDataAsOf: null, macroChanged: false, companyChanged: false, status: 'company-data-missing',
    };
  }
  const livePrice = currentPrice ?? freshQuote.price!;
  const rf = current.riskFree.pct;
  const erp = current.erp.pct;
  const macroDrivers: string[] = [];
  if (Number.isFinite(oldRf) && Math.round((rf - oldRf) * 100) !== 0) {
    macroDrivers.push(`Treasury ${oldRf.toFixed(2)}% → ${rf.toFixed(2)}% (${current.riskFree.source ?? 'source unavailable'}, ${current.riskFree.asOf})`);
  }
  if (Number.isFinite(oldErp) && Math.round((erp - oldErp) * 100) !== 0) {
    macroDrivers.push(`equity risk premium ${oldErp.toFixed(2)}% → ${erp.toFixed(2)}% (${current.erp.source}, ${current.erp.asOf})`);
  }
  if (baseline.modelKind === 'special') {
    const saved = baseline.specialInputs;
    if (!saved) {
      return {
        stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
        beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers, companyDrivers: [],
        companyIssues: ['Open full research once to save this specialist model’s assumptions.'],
        savedSignal: baseline.valueSignal ?? null, companyDataAsOf: null, macroChanged: macroDrivers.length > 0,
        companyChanged: false, status: 'inputs-missing',
      };
    }
    const companyIssues = [
      ...(!freshQuote ? [freshQuoteError ?? 'Waiting for current company data'] : []),
      ...(freshQuote && freshQuote.symbol !== stock.ticker ? [`Quote returned for ${freshQuote.symbol}, not ${stock.ticker}`] : []),
      ...(freshQuote && (!Number.isFinite(freshQuote.price) || freshQuote.price == null || freshQuote.price <= 0) ? ['Current price is missing'] : []),
      ...(freshQuote && (!Number.isFinite(freshQuote.sharesB) || freshQuote.sharesB == null || freshQuote.sharesB <= 0) ? ['Share count is missing'] : []),
      ...(freshQuote && (!Number.isFinite(freshQuote.cashB) || freshQuote.cashB == null) ? ['Cash is missing or unverified'] : []),
      ...(freshQuote && (!Number.isFinite(freshQuote.debtB) || freshQuote.debtB == null) ? ['Debt is missing or unverified'] : []),
      ...(['equity', 'reit'].includes(saved.kind) && !freshQuote?.profile?.financials ? ['Current filed financial history is unavailable'] : []),
    ];
    if (!freshQuote || companyIssues.length) {
      return {
        stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
        beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers, companyDrivers: [],
        companyIssues, savedSignal: baseline.valueSignal ?? null, companyDataAsOf: null,
        macroChanged: macroDrivers.length > 0, companyChanged: false, status: 'company-data-missing',
      };
    }
    const livePrice = currentPrice ?? freshQuote.price!;
    const claims = freshQuote.profile ? claimsOf(freshQuote.profile).net : 0;
    const beta = baseline.beta ?? (
      baseline.costEquityPct != null && oldRf != null && oldErp != null && oldErp !== 0
        ? (baseline.costEquityPct - oldRf) / oldErp
        : 1
    );
    const costEquityPct = rf + beta * erp;
    const kindForm: Record<string, string> = { ...saved.form[saved.kind], costEquityPct: String(costEquityPct) };
    if (saved.kind === 'equity' && freshQuote.profile?.financials) {
      const fin = freshQuote.profile.financials;
      const equity = { ...saved.form.equity };
      const latestBook = fin.commonEquityB.at(-1)?.value;
      const recentRoes = fin.roePct.slice(-3).map((row) => row.value);
      if (latestBook != null && Number.isFinite(latestBook) && freshQuote.sharesB! > 0) {
        equity.bookPerShare = String(latestBook / freshQuote.sharesB!);
      }
      if (recentRoes.length) equity.roeNowPct = String(recentRoes.reduce((sum, value) => sum + value, 0) / recentRoes.length);
      if (fin.payoutPct3y != null) equity.payoutPct = String(Math.min(100, Math.max(0, fin.payoutPct3y)));
      const latestDps = fin.dpsHistory.at(-1)?.value;
      if (latestDps != null) equity.dpsNow = String(latestDps);
      Object.assign(kindForm, equity);
    }
    if (saved.kind === 'reit' && freshQuote.profile?.financials) {
      const fin = freshQuote.profile.financials;
      const currentAffo = fin.affoPerShare.at(-1)?.value ?? fin.ffoPerShare.at(-1)?.value;
      if (currentAffo != null && Number.isFinite(currentAffo)) kindForm.affoPerShare = String(currentAffo);
    }
    kindForm.costEquityPct = String(costEquityPct);
    const form = { ...saved.form, [saved.kind]: kindForm } as SpecialForm;
    const companyDataAsOf = freshQuote.sources
      .filter((source) => source.form === '10-Q' || source.form === '10-K')
      .map((source) => source.periodEnd)
      .sort()
      .at(-1) ?? null;
    const companyDrivers = [
      ['Price', saved.base.price, livePrice],
      ['Shares', saved.base.sharesB, freshQuote.sharesB],
      ['Cash', saved.base.cashB, freshQuote.cashB],
      ['Debt', saved.base.debtB, freshQuote.debtB],
    ].flatMap(([name, before, after]) =>
      typeof before === 'number' && typeof after === 'number' && changed(before, after)
        ? [`${name}: ${moneyB(before)} → ${moneyB(after)}`] : []);
    if (saved.kind === 'equity' && Number.isFinite(Number(saved.form.equity.bookPerShare)) && Number.isFinite(Number(kindForm.bookPerShare))
      && changed(Number(saved.form.equity.bookPerShare), Number(kindForm.bookPerShare))) {
      companyDrivers.push(`Book value per share: $${Number(saved.form.equity.bookPerShare).toFixed(2)} → $${Number(kindForm.bookPerShare).toFixed(2)}`);
    }
    if (saved.kind === 'reit' && Number.isFinite(Number(saved.form.reit.affoPerShare)) && Number.isFinite(Number(kindForm.affoPerShare))
      && changed(Number(saved.form.reit.affoPerShare), Number(kindForm.affoPerShare))) {
      companyDrivers.push(`AFFO per share: $${Number(saved.form.reit.affoPerShare).toFixed(2)} → $${Number(kindForm.affoPerShare).toFixed(2)}`);
    }
    try {
      const result = runSpecial(saved.kind, form, {
        fin: freshQuote.profile?.financials,
        sharesB: freshQuote.sharesB!,
        cashB: freshQuote.cashB ?? 0,
        debtB: (freshQuote.debtB ?? 0) + claims,
        price: livePrice,
        costEquityPct,
        stableGrowthPct: Number(kindForm.stableGrowthPct || 2.5),
        taxPct: Number(kindForm.taxPct || 21),
      });
      const afterValue = result.ok && Number.isFinite(result.base) ? result.base : null;
      return {
        stock, beforeValue: baseline.valuePerShare, afterValue,
        changePct: baseline.valuePerShare != null && baseline.valuePerShare > 0 && afterValue != null
          ? (afterValue / baseline.valuePerShare - 1) * 100 : null,
        beforeSignal: baseline.valueSignal ?? null,
        afterSignal: afterValue == null ? null : simpleCall(afterValue, livePrice),
        savedSignal: baseline.valueSignal ?? null,
        macroDrivers, companyDrivers, companyIssues: result.blocker ? [result.blocker] : result.missing,
        companyDataAsOf, macroChanged: macroDrivers.length > 0,
        companyChanged: companyDrivers.length > 0, status: afterValue == null ? 'calculation-failed' : 'ready',
      };
    } catch {
      return {
        stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
        beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers, companyDrivers,
        savedSignal: baseline.valueSignal ?? null, companyIssues: ['The saved specialist model could not be recalculated.'], companyDataAsOf,
        macroChanged: macroDrivers.length > 0, companyChanged: companyDrivers.length > 0, status: 'calculation-failed',
      };
    }
  }
  if (!inputs) {
    return {
      stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
      beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers: [], companyDrivers: [],
      companyIssues: [], savedSignal: baseline.valueSignal ?? null, companyDataAsOf: null,
      macroChanged: false, companyChanged: false, status: 'inputs-missing',
    };
  }
  const freshOtherClaims = freshQuote.profile ? claimsOf(freshQuote.profile).net : inputs.base.otherClaimsB;
  const afterBase = {
    ...inputs.base,
    price: livePrice,
    revenueB: freshQuote.revenueB!,
    sharesB: freshQuote.sharesB!,
    cashB: freshQuote.cashB!,
    debtB: freshQuote.debtB!,
    otherClaimsB: freshOtherClaims,
    rfCurve: current.riskFree.curve ?? inputs.base.rfCurve,
    rfCurveKind: current.riskFree.curveKind ?? inputs.base.rfCurveKind,
  };
  const fields: [string, number, number][] = [
    ['Price', inputs.base.price, livePrice],
    ['Revenue', inputs.base.revenueB, afterBase.revenueB],
    ['Shares', inputs.base.sharesB, afterBase.sharesB],
    ['Cash', inputs.base.cashB, afterBase.cashB],
    ['Debt', inputs.base.debtB, afterBase.debtB],
  ];
  const companyDrivers = fields
    .filter(([, before, after]) => changed(before, after))
    .map(([name, before, after]) => `${name}: ${moneyB(before)} → ${moneyB(after)}`);
  if (inputs.base.otherClaimsB != null && afterBase.otherClaimsB != null
    && changed(inputs.base.otherClaimsB, afterBase.otherClaimsB)) {
    companyDrivers.push(`Other claims: ${moneyB(inputs.base.otherClaimsB)} → ${moneyB(afterBase.otherClaimsB)}`);
  }
  const companyDataAsOf = freshQuote.sources
    .filter((source) => source.form === '10-Q' || source.form === '10-K')
    .map((source) => source.periodEnd)
    .sort()
    .at(-1) ?? null;
  try {
    // Keep the user's saved forecast assumptions, but refresh reported financials,
    // today's price, and valuation-relevant macro rates from current sources.
    const comparisonBase = {
      ...inputs.base,
      price: livePrice,
    };
    const beforeResult = runDcf(comparisonBase, { ...inputs.form, riskFreePct: String(oldRf), erpPct: String(oldErp) }, inputs.overrides);
    const afterResult = runDcf(afterBase, { ...inputs.form, riskFreePct: String(rf), erpPct: String(erp) }, inputs.overrides);
    const beforeValue = Number.isFinite(beforeResult.perShare) ? beforeResult.perShare : null;
    const afterValue = Number.isFinite(afterResult.perShare) ? afterResult.perShare : null;
    return {
      stock, beforeValue, afterValue,
      changePct: beforeValue != null && beforeValue > 0 && afterValue != null ? (afterValue / beforeValue - 1) * 100 : null,
      beforeSignal: beforeValue == null ? null : simpleCall(beforeValue, livePrice),
      afterSignal: afterValue == null ? null : simpleCall(afterValue, livePrice),
      savedSignal: baseline.valueSignal ?? null,
      macroDrivers, companyDrivers, companyIssues, companyDataAsOf,
      macroChanged: macroDrivers.length > 0, companyChanged: companyDrivers.length > 0,
      status: afterValue == null ? 'calculation-failed' : 'ready',
    };
  } catch {
    return {
      stock, beforeValue: baseline.valuePerShare, afterValue: null, changePct: null,
      beforeSignal: baseline.valueSignal ?? null, afterSignal: null, macroDrivers: [], companyDrivers: [],
      companyIssues: [], savedSignal: baseline.valueSignal ?? null, companyDataAsOf, macroChanged: false, companyChanged: false, status: 'calculation-failed',
    };
  }
}

export function requiresInvestmentReview(result: MacroRevaluation): boolean {
  return result.status === 'ready' && result.savedSignal != null && result.afterSignal !== result.savedSignal;
}
