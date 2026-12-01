// Data quality decides what the model is allowed to conclude.
// A: complete filings · B: complete with caveats · C: partial or unverified · D: too incomplete for a fair value.

export type Grade = 'A' | 'B' | 'C' | 'D';
export type DataCheck = { label: string; status: 'ok' | 'warn' | 'missing'; detail: string };
export type DataQuality = { grade: Grade; label: string; mode: string; checks: DataCheck[] };

type Source = { field: string; periodEnd?: string; filed?: string; provider?: 'sec' | 'yahoo' };
export type DataQualityInput = {
  loaded: boolean;
  lookupFailed?: string | null;
  price: number | null | undefined;
  priceSource?: { source: string; currency: string; asOf?: string | null } | null;
  /** Reproducible valuation cutoff; defaults to today for live lookups. */
  asOfDate?: string;
  revenueB: number | null | undefined;
  sharesB: number | null | undefined;
  cashB: number | null | undefined;
  debtB: number | null | undefined;
  sources: Source[];
  warnings: string[];
  historyYears: number | null | undefined;
  marginHistoryYears?: number | null;
  marginEstimated?: boolean;
  debtUnverified?: boolean;
  /** Equity and property models do not use operating margin history. */
  marginHistoryOptional?: boolean;
  /** Banks, insurers, REITs and pre-revenue companies are valued without revenue. */
  revenueOptional?: boolean;
  /** Lenders, insurers and utilities valued on equity, and REITs: their value does not use debt (for lenders, interest is
   *  an operating cost), so the debt check is skipped. */
  debtOptional?: boolean;
};

const MODES: Record<Grade, { label: string; mode: string }> = {
  A: { label: 'Complete public filings', mode: 'Full valuation' },
  B: { label: 'Filings available, some fields estimated', mode: 'Full valuation with caveats' },
  C: { label: 'Partial or unverified data', mode: 'Reverse valuation first; fair value is indicative only' },
  D: { label: 'Mostly missing or unverified data', mode: 'Exploratory only; no fair value is given' },
};

