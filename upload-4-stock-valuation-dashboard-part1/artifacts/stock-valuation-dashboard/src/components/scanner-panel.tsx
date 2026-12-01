import { formatValuationAssumptions, type ValuationAssumptions, type ValuationIssue } from '@/lib/valuation-diagnostics';
import { useEffect, useMemo, useState } from 'react';
import { customFetch, type CurrentMarketPricesResponse } from '@workspace/api-client-react';
import { EXTREME_GAP } from '@/components/at-a-glance';
import { BUY_AT, SELL_AT } from '@/lib/industry-formula';
import { rateCoverage, type Coverage } from '@/lib/rating';
import type { TrackedDcfInputs } from '@/lib/tracked-stocks-storage';

// Market scanner: values every company in a size band with the same engine as a normal lookup, then lists only
// quality-adjusted overall Buys. Valuation-only price gaps rank eligible Buys but never qualify a stock by themselves.

export type ScanBand = 'all' | 'large' | 'small';
export const SCANNER_MODEL_REVISION = 38; // 38: annual Yahoo analyst-consensus fallback can change forecast inputs and calls
export type ScanForecastYear = {
  fiscalYear: string;
  growthPct: number;
  revenueB: number | null;
  revenueLowB: number | null;
  revenueHighB: number | null;
  analysts: number | null;
};
export type ScanForecastAudit = {
  source: string;
  detail: string;
  dcfGrowthPct: number | null;
  dcfGrowthSource: string;
  dcfGrowthBasis: string | null;
  years: ScanForecastYear[];
};
export type ScanCompany = { ticker: string; name: string; cik: string; exchange: string; floatB: number | null; floatAsOf: string };
export type ScanRow = {
  valuationIssues?: ValuationIssue[];
  valuationAssumptions?: ValuationAssumptions;
  ticker: string; name: string; businessType: string; floatB: number | null;
  price: number | null; value: number | null; gap: number | null; buyBelow: number | null;
  call: string; overallCall?: string; lean: string | null; confidence: string | null; dataGrade: string; error: string | null; industry?: string | null;
  /** R17: where years 1–3 came from (Your forecast, Consensus or History). */
  forecastSource?: string | null;
  forecastAudit?: ScanForecastAudit;
  priceImpliedGrowthPct?: number | null;
  /** R17: whose peers the comparison used (Your peers, Industry or None). */
  peerSource?: string | null;
  /** R18: equity risk premium used, and the one the price implies for this forecast (reverse valuation). */
  erpPct?: number | null; impliedErpPct?: number | null;
  riskFreePct?: number | null;
  riskFreeAsOf?: string | null;
  erpAsOf?: string | null;
  valuationInputs?: TrackedDcfInputs | null;
  /** R18: 12-month price target, expected total return, and whether the company can be rated (and rated Buy). The
   *  rating itself is set relative to the whole scan once it is complete (withCoverageRatings). */
  priceTarget?: number | null; expectedReturnPct?: number | null; rated?: boolean; eligibleBuy?: boolean;
  costEquityPct?: number | null;
  /** R20: recorded for the forward test's secondary tests only: operating profit ÷ enterprise value and average return
   *  on capital (two-factor ranking), 12-month total return, latest earnings release and its reaction, and
   *  earnings-quality flags. */
  ebitYield?: number | null; roic?: number | null; return12mPct?: number | null;
  earningsFiled?: string | null; earningsZ?: number | null; earningsDaysAgo?: number | null;
  accountingFlags?: number | null; accountingFlagKeys?: string | null;
  /** R20: set on rows valued by code that records the fields above. */
  secondaryData?: boolean;
  /** Transient retries before this row completed; absent on older saved scans. */
  retryAttempts?: number;
};
export type ScanState = {
  band: ScanBand; modelRevision?: number; running: boolean; jobs: ScanCompany[]; idx: number; rows: ScanRow[];
  attempt: number; streak: number; note: string | null; startedAt: string | null; finishedAt: string | null;
  telemetryAttemptId?: string;
  telemetryBaseRetryAttempts?: number;
  telemetryBaseNoCalls?: number;
  /** R16: companies in the band when the scan started. Resumed scans retry a subset of jobs, so jobs.length is not it. */
  universeCount?: number;
};
export const emptyScan = (band: ScanBand): ScanState => ({ band, modelRevision: SCANNER_MODEL_REVISION, running: false, jobs: [], idx: 0, rows: [], attempt: 0, streak: 0, note: null, startedAt: null, finishedAt: null });

