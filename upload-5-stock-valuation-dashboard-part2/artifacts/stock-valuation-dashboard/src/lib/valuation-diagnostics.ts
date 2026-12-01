/** Filing completeness and valuation readiness are different checks. Never fabricate a value. */

/** Version 5.20: what a gap over the data gate most likely means, given the data grade. With verified data (A or B)
 *  the key figures have passed their checks, so the gap more likely comes from the model's assumptions. */
export function extremeGapReason(grade: string | null | undefined): string {
  return grade === 'A' || grade === 'B'
    ? `Revenue, shares, cash and debt are verified (data grade ${grade}), so the gap more likely comes from the model's assumptions (growth, margins, reinvestment, horizon) than from the figures: compare them with what the price implies before relying on any call.`
    : 'Gaps this large are usually a data problem (debt, cash, share count, margins or a finance arm): check them against the filing before relying on any call.';
}

/** Value more than this many times the price, or less than its inverse, blocks the call: gaps this large are far more
 *  often an input or data problem than a real mispricing. Fixed in advance; not fitted to backtest returns. */
export const EXTREME_GAP = 3;
export const isExtremeGap = (value: number, price: number) =>
  Number.isFinite(value) && Number.isFinite(price) && value > 0 && price > 0 && (value / price > EXTREME_GAP || value / price < 1 / EXTREME_GAP);
export type ValuationIssue = { code: string; message: string };
export type ValuationAssumptions = {
  growthPct: number | null;
  marginNowPct: number | null;
  marginTargetPct: number | null;
  salesToCapital: number | null;
  salesToCapitalTarget: number | null;
  forecastYears: number | null;
  waccPct: number | null;
  stableGrowthPct: number | null;
};
const assumptionNumber = (value: number | null): value is number => value != null && Number.isFinite(value);
export function formatValuationAssumptions(x: ValuationAssumptions): string {
  const parts: string[] = [];
  if (assumptionNumber(x.growthPct)) parts.push(`growth ${x.growthPct.toFixed(1)}%`);
  if (assumptionNumber(x.marginNowPct) && assumptionNumber(x.marginTargetPct)) parts.push(`operating margin ${x.marginNowPct.toFixed(1)}% → ${x.marginTargetPct.toFixed(1)}%`);
  if (assumptionNumber(x.salesToCapital) && assumptionNumber(x.salesToCapitalTarget)) parts.push(`sales-to-capital ${x.salesToCapital.toFixed(2)}× → ${x.salesToCapitalTarget.toFixed(2)}×`);
  if (assumptionNumber(x.forecastYears)) parts.push(`${Math.round(x.forecastYears)}-year forecast`);
  if (assumptionNumber(x.waccPct)) parts.push(`required return ${x.waccPct.toFixed(1)}%`);
  if (assumptionNumber(x.stableGrowthPct)) parts.push(`long-run growth ${x.stableGrowthPct.toFixed(1)}%`);
  return parts.join('; ');
}
export type ValuationDiagnosticInput = {
  loaded: boolean;
  grade: string;
  checks: { label: string; status: string; detail: string }[];
  industry: string | null | undefined;
  specialKind: string | null | undefined;
  special: { ok: boolean; missing: string[]; blocker?: string | null } | null | undefined;
  value: number | null | undefined;
  /** Underlying model output, even when the decision layer withholds it as unreliable. */
  modelValue?: number | null;
  price: number | null | undefined;
  /** Required cash-flow inputs that are blank (operating companies only). */
  missingDcfInputs?: string[];
  modelErrors?: string[];
};
export function valuationIssues(x: ValuationDiagnosticInput): ValuationIssue[] {
  const issues: ValuationIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const missingDcfInputs = x.missingDcfInputs ?? [];
  for (const error of x.modelErrors ?? []) {
    // Missing required inputs already explain these derivative DCF validation failures.
    // Keep separate model blockers (such as funding review) visible.
    if (!x.specialKind && missingDcfInputs.length > 0 && error === 'Model did not produce a finite equity value.') continue;
    if (!x.specialKind && missingDcfInputs.includes('sales-to-capital') && error === 'Sales-to-capital ratios must be positive and finite.') continue;
    add('INVALID_MODEL_INPUT', error);
  }
  if (!x.loaded) add('DATA_NOT_READY', 'Financial lookup has not produced a usable company snapshot.');
  if (x.grade === 'D') {
    const missing = x.checks.filter(c => c.status === 'missing').map(c => `${c.label}: ${c.detail}`);
    add('DATA_QUALITY_BLOCK', `Valuation blocked by filing-data grade D.${missing.length ? ` ${missing.join(' ')}` : ' Inspect the data-quality checks in the company view.'}`);
  }
  if (!x.industry) add('UNSUPPORTED_MODEL', 'No supported industry valuation model is assigned. Review the business classification.');
  if (x.specialKind && !x.special?.ok) {
    const missing = x.special?.missing ?? [];
    add(x.special?.blocker ? 'UNSUPPORTED_MODEL_OUTPUT' : 'MODEL_INPUTS_REQUIRED', x.special?.blocker
      ? x.special.blocker
      : missing.length
      ? `Model inputs required: ${missing.join(', ')}.${x.specialKind === 'pipeline' ? ' Pipeline assumptions must be supplied and sourced; filing completeness does not supply them.' : ''}`
      : 'The selected specialist model could not compute a value. Inspect its inputs and share count.');
  }
  if (!x.specialKind && missingDcfInputs.length) {
    add('MODEL_INPUTS_REQUIRED', `Cash-flow inputs missing: ${missingDcfInputs.join(', ')}. They were not found in the filings; enter them to get a value. No default is substituted.`);
  }
  const computedValue = x.value != null && Number.isFinite(x.value) ? x.value : x.modelValue;
  if (computedValue != null && Number.isFinite(computedValue) && computedValue <= 0) {
    add('NONPOSITIVE_VALUE', `The model computed a nonpositive equity value (${computedValue.toFixed(2)} per share). It is not treated as a usable price/value comparison; review assumptions and funding needs.`);
  } else if ((x.value == null || !Number.isFinite(x.value)) && issues.length === 0) {
    if (computedValue != null && Number.isFinite(computedValue)) {
      add('NO_USABLE_VALUATION', 'The model produced a positive value, but the decision layer withheld it because its reliability checks failed and no supported cross-check was available.');
    } else {
      add('INVALID_MODEL_OUTPUT', 'The valuation returned no finite value. Inspect model inputs, units, share count and discount-rate assumptions.');
    }
  }
  if (x.price == null || !Number.isFinite(x.price) || x.price <= 0) {
    add('INVALID_PRICE', 'A positive, finite market price is unavailable. A valuation may exist, but a price/value comparison cannot be made.');
  } else if (x.value != null && Number.isFinite(x.value) && x.value > 0 && isExtremeGap(x.value, x.price)) {
    add('EXTREME_GAP', `Value is ${(x.value / x.price).toFixed(2)}× the price, outside ${EXTREME_GAP}× either way, so no call is made. ${extremeGapReason(x.grade)}`);
  }
  return issues;
}