export function assessDataQuality(x: DataQualityInput): DataQuality {
  const checks: DataCheck[] = [];
  if (x.lookupFailed) {
    // A ticker was requested but its financials could not be retrieved: nothing on screen belongs to it.
    checks.push({ label: 'Financial data', status: 'missing', detail: `Lookup failed: ${x.lookupFailed}` });
    return { grade: 'D', ...MODES.D, checks };
  }
  if (!x.loaded) {
    checks.push({ label: 'Source', status: 'warn', detail: 'Figures entered manually; not checked against filings.' });
    return { grade: 'C', ...MODES.C, checks };
  }
  const has = (field: string) => x.sources.some((s) => s.field === field
    || (field === 'Shares used in per-share value' && s.field === 'Diluted shares'));
  const item = (label: string, value: number | null | undefined, field: string, critical: boolean) => {
    if (value === null || value === undefined || !Number.isFinite(value) || value < 0 || (label === 'Share count' && value === 0)) checks.push({ label, status: 'missing', detail: 'Not found in filings.' });
    else if (!has(field)) checks.push({ label, status: 'warn', detail: 'Present but not traced to a filing.' });
    else if (x.sources.some((s) => s.field === field && s.provider === 'yahoo')) checks.push({ label, status: 'warn', detail: 'Yahoo Finance backup; not verified against SEC filings.' });
    else checks.push({ label, status: 'ok', detail: 'From SEC filings.' });
  };
  if (x.revenueOptional && (x.revenueB === null || x.revenueB === undefined)) checks.push({ label: 'Revenue', status: 'ok', detail: 'Not reported; not needed by the model for this business type.' });
  else item('Revenue', x.revenueB, 'Revenue (TTM)', true);
  item('Share count', x.sharesB, 'Shares used in per-share value', true);
  item('Cash', x.cashB, 'Cash + short-term investments', false);
  if (x.debtOptional) checks.push({ label: 'Debt', status: 'ok', detail: 'Not used by the selected equity model.' });
  else item('Debt', x.debtB, 'Total debt', false);
  if (x.price == null || !Number.isFinite(x.price) || x.price <= 0) checks.push({ label: 'Market price', status: 'missing', detail: 'No price found.' });
  else checks.push({ label: 'Market price', status: x.priceSource && x.priceSource.currency !== 'USD' ? 'warn' : 'ok', detail: x.priceSource ? `${x.priceSource.source}${x.priceSource.currency !== 'USD' ? `, quoted in ${x.priceSource.currency}` : ''}.` : 'Source not recorded.' });
  // Unit check in both directions: for revenue-based valuations, a market value far below or above annual revenue
  // can mean an XBRL share scale was lost (or applied twice). Do not use it when the specialist model does not
  // value the business on revenue (banks, insurers, REITs, resources and pre-revenue companies).
  if (!x.revenueOptional && x.price && x.sharesB && x.revenueB && x.revenueB > 0) {
    const capToRevenue = (x.price * x.sharesB) / x.revenueB;
    if (capToRevenue < 0.002 || capToRevenue > 500) {
      checks.push({ label: 'Consistency', status: 'missing', detail: `Market value is ${capToRevenue.toExponential(1)}× revenue, outside the share-scale sanity range; verify share units and class counts against the filing.` });
    }
  }
  const yrs = x.historyYears ?? 0;
  checks.push({ label: 'Operating history', status: yrs >= 5 ? 'ok' : yrs >= 3 ? 'warn' : 'missing', detail: yrs ? `${yrs} years of annual filings.` : 'No annual history in filings.' });
  const marginYears = x.marginHistoryYears;
  if (!x.marginHistoryOptional && marginYears !== undefined && marginYears !== null) {
    checks.push({
      label: 'Operating-margin history',
      status: marginYears >= 5 ? 'ok' : marginYears >= 3 ? 'warn' : 'missing',
      detail: marginYears >= 3
        ? `${marginYears} annual operating-margin observations are available.`
        : `Only ${marginYears} annual operating-margin observation${marginYears === 1 ? '' : 's'} are available; a sustainable margin cannot be established from this record.`,
    });
  }
  if (!x.marginHistoryOptional && x.marginEstimated) {
    checks.push({ label: 'Operating-margin source', status: 'warn', detail: 'The filing has no standard operating-income line; margins are estimated from pre-tax income and interest items.' });
  }
  if (!x.debtOptional && x.debtUnverified) {
    checks.push({ label: 'Debt consistency', status: 'warn', detail: 'Reported long-term debt is unusually small versus non-current liabilities; verify borrowings in the latest filing.' });
  }
  const revenueWarning = !x.revenueOptional && x.warnings.some((w) => /revenue not found/i.test(w));
  // Debt that interest expense says is incomplete: the value would be built on the wrong claims, so grade C at best.
  const debtWarning = !x.debtOptional && (x.debtUnverified === true || x.warnings.some((w) => /^debt is unverified/i.test(w)));
  const accountingWarning = x.warnings.some((w) => /^(Unreconciled long-term\/nonmarketable investments|Mandatory convertible preferred stock)/i.test(w));
  if (accountingWarning) {
    checks.push({ label: 'Accounting bridge', status: 'missing', detail: 'Material investment assets or convertible preferred claims are not reconciled with the common-equity bridge.' });
  }
  const warnings = (x.revenueOptional ? x.warnings.filter((w) => !/revenue not found/i.test(w)) : x.warnings)
    .filter((w) => !(x.debtOptional && /^debt is unverified/i.test(w)));
  const unverifiedBackup = x.sources.some((source) => source.provider === 'yahoo');
  if (unverifiedBackup) checks.push({ label: 'Financial-data source', status: 'warn', detail: 'Yahoo Finance is being used as a backup because SEC data is unavailable. Treat any fair value as indicative and verify the figures before acting.' });
  if (warnings.length) checks.push({ label: 'Filing warnings', status: 'warn', detail: warnings.join(' ') });

  const currencyMismatch = (x.priceSource != null && x.priceSource.currency !== 'USD') || x.warnings.some(w => /not USD.*convert|reported in .*, not USD/i.test(w));
  if (currencyMismatch) checks.push({ label: 'Currency alignment', status: 'missing', detail: 'The model uses USD amounts. Convert financials and quote into the same currency before valuation; automatic FX conversion is not implemented.' });
  // Conservative freshness gates for the core snapshot, not for historical training observations.
  const asOf = Date.parse((x.asOfDate ?? new Date().toISOString()).slice(0, 10));
  const day = 86400000;
  const coreFields = new Set(['Revenue (TTM)', 'Shares used in per-share value', 'Diluted shares', 'Cash + short-term investments', 'Total debt']);
  const core = x.sources.filter(source => coreFields.has(source.field) && !(x.debtOptional && source.field === 'Total debt'));
  let timingBlock = false;
  for (const source of core) {
    const filed = source.filed ? Date.parse(source.filed.slice(0, 10)) : NaN;
    const period = source.periodEnd ? Date.parse(source.periodEnd.slice(0, 10)) : NaN;
    if (filed > asOf || period > asOf || (Number.isFinite(period) && asOf - period > 550 * day)) {
      timingBlock = true;
      checks.push({ label: 'Financial snapshot timing', status: 'missing', detail: `${source.field}: period ${source.periodEnd ?? 'unknown'}, filed ${source.filed ?? 'unknown'}. Future information or a core period older than 550 days cannot support a current valuation.` });
    }
  }
  const quoteDate = x.priceSource?.asOf ? Date.parse(x.priceSource.asOf.slice(0, 10)) : NaN;
  if (Number.isFinite(quoteDate) && (quoteDate > asOf || asOf - quoteDate > 7 * day)) {
    timingBlock = true;
    checks.push({ label: 'Quote timing', status: 'missing', detail: 'The quote is future-dated or over seven calendar days old; refresh it before issuing a price/value call.' });
  }
  const status = (label: string) => checks.find((c) => c.label === label)?.status;
  let grade: Grade = 'A';
  // Revenue typed in by the user (not found in filings) is usable but unverified: grade C at best.
  if (accountingWarning || currencyMismatch || timingBlock || status('Revenue') === 'missing' || status('Share count') === 'missing' || status('Market price') === 'missing' || status('Consistency') === 'missing') grade = 'D';
  else if (unverifiedBackup || accountingWarning || revenueWarning || debtWarning || status('Revenue') !== 'ok' || status('Cash') === 'missing' || status('Debt') === 'missing' || status('Share count') !== 'ok' || yrs < 3 || (!x.marginHistoryOptional && marginYears != null && marginYears < 3)) grade = 'C';
  else if (yrs < 5 || warnings.length > 0 || status('Market price') === 'warn' || checks.some((c) => c.status === 'warn')) grade = 'B';
  return { grade, ...MODES[grade], checks };
}

export function classificationConfidence(grade: Grade, historyYears: number | null | undefined, overridden: boolean): 'High' | 'Medium' | 'Low' | 'Set by you' {
  if (overridden) return 'Set by you';
  const yrs = historyYears ?? 0;
  if (grade === 'A' && yrs >= 5) return 'High';
  if ((grade === 'A' || grade === 'B') && yrs >= 3) return 'Medium';
  return 'Low';
}