/** Saved scans, one per band, kept in this browser so a long scan survives a reload and can be resumed. */
const KEY = (b: ScanBand) => `evl-scan-${b}-v1`;
export function loadScan(b: ScanBand): ScanState | null {
  try {
    const s = localStorage.getItem(KEY(b));
    if (!s) return null;
    const saved = JSON.parse(s) as ScanState;
    return saved.modelRevision === SCANNER_MODEL_REVISION ? { ...saved, running: false } : null;
  } catch { return null; }
}
export function saveScan(s: ScanState) {
  try { localStorage.setItem(KEY(s.band), JSON.stringify({ ...s, running: false })); } catch { /* storage full or blocked: the scan still runs */ }
}

/** R18: each company's rating relative to the scan itself (top 30% by expected 12-month return that pass the quality
 *  gates are Buys, the bottom 15% Sells). Rows keep the call made on the page when the scan has fewer than 20 rated
 *  companies. Failed lookups are untouched. Pure. */
export function withCoverageRatings(rows: ScanRow[], label = 'this scan'): { rows: ScanRow[]; coverage: Coverage | null } {
  const { coverage, ratings } = rateCoverage(rows.filter((r) => !r.error), label);
  if (!coverage) return { rows, coverage: null };
  // The buy level follows the scan's own threshold: the price at which the expected return reaches it.
  const buyBelow = (r: ScanRow) => (r.price != null && r.price > 0 && r.expectedReturnPct != null && Number.isFinite(r.expectedReturnPct) && r.costEquityPct != null && Number.isFinite(r.costEquityPct)
    ? (r.price * (1 + r.expectedReturnPct / 100)) / (1 + (r.costEquityPct + coverage.buyAbovePct) / 100) : r.buyBelow);
  return { rows: rows.map((r) => (r.error || !ratings.has(r.ticker) ? r : { ...r, overallCall: ratings.get(r.ticker), buyBelow: buyBelow(r) })), coverage };
}

/** Only overall quality-adjusted Buys qualify; price gap is used to sort, not decide eligibility. Pure. */
export function reviewList(rows: ScanRow[], minConfidence: 'any' | 'Medium' | 'High', hideExtreme: boolean) {
  const rank: Record<string, number> = { High: 3, Medium: 2, 'Medium-low': 1, Low: 0 };
  const floor = minConfidence === 'any' ? -1 : rank[minConfidence];
  return rows
    .filter((r) => !r.error && ['A', 'B'].includes(r.dataGrade) && [r.gap, r.value, r.price].every(v => v != null && Number.isFinite(v)))
    .filter((r) => r.overallCall === 'Buy' && r.gap != null && r.value != null && r.value > 0 && r.price != null && r.price > 0)
    .filter((r) => (rank[r.confidence ?? ''] ?? -1) >= floor)
    .filter((r) => !hideExtreme || !isExtreme(r))
    .sort((a, b) => (b.gap as number) - (a.gap as number));
}
/** R16: is the model set above or below the market overall? The median model value ÷ price across every company with
 *  a verified (grade A/B) value. Near 1, Buys are cheap relative to the market; well below 1, the shared inputs (risk
 *  premium, long-run returns) are more conservative than the market, and a Buy is cheap even on cautious inputs. Pure. */
export function marketCalibration(rows: ScanRow[]) {
  const ratios = rows
    .filter((r) => !r.error && ['A', 'B'].includes(r.dataGrade) && r.value != null && r.price != null && r.value > 0 && r.price > 0 && Number.isFinite(r.value / r.price))
    .map((r) => r.value! / r.price!)
    .sort((a, b) => a - b);
  if (ratios.length < 20) return null;
  const q = (xs: number[], p: number) => { const i = (xs.length - 1) * p; const lo = Math.floor(i); return xs[lo] + (xs[Math.ceil(i)] - xs[lo]) * (i - lo); };
  // R18: the premium each company's price implies for its forecast, against the market-implied premium the model uses.
  const verified = rows.filter((r) => !r.error && ['A', 'B'].includes(r.dataGrade));
  const implied = verified.map((r) => r.impliedErpPct).filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  const used = verified.map((r) => r.erpPct).filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  return {
    n: ratios.length, p25: q(ratios, 0.25), median: q(ratios, 0.5), p75: q(ratios, 0.75), aboveOne: ratios.filter((x) => x >= 1).length / ratios.length,
    impliedErp: implied.length >= 20 ? { n: implied.length, median: q(implied, 0.5), p25: q(implied, 0.25), p75: q(implied, 0.75) } : null,
    marketErp: used.length ? q(used, 0.5) : null,
  };
}
export const isExtreme = (r: ScanRow) => r.gap != null && (1 + r.gap > EXTREME_GAP || 1 + r.gap < 1 / EXTREME_GAP);
export type ProvisionalSignal = 'Buy' | 'Hold' | 'Sell';
const PROVISIONAL_BLOCKERS = new Set([
  'DATA_NOT_READY', 'DATA_QUALITY_BLOCK', 'UNSUPPORTED_MODEL', 'UNSUPPORTED_MODEL_OUTPUT',
  'MODEL_INPUTS_REQUIRED', 'INVALID_MODEL_INPUT', 'INVALID_MODEL_OUTPUT', 'NO_USABLE_VALUATION',
  'NONPOSITIVE_VALUE', 'INVALID_PRICE',
]);
/** Directional hint for finite results withheld only for extreme gaps or grade-C evidence. */
export function provisionalSignal(row: ScanRow): ProvisionalSignal | null {
  const hasSoftBlocker = row.dataGrade === 'C' || row.valuationIssues?.some((issue) => issue.code === 'EXTREME_GAP');
  if (!hasSoftBlocker || row.error || row.overallCall !== 'No call' || row.dataGrade === 'D'
    || row.value == null || !Number.isFinite(row.value) || row.value <= 0
    || row.price == null || !Number.isFinite(row.price) || row.price <= 0
    || row.valuationIssues?.some((issue) => PROVISIONAL_BLOCKERS.has(issue.code))) return null;
  const ratio = row.price / row.value;
  return ratio <= BUY_AT ? 'Buy' : ratio >= SELL_AT ? 'Sell' : 'Hold';
}
export function scanReviewReason(row: ScanRow): string {
  const messages = (row.valuationIssues ?? []).map((issue) => issue.message);
  if (messages.length) return messages.join(' ');
  if (provisionalSignal(row) && isExtreme(row)) return 'The price/value gap is unusually large, so this directional view is provisional. Verify the filings and assumptions.';
  if (provisionalSignal(row) && row.dataGrade === 'C') return 'Filing-data grade C; verify key reported figures before relying on this provisional view.';
  return 'No review reason was recorded. Open the company details and rescan to capture it.';
}

const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `$${fmt(v, 2)}`);
const BAND_LABEL: Record<ScanBand, string> = { all: 'All U.S. market', large: 'Large cap', small: 'Small cap' };
const BAND_NOTE: Record<ScanBand, string> = { all: 'any reported public-float size (outlier figures stay included but unclassified)', large: 'public float over $10bn', small: 'public float $300m to $2bn' };

type Props = {
  scan: ScanState;
  saved: Record<ScanBand, ScanState | null>;
  trackedTickers: string[];
  blocked: string | null;
  active: boolean;
  onStart: (band: ScanBand) => void;
  onStop: () => void;
  onResume: (band: ScanBand) => void;
  onOpen: (ticker: string) => void;
  onAddTracked: (stock: Pick<ScanRow, 'ticker' | 'name' | 'price'> & Partial<Pick<ScanRow, 'value' | 'call' | 'overallCall' | 'erpPct' | 'riskFreePct' | 'riskFreeAsOf' | 'erpAsOf' | 'costEquityPct' | 'valuationInputs'>>) => void;
};

export default function ScannerPanel({ scan, saved, trackedTickers, blocked, active, onStart, onStop, onResume, onOpen, onAddTracked }: Props) {
  const [band, setBand] = useState<ScanBand>(scan.band);
  const minConf = 'any' as const;
  const [hideExtreme, setHideExtreme] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [currentPrices, setCurrentPrices] = useState<Record<string, { price: number | null; asOf: string | null; error: string | null }>>({});
  const [pricesCheckedAt, setPricesCheckedAt] = useState<string | null>(null);
  const [priceRefreshError, setPriceRefreshError] = useState<string | null>(null);
  const [manualPriceRefresh, setManualPriceRefresh] = useState(0);
  const shown = scan.band === band && (scan.running || scan.rows.length) ? scan : saved[band];
  const rated = useMemo(() => withCoverageRatings(shown?.rows ?? []), [shown]);
  const rows = rated.rows;
  const list = useMemo(() => reviewList(rows, minConf, hideExtreme), [rows, minConf, hideExtreme]);
  const extremeN = rows.filter(isExtreme).length;
  const failedRows = rows.filter((r) => r.error);
  const noValueRows = rows.filter((r) => !r.error && (r.overallCall === 'No call' || r.call === 'No call' || r.call === 'No value' || r.gap == null || !Number.isFinite(r.gap)));
  const failedN = failedRows.length;
  const noCallN = rows.filter((r) => !r.error && (r.overallCall === 'No call' || r.gap == null)).length;
  const provisionalN = noValueRows.filter((r) => provisionalSignal(r) != null).length;
  const hardNoCallN = Math.max(0, noCallN - provisionalN);
  const needsRescanN = rows.filter((r) => !r.error && !r.overallCall).length;
  const running = scan.running;
  const pct = scan.jobs.length ? Math.round((scan.idx / scan.jobs.length) * 100) : 0;
  const canResume = !running && !!shown && (shown.idx < shown.jobs.length || failedN > 0);
  const top = showAll ? list : list.slice(0, 25);
  const livePriceSymbols = top.slice(0, 25).map((row) => row.ticker);
  const livePriceSymbolsKey = livePriceSymbols.join(',');
  useEffect(() => {
    if (!active || scan.running || !livePriceSymbolsKey) return;
    let cancelled = false;
    let busy = false;
    const refreshPrices = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await customFetch<CurrentMarketPricesResponse>(
          `/api/market/current-prices?symbols=${encodeURIComponent(livePriceSymbolsKey)}`,
          { cache: 'no-store', signal: AbortSignal.timeout(60_000) },
        );
        if (cancelled) return;
        setCurrentPrices((previous) => ({
          ...previous,
          ...Object.fromEntries(result.prices.map(({ symbol, price, asOf, error }) => [symbol, { price, asOf, error }])),
        }));
        setPricesCheckedAt(result.retrievedAt);
        setPriceRefreshError(null);
      } catch (error) {
        if (!cancelled) setPriceRefreshError(error instanceof Error ? error.message : 'Current prices could not be refreshed.');
      } finally {
        busy = false;
      }
    };
    void refreshPrices();
    const interval = window.setInterval(() => { void refreshPrices(); }, 5 * 60 * 1000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshPrices();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [active, livePriceSymbolsKey, manualPriceRefresh, scan.running]);
  const calibration = useMemo(() => marketCalibration(rows), [rows]);
  const coverage = rated.coverage;

  return (
    <div>
      <div data-report-exclude className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className="field-label">Size band</span>
            <div className="flex rounded-md border border-[hsl(var(--card-border))] p-0.5 text-sm">
              {(['all', 'large', 'small'] as ScanBand[]).map((b) => (
                <button key={b} type="button" onClick={() => setBand(b)} disabled={running} data-testid={`scan-band-${b}`}
                  className={`rounded px-3 py-1.5 font-semibold ${band === b ? 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' : 'text-[hsl(var(--muted-foreground))]'}`}>{BAND_LABEL[b]}</button>
              ))}
            </div>
            {failedN > 0 && (
              <details className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]" data-testid="scan-failures">
                <summary className="cursor-pointer font-semibold">{failedN} lookup failures — inspect tickers and reasons</summary>
                <ul className="mt-1 space-y-1 pl-4">
                  {failedRows.slice(-10).map((r) => <li key={r.ticker}><span className="font-semibold">{r.ticker}:</span> {r.error}</li>)}
                </ul>
              </details>
            )}
            {noValueRows.length > 0 && (
              <details className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]" data-testid="scan-no-values">
                <summary className="cursor-pointer font-semibold">{noValueRows.length} scanned without a firm call — {provisionalN} have a provisional view; review reasons</summary>
                <ul className="mt-1 space-y-1 pl-4">
                  {noValueRows.slice(-25).map((r) => (
                    <li key={r.ticker}>
                      <span className="font-semibold">{r.ticker} · {r.name}:</span> {provisionalSignal(r) ? `Provisional ${provisionalSignal(r)} (not a rated call)` : 'No reliable call'}; {r.businessType || 'business type not classified'}; filing-data grade {r.dataGrade}.
                      <div>{scanReviewReason(r)}</div>
                      {isExtreme(r) && r.valuationAssumptions && <div data-testid={`scan-assumptions-${r.ticker}`}><span className="font-semibold">DCF assumptions (not predictions):</span> {formatValuationAssumptions(r.valuationAssumptions)}</div>}
                      {isExtreme(r) && r.valuationAssumptions && <div className="mt-1" data-testid={`scan-growth-audit-${r.ticker}`}>
                        {r.forecastAudit ? <>
                          <div><span className="font-semibold">DCF growth input:</span> {r.forecastAudit.dcfGrowthPct != null ? `${fmt(r.forecastAudit.dcfGrowthPct)}%` : '—'} ({r.forecastAudit.dcfGrowthSource}){r.forecastAudit.dcfGrowthBasis ? ` — ${r.forecastAudit.dcfGrowthBasis}` : ''}</div>
                          <div><span className="font-semibold">Explicit near-term path:</span> {r.forecastAudit.source}. {r.forecastAudit.detail}</div>
                          {r.forecastAudit.years.length > 0 && <ul className="ml-4 list-disc">
                            {r.forecastAudit.years.map((year) => <li key={year.fiscalYear}>
                              {year.fiscalYear}: {fmt(year.growthPct)}% growth
                              {year.revenueB != null ? `; revenue median $${fmt(year.revenueB, 2)}bn` : ''}
                              {year.revenueLowB != null || year.revenueHighB != null
                                ? ` (analyst range ${year.revenueLowB != null ? `$${fmt(year.revenueLowB, 2)}bn` : '—'} to ${year.revenueHighB != null ? `$${fmt(year.revenueHighB, 2)}bn` : '—'})`
                                : r.forecastSource === 'Consensus' ? ' (analyst revenue range unavailable)' : ''}
                              {year.analysts != null ? `; ${year.analysts} analysts` : ''}
                            </li>)}
                          </ul>}
                        </> : <div>Forecast source and analyst range were not captured in this saved scan; rerun the scan to see them.</div>}
                        <div><span className="font-semibold">Price-implied growth:</span> {r.priceImpliedGrowthPct != null && Number.isFinite(r.priceImpliedGrowthPct)
                          ? `${fmt(r.priceImpliedGrowthPct)}% after the explicit near-term path, at today’s price`
                          : r.priceImpliedGrowthPct === undefined ? 'not captured in this saved scan; rerun to calculate it' : 'not solvable with these inputs'}; the reverse DCF shifts the selected near-term path and later fade together while holding the other assumptions fixed.</div>
                      </div>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {!running
              ? <button type="button" onClick={() => onStart(band)} disabled={!!blocked} className="h-10 rounded-[7px] bg-[hsl(var(--primary))] px-4 text-sm font-semibold text-[hsl(var(--primary-foreground))] disabled:opacity-50" data-testid="scan-start">{saved[band]?.rows.length ? 'Scan again' : 'Start scan'}</button>
              : <button type="button" onClick={onStop} className="h-10 rounded-[7px] border border-[hsl(var(--card-border))] px-4 text-sm font-semibold">Stop</button>}
            {canResume && <button type="button" onClick={() => onResume(band)} disabled={!!blocked} className="h-10 rounded-[7px] border border-[hsl(var(--primary))] px-4 text-sm font-semibold disabled:opacity-50">{failedN ? `Retry ${failedN} failed + resume` : `Resume (${shown!.jobs.length - shown!.idx} left)`}</button>}
          </div>
          <p className="min-w-[240px] flex-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
            {BAND_LABEL[band]}: NYSE and Nasdaq companies with a {BAND_NOTE[band]} reported in SEC filings. This excludes OTC, private, and non-U.S. listings. Each company gets the same full valuation and quality checks; a full-market scan takes a long time, is saved in this browser, and can be resumed.
          </p>
        </div>
        {blocked && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }}>{blocked}</p>}
        {running && (
          <div className="mt-3">
            <div className="flex justify-between text-xs"><span className="font-semibold">Valuing {scan.idx + 1} of {scan.jobs.length}: {scan.jobs[scan.idx]?.ticker ?? ''}…</span><span>{pct}%</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-[hsl(var(--muted))]"><div className="h-full bg-[hsl(var(--primary))]" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
        {scan.note && scan.band === band && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="scan-note">{scan.note}</p>}
        {coverage && (
          <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="scan-coverage">
            <span className="font-semibold text-[hsl(var(--foreground))]">Ratings are relative to this scan{running ? ' so far' : ''}:</span> companies are ranked on expected 12-month return above their own cost of equity. Buy = top 30% of {coverage.n} rated companies (from {fmt(coverage.buyAbovePct)} points) that pass the quality and data checks; Sell = bottom 15% (at most {fmt(coverage.sellBelowPct)} points); the rest Hold. Price target = value rolled forward a year at the cost of equity, less dividends.
          </p>
        )}
        {calibration && (
          <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="scan-calibration">
            <span className="font-semibold text-[hsl(var(--foreground))]">Model vs market: median value ÷ price {fmt(calibration.median, 2)}</span> across {calibration.n} companies with verified data (middle half {fmt(calibration.p25, 2)} to {fmt(calibration.p75, 2)}; {fmt(calibration.aboveOne * 100, 0)}% valued above their price).
            {calibration.median < 0.85 ? ' The forecasts are more cautious than the market overall, so a Buy here is cheap even on conservative assumptions.' : calibration.median > 1.15 ? ' The forecasts are more generous than the market overall; treat Buys with extra care.' : ' The model is roughly in line with the market overall, so Buys are cheap relative to it.'}
            {calibration.impliedErp && calibration.marketErp != null && <> At today&apos;s prices these forecasts imply a median equity risk premium of {fmt(calibration.impliedErp.median, 2)}% (middle half {fmt(calibration.impliedErp.p25, 2)}% to {fmt(calibration.impliedErp.p75, 2)}%) against the market-implied {fmt(calibration.marketErp, 2)}% the model uses: {Math.abs(calibration.impliedErp.median - calibration.marketErp) <= 0.5 ? 'the forecasts are in line with what the market prices in.' : calibration.impliedErp.median < calibration.marketErp ? 'the forecasts are more cautious than the market’s (prices need a lower premium to be justified by them).' : 'the forecasts are more generous than the market’s.'}</>}
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-8 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">No {BAND_LABEL[band].toLowerCase()} scan yet. Start one above; results appear here as companies are valued.</p>
      ) : (
        <div className="px-5 py-4 sm:px-7" data-testid="scan-results">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-sm font-semibold">Stocks to review: furthest below estimated value</div>
              <div className="text-[11px] text-[hsl(var(--muted-foreground))]">
                {shown?.startedAt ? `Scan started ${shown.startedAt.slice(0, 10)}` : ''}{shown?.finishedAt ? `, finished ${shown.finishedAt.slice(0, 10)}` : running && scan.band === band ? ', in progress' : ', not finished'} · {rows.length} of {shown?.jobs.length ?? rows.length} companies valued · {list.length} overall Buy candidates{provisionalN ? ` · ${provisionalN} provisional views (not rated)` : ''}{hardNoCallN ? ` · ${hardNoCallN} remain no-call` : ''}{needsRescanN ? ` · ${needsRescanN} older results need a rescan to calculate overall calls` : ''}{failedN ? ` · ${failedN} lookups failed` : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs" data-report-exclude>
                {pricesCheckedAt && <span data-testid="scan-prices-checked">Current prices checked {new Date(pricesCheckedAt).toLocaleTimeString()}</span>}
                <button type="button" onClick={() => setManualPriceRefresh((value) => value + 1)} disabled={!active || running || !livePriceSymbolsKey} className="font-semibold text-[hsl(var(--accent))] disabled:opacity-50" data-testid="button-refresh-scan-prices">Refresh current prices</button>
              {extremeN > 0 && <label className="flex items-center gap-1.5"><input type="checkbox" checked={hideExtreme} onChange={(e) => setHideExtreme(e.target.checked)} /> Hide {extremeN} with value over {EXTREME_GAP}× or under ⅓ of price (usually data problems)</label>}
            </div>
          </div>
            {priceRefreshError && <p className="mt-2 text-[11px] text-[hsl(var(--destructive))]" role="status">Current quotes could not refresh: {priceRefreshError}</p>}
            {top.length > 25 && <p className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]">Automatic current quotes cover the first 25 results. Use Recheck on any other row to load its current price and recalculate its valuation.</p>}
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[820px] font-data text-[11px] tabular-nums" data-testid="scan-table">
              <thead className="text-[hsl(var(--muted-foreground))]">
                  <tr className="text-right"><th className="py-1 pr-2 text-left font-normal">#</th><th className="text-left font-normal">Company</th><th className="font-normal">Price at scan</th><th className="font-normal">Current price</th><th className="font-normal">Estimated value</th><th className="font-normal">Price vs value at scan</th><th className="font-normal">Undervalued below</th><th className="pl-3 text-left font-normal">Overall call at scan</th><th className="text-left font-normal">Value-only signal</th><th className="font-normal">Track</th><th className="font-normal" /></tr>
              </thead>
              <tbody>
                {top.map((r, i) => (
                  <tr key={r.ticker} className="border-t border-[hsl(var(--card-border))] text-right align-top">
                    <td className="py-1.5 pr-2 text-left text-[hsl(var(--muted-foreground))]">{i + 1}</td>
                    <td className="text-left font-sans"><span className="font-semibold">{r.ticker}</span> <span className="text-[hsl(var(--muted-foreground))]">{r.name}</span><div className="text-[10px] text-[hsl(var(--muted-foreground))]">{r.businessType} · {r.floatB === null ? 'public float unavailable' : `float $${fmt(r.floatB, r.floatB < 1 ? 3 : 1)}bn`}{isExtreme(r) ? ' · check the inputs: very large gap' : ''}</div></td>
                    <td>{money(r.price)}</td>
                    <td title={currentPrices[r.ticker]?.asOf ? `Quote as of ${new Date(currentPrices[r.ticker].asOf!).toLocaleString()}` : currentPrices[r.ticker]?.error ?? undefined} data-testid={`scan-current-price-${r.ticker}`}>
                      {i >= 25 ? 'Use Recheck' : money(currentPrices[r.ticker]?.price) === '—' ? (currentPrices[r.ticker]?.error ? 'Unavailable' : 'Loading…') : money(currentPrices[r.ticker]?.price)}
                    </td>
                    <td>{money(r.value)}</td>
                    <td className="font-semibold" style={{ color: (r.gap as number) > 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{(r.gap as number) > 0 ? `${fmt((1 - r.price! / r.value!) * 100, 0)}% below` : `${fmt((r.price! / r.value! - 1) * 100, 0)}% above`}</td>
                    <td>{money(r.buyBelow)}</td>
                    <td className="pl-3 text-left font-sans"><span className="font-semibold">{r.overallCall ?? 'Rescan needed'}</span></td>
                    <td className="text-left font-sans">{r.call}</td>
                    <td>{trackedTickers.includes(r.ticker)
                      ? <span className="text-[10px] font-semibold text-[hsl(var(--muted-foreground))]">Added</span>
                      : <button type="button" onClick={() => onAddTracked({ ticker: r.ticker, name: r.name, price: r.price, value: r.value, call: r.call, overallCall: r.overallCall, erpPct: r.erpPct, riskFreePct: r.riskFreePct, riskFreeAsOf: r.riskFreeAsOf, erpAsOf: r.erpAsOf, costEquityPct: r.costEquityPct, valuationInputs: r.valuationInputs })} disabled={r.price == null || running} className="text-[10px] font-semibold text-[hsl(var(--accent))] disabled:opacity-50" data-testid={`track-${r.ticker}`}>Add</button>}</td>
                    <td className="pl-2" data-report-exclude><button type="button" onClick={() => onOpen(r.ticker)} disabled={running} className="text-[hsl(var(--accent))] disabled:opacity-40" data-testid={`recheck-${r.ticker}`}>Recheck</button></td>
                  </tr>
                ))}
                {top.length === 0 && <tr><td colSpan={11} className="py-4 text-left text-[hsl(var(--muted-foreground))]">{needsRescanN ? 'Rescan to calculate overall calls for these older results.' : 'No companies in this scan meet the overall Buy criteria.'}</td></tr>}
              </tbody>
            </table>
          </div>
          {list.length > 25 && <button type="button" onClick={() => setShowAll(!showAll)} className="mt-2 text-xs font-semibold text-[hsl(var(--accent))]" data-report-exclude>{showAll ? 'Show the top 25' : `Show all ${list.length}`}</button>}
          <p className="mt-3 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
            Current quotes are displayed separately; value, price gap and calls remain the saved scan results until you recheck a ticker or run another scan. Recheck opens a fresh company lookup and recalculates its valuation. Only companies with an overall Buy call after quality and deterioration checks appear here; a large price discount alone is not enough.
          </p>
        </div>
      )}
    </div>
  );
}
