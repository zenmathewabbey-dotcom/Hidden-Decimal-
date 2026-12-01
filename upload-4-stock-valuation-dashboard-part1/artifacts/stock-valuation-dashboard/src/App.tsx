import { extremeGapReason, isExtremeGap, valuationIssues } from '@/lib/valuation-diagnostics';
import { claimsOf } from '@/lib/claims';
import { type ChangeEvent, type FormEvent, type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { customFetch, getGetQuoteQueryKey, useGetQuote } from '@workspace/api-client-react';
import { crashAdjustedRevenueGrowth, cyclicalMarginSpread, modelPeers, operatingReinvestment, operatingReinvestmentHistory, proposeAssumptions, readMargins, readAcquisitions, readOneOff, sustainableStableGrowthPctWithHistory, type MarketContext, type NearTermGrowth, type Proposal } from '@/lib/assumptions';
import AssumptionSources from '@/components/assumption-sources';
import PeerComparison from '@/components/peer-comparison';
import ForwardPeDiagnostic from '@/components/forward-pe-diagnostic';
import { projectModelEps } from '@/lib/forward-pe';
import SegmentsPanel, { type SegmentEdit } from '@/components/segments-panel';
import { ArrowDownRight, ArrowUpRight, BookOpen, Check, CircleAlert, Database, ExternalLink, FileText, Info, LoaderCircle, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Sparkles } from 'lucide-react';
import ScenarioAnalysisPanel, { type ScenarioField, type ScenarioKey, type ScenarioValues } from '@/components/scenario-analysis-panel';
import { ErrorBoundary } from '@/components/error-boundary';
import CashFlowValuationPanel from '@/components/cash-flow-valuation-panel';
import { classInfo, classifyCompany, dcfDefaults, dcfReliability, fundamentalScenarios, impliedTargetMargin, impliedErpPct, sumOfParts, recordBasedStableRoc, roicRecord, revenueAfterPath, growthAdjustedHold, defaultHoldYears, runDcf, terminalSectorFor, monteCarloDcf, monteCarloSpreads, type CompanyClass, type DcfForm, type DcfOverrides, type NearTerm } from '@/lib/valuation-engine';
import { simulateFinancing } from '@/lib/financing-schedule';
import { rivianLoanOverlay, RIVIAN_OCTOBER_2026_LOAN } from '@/lib/rivian-financing';
import { assessDataQuality, classificationConfidence } from '@/lib/data-quality';
import { classForArchetype, classifyArchetype, combinedGuide, GUIDES, type Archetype } from '@/lib/archetypes';
import ValuationSummary, { buildSummary, type SummaryInputs } from '@/components/valuation-summary';
import AtAGlance, { modelCall } from '@/components/at-a-glance';
import InfrastructureReadout from '@/components/infrastructure-readout';
import ValueCard from '@/components/value-card';
import FootballField from '@/components/football-field';
import ForwardTestPanel from '@/components/forward-test-panel';
import MetaLabelingPanel from '@/components/meta-labeling-panel';
import ResearchQualityPanel from '@/components/research-quality-panel';
import EconomicConditionsPanel from '@/components/economic-conditions-panel';
import MonteCarloPanel from '@/components/monte-carlo-panel';
import ReviewPanel, { reviewRelevant, type ReviewInfo } from '@/components/review-panel';
import EarningsQualityPanel from '@/components/earnings-quality-panel';
import CompanyContextPanel from '@/components/company-context-panel';
import FilingResearchPanel from '@/components/filing-research-panel';
import ResearchChangePanel from '@/components/research-change-panel';
import { earningsQuality } from '@/lib/earnings-quality';
import { footballFieldRows, loadPeers, normalizePeerList, ntmFromEstimates, peerMultipleValues, savePeers } from '@/lib/comps';
import { consensusPath, loadForecast, nearTermFor, saveForecast, type EstimatesResult, type ManualForecast } from '@/lib/forecasts';
import NearTermPanel from '@/components/near-term-panel';
import BacktestSimple from '@/components/backtest-simple';
import { loadPit, savePit, type PitReport } from '@/lib/pit-backtest';
import TrackedStocksPanel from '@/components/tracked-stocks-panel';
import { industryOf, simpleCall } from '@/lib/industry-formula';
import { scorecard, trustMark } from '@/lib/scorecard';
import ScannerPanel, { emptyScan, loadScan, saveScan, SCANNER_MODEL_REVISION, type ScanBand, type ScanCompany, type ScanForecastAudit, type ScanRow, type ScanState } from '@/components/scanner-panel';
import { beginScanAttempt, failScanAttempt, recordScanProgress, recoverInterruptedScanAttempts } from '@/lib/scan-reliability';
import { HORIZONS, type BacktestRow, type BacktestOutcome, type BacktestJob } from '@/components/backtest-panel';
import { MODEL_RULE_VERSION } from '@/lib/backtest-export';
import { savePredictionSnapshot } from '@/lib/prediction-ledger';
import SpecialValuationPanel from '@/components/special-valuation-panel';
import { assessQuality, buyGate, decisionCall } from '@/lib/quality';
import { coverageThresholds, priceTarget, ratingPrices, relativeRating, type Coverage } from '@/lib/rating';
import { peerMismatch } from '@/lib/mismatch';
import { expectedReturn } from '@/lib/expected-return';
import { SECTOR_ETF } from '@/components/backtest-panel';
import { specialKindFor, proposeSpecial, runSpecial, emptySpecialForm, KIND_LABEL, type SpecialForm, type SpecialKind } from '@/lib/special-models';
import { loadTrackedStocks, saveTrackedStocks, type TrackedStock } from '@/lib/tracked-stocks-storage';
import { isScanServiceFailure, scanLookupRetryDelayMs } from '@/lib/scan-retry';
import { fetchWithNetworkRetry, isReplitPreviewUnavailable } from '@/lib/network-retry';

import ValuationPrinciples from '@/components/valuation-principles';
import SafetyLensPanel, { runSafetyLens, safetyDefaults, safetyFormFromProfile, type GForm } from '@/components/safety-lens-panel';
import ReportDownloadButton from '@/components/report-download';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient();

type FormState = {
  price: string;
  revenueB: string;
  sharesB: string;
  cashB: string;
  debtB: string;
  /** Version 5.16: the part of total debt that is non-recourse (secured only on the assets it financed). */
  nonRecourseDebtB: string;
  years: string;
  growthPct: string;
  exitMultiple: string;
  requiredReturnPct: string;
  annualDilutionPct: string;
  futureCashB: string;
  futureDebtB: string;
};

type ScenarioOverrides = Partial<Record<ScenarioKey, Partial<Record<ScenarioField, string>>>> & {
  marginBand?: string;
};

type ValuationInputs = {
  stableGrowthPct?: number;
  holdYears?: number;
  /** R17: the near-term forecast the cash-flow model uses, so both methods share one revenue path. */
  nearTerm?: NearTerm | null;
  forecastCashFlowPvB?: number[];
  revenueB: number;
  sharesB: number;
  years: number;
  growthPct: number;
  exitMultiple: number;
  requiredReturnPct: number;
  dilutionPct: number;
  futureCashB: number;
  futureDebtB: number;
};

const demoForm: FormState = {
  price: '418.20',
  revenueB: '245.12',
  sharesB: '2.41',
  cashB: '75.41',
  debtB: '48.77',
  nonRecourseDebtB: '0',
  years: '5',
  growthPct: '12',
  exitMultiple: '15',
  requiredReturnPct: '10',
  annualDilutionPct: '0.5',
  futureCashB: '92',
  futureDebtB: '43',
};

const inputGroups = [
  {
    title: 'Market snapshot',
    note: 'Current capitalization inputs',
    fields: [
      ['price', 'Current share price', '$ / share'],
      ['revenueB', 'Revenue', '$bn'],
      ['sharesB', 'Shares outstanding', 'bn'],
      ['cashB', 'Cash & equivalents', '$bn'],
      ['debtB', 'Total debt', '$bn'],
      ['nonRecourseDebtB', 'Of which non-recourse', '$bn'],
    ],
  },
  {
    // Version 5.15: only the forecast inputs the cash-flow valuation uses. The exit-multiple model's own inputs
    // (required return, dilution, future cash and debt) keep their defaults; that model is a cross-check only.
    title: 'Forecast',
    note: 'Used by the cash-flow valuation',
    fields: [
      ['years', 'Forecast horizon', 'years'],
      ['growthPct', 'Starting revenue growth', '%'],
      ['exitMultiple', 'Exit EV / operating profit (EBIT), cross-check', 'x'],
    ],
  },
] as const;

function num(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Like num, but a blank or invalid field is NaN, not 0. Used for operating margins, where 0% is a real value and a
 *  wrong one when the filings simply do not report a margin. */
function numOrNaN(value: string) {
  return value.trim() === '' || !Number.isFinite(Number(value)) ? Number.NaN : Number(value);
}

function formatNumber(value: number, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function formatMoney(value: number, digits = 1) {
  return Number.isFinite(value) ? `$${formatNumber(value, digits)}` : '—';
}

function formatPct(value: number, digits = 1) {
  return Number.isFinite(value) ? `${formatNumber(value, digits)}%` : '—';
}

function formatSignedPct(value: number, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${formatPct(value, digits)}`;
}

function safeRate(value: number) {
  return value / 100;
}

function calculatePresentValuePerShare({
  revenueB,
  sharesB,
  years,
  growthPct,
  exitMultiple,
  requiredReturnPct,
  dilutionPct,
  futureCashB,
  futureDebtB,
  stableGrowthPct,
  holdYears,
  nearTerm = null,
  forecastCashFlowPvB = [],
}: ValuationInputs) {
  // Same growth path as the cash-flow model when the shared settings are provided (R17: including years 1–3).
  const forecastRevenue = stableGrowthPct !== undefined && holdYears !== undefined
    ? revenueAfterPath(revenueB, safeRate(growthPct), safeRate(stableGrowthPct), years, holdYears, nearTerm)
    : revenueB * Math.pow(1 + safeRate(growthPct), years);
  const futureShares = sharesB * Math.pow(1 + safeRate(dilutionPct), years);
  const discountFactor = Math.pow(1 + safeRate(requiredReturnPct), years);
  if (!Number.isFinite(forecastRevenue) || !Number.isFinite(futureShares) || futureShares <= 0 || !Number.isFinite(discountFactor) || discountFactor <= 0) {
    return Number.NaN;
  }
  const futureEquity = forecastRevenue * exitMultiple - futureDebtB + futureCashB;
  const explicitCashFlowPv = forecastCashFlowPvB.reduce((pv, discountedFlow) => pv + discountedFlow, 0);
  const presentValue = (futureEquity / futureShares) / discountFactor + explicitCashFlowPv / sharesB;
  return Number.isFinite(presentValue) ? presentValue : Number.NaN;
}

type MarketValueTone = 'below' | 'near' | 'above' | 'neutral';

function getMarketValueTone(presentValue: number, marketPrice: number): MarketValueTone {
  if (!Number.isFinite(presentValue) || !Number.isFinite(marketPrice) || marketPrice <= 0) {
    return 'neutral';
  }
  const ratio = presentValue / marketPrice;
  if (ratio < 0.9) return 'below';
  if (ratio > 1.1) return 'above';
  return 'near';
}

const marketValueToneLabels: Record<MarketValueTone, string> = {
  below: 'PV below market',
  near: 'PV near market',
  above: 'PV above market',
  neutral: 'Market comparison unavailable',
};

function AppField({
  field,
  label,
  suffix,
  value,
  onChange,
  readOnly = false,
}: {
  field: keyof FormState;
  label: string;
  suffix: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  readOnly?: boolean;
}) {
  return (
    <label className="block" data-testid={`field-${field}`}>
      <span className="field-label">{label}</span>
      <span className="relative block">
        <input
          className={`field-input pr-14 ${readOnly ? 'opacity-70' : ''}`}
          name={field}
          id={`input-${field}`}
          readOnly={readOnly}
          data-testid={`input-${field}`}
          type="number"
          min={['growthPct', 'requiredReturnPct', 'annualDilutionPct'].includes(field) ? undefined : field === 'years' ? '1' : '0'}
          step="any"
          inputMode="decimal"
          value={value}
          onChange={onChange}
          aria-label={label}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
          {suffix}
        </span>
      </span>
    </label>
  );
}

function Panel({
  children,
  className = '',
  testId,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={`metric-card ${className}`} data-testid={testId}>
      {children}
    </section>
  );
}

/** R17: year-1 growth from the near-term forecast, for the assumption proposals (null = use the company's record). */
function nearGrowthFor(symbol: string | null, market: MarketContext | null, revenueHistory: { fy: number; end: string; value: number }[] | null | undefined, asOf: string | null, currentRevenueB?: number | null): NearTermGrowth | null {
  const n = nearTermFor(loadForecast(symbol), consensusPath(market && market.symbol === symbol ? market.estimates : null, revenueHistory, currentRevenueB), asOf, revenueHistory?.at(-1)?.end ?? null);
  return n.nearTerm ? { growthPct: n.nearTerm.growth[0] * 100, source: n.label === 'Your forecast' ? 'Your forecast' : 'Consensus', basis: n.detail } : null;
}

function Home() {
  const [form, setForm] = useState<FormState>(demoForm);
  const [scenarioOverrides, setScenarioOverrides] = useState<ScenarioOverrides>({});
  const [dcfForm, setDcfForm] = useState<DcfForm>(dcfDefaults);
  const [safetyForm, setSafetyForm] = useState<GForm>(() => safetyDefaults(num(demoForm.debtB)));
  const [linkRate, setLinkRate] = useState(true);
  const [classOverride, setClassOverride] = useState<Archetype | 'auto'>('auto');
  const [autoHorizon, setAutoHorizon] = useState(true);
  const [market, setMarket] = useState<MarketContext | null>(null);
  const [marketStatus, setMarketStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [marketMessage, setMarketMessage] = useState<string | null>(null);
  const [peerTickers, setPeerTickers] = useState('');
  const [segEdits, setSegEdits] = useState<SegmentEdit>({});
  const [requestedSymbol, setRequestedSymbol] = useState<string | null>(null);
  const [identityNames, setIdentityNames] = useState<Record<string, string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('evl-company-identity-names-v1') ?? '{}') as unknown;
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, string> : {};
    } catch {
      return {};
    }
  });
  const [corporateFlags, setCorporateFlags] = useState<Record<string, { active: boolean; source: string }>>(() => {
    try { return JSON.parse(localStorage.getItem('evl-corporate-action-flags-v1') ?? '{}') as Record<string, { active: boolean; source: string }>; } catch { return {}; }
  });
  // Edits to the dedicated bank / REIT / pre-revenue model inputs; blank fields use the filings-based proposal.
  const [specialEdits, setSpecialEdits] = useState<Record<string, string>>({});
  // Historical mode: value a company as it stood on a past date (used by the backtest).
  const [asOfDate, setAsOfDate] = useState<string | null>(null);
  // Main workspace tabs: company valuation, market scan, tracked stocks, and historical backtest.
  const [view, setView] = useState<'valuation' | 'backtest' | 'scanner' | 'tracker' | 'forward' | 'economic' | 'quality'>('valuation');
  // Market scanner: applies the same valuation and quality rules to listed companies across the selected market scope.
  const [scan, setScan] = useState<ScanState>(() => emptyScan('all'));
  const [savedScans, setSavedScans] = useState<Record<ScanBand, ScanState | null>>(() => ({ all: loadScan('all'), large: loadScan('large'), small: loadScan('small') }));
  const [trackedStocks, setTrackedStocks] = useState<TrackedStock[]>(loadTrackedStocks);
  const trackedSnapshotRefreshRef = useRef<string | null>(null);
  const [financingDebtTermYears, setFinancingDebtTermYears] = useState(5);
  useEffect(() => { saveTrackedStocks(trackedStocks); }, [trackedStocks]);
  const [bt, setBt] = useState<{ running: boolean; jobs: BacktestJob[]; idx: number; horizon: number; rows: BacktestRow[]; attempt: number; streak: number; note: string | null }>(() => {
    let rows: BacktestRow[] = [];
    // Saved rows record the call made at the time. The version 5 decision rule (16 Oct 2026: 20% margin of safety,
    // data gate, Sell only far above the bull case), the operating-income fix, versions 5.2–5.23 and R16–R20
    // changed valuation rules or inputs, so prior rows are discarded.
    try { rows = JSON.parse(localStorage.getItem('evl-backtest-rows-v24') ?? '[]') as BacktestRow[]; } catch { rows = []; }
    return { running: false, jobs: [], idx: 0, horizon: 3, rows, attempt: 0, streak: 0, note: null };
  });
  // The last backtest's results are kept in this browser, so the scorecard marks survive a reload.
  useEffect(() => { try { localStorage.setItem('evl-backtest-rows-v24', JSON.stringify(bt.rows)); } catch { /* storage full or blocked */ } }, [bt.rows]);
  // R21: the point-in-time companies of the last run (null for a run on a list of tickers), set only when a run starts.
  const [btPit, setBtPit] = useState<PitReport | null>(loadPit);
  const loadedClassRef = useRef<CompanyClass>('mature');
  const [lookupInput, setLookupInput] = useState('');
  const [quoteParams, setQuoteParams] = useState<{ symbol: string; asOf?: string }>({ symbol: 'MSFT' });
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [quoteSettledSymbol, setQuoteSettledSymbol] = useState<string | null>(null);
  const submittedRef = useRef(false);
  const quote = useGetQuote(quoteParams, {
    query: {
      enabled: false,
      queryKey: getGetQuoteQueryKey(quoteParams),
      retry: (failureCount, error) => {
        // Scanner lookups use their own saved-progress retry loop below.
        if (scan.running) return false;
        return isReplitPreviewUnavailable(error) ? failureCount < 8 : failureCount < 3;
      },
    },
  });
  // Only figures that belong to the requested ticker are ever used; a failed lookup never leaves the previous company's data in play.
  const qData = quote.data && (!requestedSymbol || quote.data.symbol === requestedSymbol) ? quote.data : undefined;
  const refetchRef = useRef(quote.refetch);
  // Scanner: the same settle-and-record loop as the backtest, for today's valuations of a size band.
  const scanJob = scan.running ? scan.jobs[scan.idx] ?? null : null;
  const scanCurrent = scanJob?.ticker ?? null;
  const scanRetryKeyRef = useRef<string | null>(null);
  const scanRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanRunRef = useRef(0);
  const scanStateRef = useRef(scan);
  const scanKeyRef = useRef<string | null>(null);
  scanStateRef.current = scan;
  useEffect(() => { recoverInterruptedScanAttempts(); }, []);
  useEffect(() => {
    if (!scan.telemetryAttemptId) return;
    recordScanProgress({
      id: scan.telemetryAttemptId,
      band: scan.band,
      running: scan.running,
      finishedAt: scan.finishedAt,
      note: scan.note,
      universeCount: scan.universeCount ?? (scan.jobs.length || null),
      rowsProcessed: scan.idx,
      retryAttempts: scan.attempt,
      baseRetryAttempts: scan.telemetryBaseRetryAttempts,
      baseNoCalls: scan.telemetryBaseNoCalls,
      rows: scan.rows,
    });
  }, [scan]);
  const cancelScanRetry = () => {
    scanRunRef.current += 1;
    if (scanRetryTimerRef.current) clearTimeout(scanRetryTimerRef.current);
    scanRetryTimerRef.current = null;
    scanRetryKeyRef.current = null;
    scanKeyRef.current = null;
  };
  const scanSettled = !!scanCurrent && requestedSymbol === scanCurrent && !asOfDate && !quote.isFetching && quoteSettledSymbol === scanCurrent
    && (quote.isError || (marketStatus !== 'loading' && (marketStatus === 'unavailable' || market?.symbol === scanCurrent)));
  useEffect(() => {
    if (!scanSettled || !scanCurrent || !scanJob) return;
    const key = `${scanCurrent}#${scan.idx}.${scan.attempt}`;
    if (scanRetryKeyRef.current === key) return;
    if (scanKeyRef.current === key) return;
    scanKeyRef.current = key;
    const timer = setTimeout(() => {
      const snap = snapshotRef.current;
      const ok = snap.symbol === scanCurrent && !snap.asOf;
      let flaggedProposal = false;
      try {
        const savedFlags = JSON.parse(localStorage.getItem('evl-corporate-action-flags-v1') ?? '{}') as Record<string, { active?: boolean }>;
        flaggedProposal = !!savedFlags[scanCurrent]?.active;
      } catch { /* no saved manual flags */ }
      const row: ScanRow = {
        ticker: scanCurrent, name: ok ? snap.name : scanJob.name, businessType: ok ? snap.businessType : '', floatB: scanJob.floatB,
        retryAttempts: scan.attempt,
        price: ok ? snap.priceThen : null, value: ok && snap.base != null && Number.isFinite(snap.base) ? snap.base : null, gap: ok ? snap.gap : null,
        buyBelow: ok ? snap.buyBelow : null, call: ok ? simpleCall(snap.base, snap.priceThen) : 'No value', overallCall: ok ? flaggedProposal && snap.call2 === 'Buy' ? 'Hold' : snap.call2 : 'No call', lean: flaggedProposal ? 'proposal pending' : null, confidence: ok ? snap.confidence : null, industry: ok ? snap.industry ?? null : null,
        valuationIssues: ok ? snap.valuationIssues : undefined,
        valuationAssumptions: ok ? snap.valuationAssumptions : undefined,
        forecastAudit: ok ? snap.forecastAudit : undefined,
        priceImpliedGrowthPct: ok ? snap.priceImpliedGrowthPct : null,
        valuationInputs: ok && !specialKind ? { base: dcfBase, form: dcfForm, overrides: dcfOverrides } : null,
        forecastSource: ok ? snap.forecastSource ?? null : null,
        peerSource: ok ? snap.peerSource ?? null : null,
        impliedErpPct: ok ? snap.impliedErpPct ?? null : null, erpPct: ok ? snap.erpPct ?? null : null,
        riskFreePct: ok ? snap.riskFreePct ?? null : null,
        erpAsOf: ok ? market?.erp?.asOf ?? null : null,
        riskFreeAsOf: ok ? market?.riskFree?.asOf ?? null : null,
        priceTarget: ok ? snap.priceTarget ?? null : null, expectedReturnPct: ok ? snap.expectedReturnPct ?? null : null, costEquityPct: ok ? snap.costEquityPct ?? null : null,
        rated: ok ? !!snap.rated : false, eligibleBuy: ok ? !!snap.eligibleBuy && !flaggedProposal : false,
        // R20: recorded for the forward test's secondary tests only.
        ebitYield: ok ? snap.ebitYield ?? null : null, roic: ok ? snap.roic ?? null : null, return12mPct: ok ? snap.return12mPct ?? null : null,
        earningsFiled: ok ? snap.earningsFiled ?? null : null, earningsZ: ok ? snap.earningsZ ?? null : null, earningsDaysAgo: ok ? snap.earningsDaysAgo ?? null : null,
        accountingFlags: ok ? snap.accountingFlags ?? null : null, accountingFlagKeys: ok ? snap.accountingFlagKeys ?? null : null, secondaryData: true,
        dataGrade: ok ? snap.dataGrade : 'D', error: quote.isError ? `Lookup failed: ${lookupError ?? 'no response'}` : ok ? null : 'Lookup did not complete',
      };
      const quoteFailure = quote.error as { status?: number | string; data?: unknown; error?: string } | null;
      const failureMessage = [
        lookupError,
        typeof quoteFailure?.data === 'string' ? quoteFailure.data : null,
        quoteFailure?.error,
      ].filter(Boolean).join(' ');
      const lookupFailure = { status: quoteFailure?.status, message: failureMessage };
      const retryDelayMs = row.error
        ? scanLookupRetryDelayMs(lookupFailure, scan.attempt)
          ?? (isScanServiceFailure(lookupFailure) ? 300_000 : null)
        : null;
      if (row.error && retryDelayMs !== null) {
        const retryAttempt = scan.attempt + 1;
        const retryKey = `${scanCurrent}#${scan.idx}.${retryAttempt}`;
        scanRetryKeyRef.current = retryKey;
        if (scanRetryTimerRef.current) clearTimeout(scanRetryTimerRef.current);
        const retryRun = scanRunRef.current;
        const retryIdx = scan.idx;
        const retryTicker = scanCurrent;
        scanRetryTimerRef.current = setTimeout(() => {
          if (scanRunRef.current !== retryRun) return;
          const active = scanStateRef.current;
          if (!active.running || active.idx !== retryIdx || active.jobs[retryIdx]?.ticker !== retryTicker) return;
          scanRetryTimerRef.current = null;
          scanRetryKeyRef.current = null;
          scanKeyRef.current = null;
          lookupSymbol(retryTicker, null);
        }, retryDelayMs);
        setScan((prev) => {
          const cur = prev.jobs[prev.idx];
          if (!prev.running || !cur || cur.ticker !== scanCurrent || prev.idx !== retryIdx) return prev;
          const out = {
            ...prev,
            attempt: retryAttempt,
            note: `Valuation service unavailable. Retrying ${cur.ticker} in ${Math.round(retryDelayMs / 1000)} seconds. Scan progress is saved.`,
          };
          saveScan(out);
          setSavedScans((sv) => ({ ...sv, [out.band]: out }));
          return out;
        });
        return;
      }
      setScan((prev) => {
        const cur = prev.jobs[prev.idx];
        if (!prev.running || !cur || cur.ticker !== scanCurrent) return prev;
        const failed = !!row.error;
        const rows = [...prev.rows.filter((r) => r.ticker !== cur.ticker), row];
        const streak = failed ? prev.streak + 1 : 0;
        const next = prev.idx + 1;
        let out: ScanState;
        if (streak >= 5) out = { ...prev, rows, idx: next, attempt: 0, streak, running: false, note: `Paused after ${streak} failed lookups in a row (last: ${row.error}). The data source may be rate-limiting requests. Wait 10–15 minutes, then Resume; failed tickers will be retried first.` };
        else if (next >= prev.jobs.length) out = { ...prev, rows, idx: next, attempt: 0, streak, running: false, note: null, finishedAt: new Date().toISOString() };
        else { setTimeout(() => lookupSymbol(prev.jobs[next].ticker, null), 0); out = { ...prev, rows, idx: next, attempt: 0, streak, note: null }; }
        saveScan(out);
        setSavedScans((sv) => ({ ...sv, [out.band]: { ...out, running: false } }));
        return out;
      });
    }, 900);
    return () => { clearTimeout(timer); scanKeyRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanSettled, scanCurrent, scan.idx, scan.attempt]);
  const startScan = async (band: ScanBand) => {
    if (bt.running || scan.running) return;
    cancelScanRetry();
    const telemetryAttemptId = beginScanAttempt(band);
    const startedAt = new Date().toISOString();
    setScan({ ...emptyScan(band), running: true, telemetryAttemptId, startedAt, note: 'Loading the company list…' });
    try {
      const u = await fetchWithNetworkRetry(() => customFetch<{ companies: ScanCompany[] }>(`/api/scan/universe?band=${band}`));
      if (!u.companies.length) {
        failScanAttempt(telemetryAttemptId, 'No companies were returned for the selected scan universe.');
        setScan({ ...emptyScan(band), note: 'No companies found for this band.' });
        return;
      }
      scanKeyRef.current = null;
      const s: ScanState = { ...emptyScan(band), running: true, jobs: u.companies, startedAt, telemetryAttemptId, universeCount: u.companies.length };
      setScan(s);
      saveScan(s);
      lookupSymbol(u.companies[0].ticker, null);
    } catch (err) {
      const message = `Company list unavailable: ${(err as { data?: { error?: string } })?.data?.error ?? 'the server did not respond'}`;
      failScanAttempt(telemetryAttemptId, message);
      setScan({ ...emptyScan(band), note: `Company list unavailable: ${(err as { data?: { error?: string } })?.data?.error ?? 'the server did not respond'}` });
    }
  };
  const resumeScan = (band: ScanBand) => {
    if (bt.running || scan.running) return;
    cancelScanRetry();
    const from = scan.band === band && scan.jobs.length ? scan : savedScans[band];
    if (!from) return;
    const staleModel = (from.modelRevision ?? 0) < SCANNER_MODEL_REVISION;
    const source = staleModel && from.idx > 0 ? { ...from, idx: 0, rows: [] } : from;
    const failedTickers = new Set(source.rows.filter((r) => r.error).map((r) => r.ticker));
    const failedJobs = source.jobs.filter((job) => failedTickers.has(job.ticker));
    const remainingJobs = source.jobs.slice(source.idx).filter((job) => !failedTickers.has(job.ticker));
    if (source.idx >= source.jobs.length && failedJobs.length === 0) return;
    const resumeFrom = failedJobs.length
      ? { ...source, jobs: [...failedJobs, ...remainingJobs], idx: 0, rows: source.rows.filter((r) => !r.error) }
      : source;
    scanKeyRef.current = null;
    const telemetryAttemptId = beginScanAttempt(band);
    const resumed = {
      ...resumeFrom, modelRevision: SCANNER_MODEL_REVISION, running: true, attempt: 0, streak: 0,
      note: staleModel ? 'Valuation rules changed; rechecking saved results before continuing.' : null,
      telemetryAttemptId, startedAt: new Date().toISOString(), finishedAt: null, universeCount: resumeFrom.jobs.length,
      telemetryBaseRetryAttempts: resumeFrom.rows.reduce((sum, row) => sum + (row.retryAttempts ?? 0), 0),
      telemetryBaseNoCalls: resumeFrom.rows.filter((row) => !row.error && (row.overallCall ?? row.call) === 'No call').length,
    };
    setScan(resumed);
    saveScan(resumed);
    setSavedScans((sv) => ({ ...sv, [band]: resumed }));
    lookupSymbol(resumed.jobs[resumed.idx].ticker, null);
  };
  const stopScan = () => {
    cancelScanRetry();
    setScan((prev) => {
      const out = { ...prev, running: false, note: 'Stopped. Press Resume to continue from here.' };
      saveScan(out);
      setSavedScans((sv) => ({ ...sv, [out.band]: out }));
      return out;
    });
  };
  refetchRef.current = quote.refetch;

  useEffect(() => {
    if (hasSubmitted && submittedRef.current) {
      const symbol = quoteParams.symbol;
      submittedRef.current = false;
      // Finish the core quote/fundamentals request before starting the much heavier
      // peer/segment market-context work. This prevents one ticker lookup from
      // stampeding SEC EDGAR and triggering HTTP 429.
      void refetchRef.current().finally(() => setQuoteSettledSymbol(symbol));
    }
  }, [quoteParams, hasSubmitted]);

  const applyProposals = useCallback((list: Proposal[]) => {
    const formPart: Record<string, string> = {};
    const dcfPart: Record<string, string> = {};
    for (const pr of list) (pr.target === 'form' ? formPart : dcfPart)[pr.field] = pr.value;
    if (Object.keys(formPart).length) setForm((previous) => ({ ...previous, ...formPart }));
    if (Object.keys(dcfPart).length) setDcfForm((previous) => {
      const next = { ...previous, ...dcfPart } as DcfForm;
      const history = (qData?.profile?.revenueHistory ?? [])
        .filter((row) => Number.isFinite(row.fy) && Number.isFinite(row.value) && row.value > 0)
        .sort((a, b) => a.fy - b.fy);
      const hasContinuousLongHistory = history.length >= 8
        && history.slice(1).every((row, index) => row.fy === history[index].fy + 1);
      const historyYears = hasContinuousLongHistory ? history.length : 0;
      const companyGrowth = historyYears >= 8
        ? qData?.profile?.revenueCagr10yPct ?? (
          (Math.pow(history[history.length - 1].value / history[0].value, 1 / (historyYears - 1)) - 1) * 100
        )
        : null;
      const stableGrowthWasDefault = Math.abs(
        Number(previous.stableGrowthPct) - sustainableStableGrowthPctWithHistory(companyGrowth, Number(previous.riskFreePct), historyYears),
      ) < 0.001;
      if (stableGrowthWasDefault && !Object.hasOwn(dcfPart, 'stableGrowthPct') && Object.hasOwn(dcfPart, 'riskFreePct')) {
        next.stableGrowthPct = String(sustainableStableGrowthPctWithHistory(companyGrowth, Number(next.riskFreePct), historyYears));
      }
      return next;
    });
  }, [qData]);

  // Identity, industry, peers and beta come from a separate lookup keyed on the requested ticker,
  // so a failed financial-data lookup never erases or re-infers who the company is.
  const marketRef = useRef<MarketContext | null>(null);
  marketRef.current = market;
  const latestQuoteRef = useRef(qData);
  latestQuoteRef.current = qData;
  useEffect(() => {
    if (!requestedSymbol) return;
    let cancelled = false;
    const symbol = requestedSymbol;
    customFetch<{ symbol: string; name: string }>(`/api/company-identity?symbol=${encodeURIComponent(symbol)}`)
      .then((identity) => {
        if (cancelled || identity.symbol !== symbol || !identity.name) return;
        setIdentityNames((previous) => {
          const next = { ...previous, [symbol]: identity.name };
          try { localStorage.setItem('evl-company-identity-names-v1', JSON.stringify(next)); } catch { /* cache is optional */ }
          return next;
        });
      })
      .catch(() => {
        // Keep the last known name if this independent lookup is temporarily unavailable.
      });
    return () => { cancelled = true; };
  }, [requestedSymbol]);

  useEffect(() => {
    if (!requestedSymbol || quoteSettledSymbol !== requestedSymbol) return;
    let cancelled = false;
    setMarketStatus('loading');
    const qs = `symbol=${encodeURIComponent(requestedSymbol)}${peerTickers.trim() ? `&peers=${encodeURIComponent(peerTickers.trim())}` : ''}${asOfDate ? `&asOf=${asOfDate}` : ''}`;
    customFetch<MarketContext>(`/api/market-context?${qs}`, { signal: AbortSignal.timeout(45_000) })
      .then((ctx) => {
        if (cancelled) return;
        setMarket(ctx);
        setMarketStatus('ready');
        const d = latestQuoteRef.current?.symbol === requestedSymbol ? latestQuoteRef.current : undefined;
        if (!d) return; // financial proposals wait for the company's own data
        const ev = d && d.price !== null && d.sharesB !== null && d.revenueB ? (d.price * d.sharesB + (d.debtB ?? 0) - (d.cashB ?? 0)) / d.revenueB : Number.NaN;
        applyProposals(proposeAssumptions(d?.profile, ctx, loadedClassRef.current, ev, nearGrowthFor(requestedSymbol, ctx, d?.profile?.revenueHistory, asOfDate ?? null, d?.revenueB))
          .filter((pr) => pr.source === 'Peers' || pr.source === 'Price history' || pr.source === 'Market' || pr.source === 'Consensus' || pr.source === 'Your forecast' || pr.key === 'exit' || pr.key === 'marginTarget'));
      })
      .catch((err: { data?: { error?: string } }) => {
        if (cancelled) return;
        setMarket(null);
        setMarketStatus('unavailable');
        setMarketMessage(err?.data?.error ?? null);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSymbol, quoteSettledSymbol, peerTickers, asOfDate]);

  // R17: peers' consensus, for forward multiples. Display only (the football field and the peer table), so it is
  // fetched only for a company valued today, outside scans and backtests, and it never delays or changes a call.
  const [peerEstimates, setPeerEstimates] = useState<{ key: string; data: Record<string, EstimatesResult> } | null>(null);
  const peerEstimateSymbols = market && market.symbol === requestedSymbol && !asOfDate && !scan.running && !bt.running && market.estimates?.available && modelPeers(market).length >= 3
    ? modelPeers(market).slice(0, 15).map((p) => p.symbol.toUpperCase()).join(',') : null;
  const peerEstimatesKey = peerEstimateSymbols ? `${requestedSymbol}|${peerEstimateSymbols}` : null;
  useEffect(() => {
    if (!peerEstimatesKey || !peerEstimateSymbols) return;
    let cancelled = false;
    customFetch<Record<string, EstimatesResult>>(`/api/estimates?symbols=${encodeURIComponent(peerEstimateSymbols)}`)
      .then((data) => { if (!cancelled) setPeerEstimates({ key: peerEstimatesKey, data }); })
      .catch(() => { if (!cancelled) setPeerEstimates({ key: peerEstimatesKey, data: {} }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerEstimatesKey]);
  const forwardComps = useMemo(() => {
    if (!peerEstimatesKey || peerEstimates?.key !== peerEstimatesKey || !market) return null;
    const today = new Date().toISOString().slice(0, 10);
    return { own: ntmFromEstimates(market.estimates, today),
      peers: Object.fromEntries(Object.entries(peerEstimates.data).map(([k, v]) => [k.toUpperCase(), ntmFromEstimates(v, today)])) };
  }, [peerEstimatesKey, peerEstimates, market]);
  // R17: the company's latest recorded scan call and its reviews, for the analyst review panel. Today's valuations only.
  const [reviewInfo, setReviewInfo] = useState<{ symbol: string; info: ReviewInfo | null; error: string | null } | null>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  // Refetched when the valuation tab is shown again, so a scan recorded meanwhile on the Forward test tab is picked up.
  const reviewSymbol = requestedSymbol && !asOfDate && !scan.running && !bt.running && view === 'valuation' ? requestedSymbol : null;
  useEffect(() => {
    if (!reviewSymbol) return;
    let cancelled = false;
    customFetch<ReviewInfo>(`/api/ledger/reviews?symbol=${encodeURIComponent(reviewSymbol)}`)
      .then((info) => { if (!cancelled) setReviewInfo({ symbol: reviewSymbol, info, error: null }); })
      .catch((e: { data?: { error?: string } }) => { if (!cancelled) setReviewInfo({ symbol: reviewSymbol, info: null, error: e?.data?.error ?? 'The server did not respond.' }); });
    return () => { cancelled = true; };
  }, [reviewSymbol, reviewRevision]);
  const reviewForPage = reviewInfo && reviewInfo.symbol === requestedSymbol ? reviewInfo : null;

  const changePeers = (text: string) => {
    const clean = normalizePeerList(text, requestedSymbol);
    setPeerTickers(clean);
    if (requestedSymbol && !asOfDate) savePeers(requestedSymbol, clean);
  };

  useEffect(() => {
    const result = qData;
    if (!result) return;
    setForm((previous) => ({
      ...previous,
      // A figure missing from filings is cleared, never left over from the previous company.
      price: result.price !== null ? String(result.price) : '',
      revenueB: result.revenueB !== null ? String(result.revenueB) : '',
      sharesB: result.sharesB !== null ? String(result.sharesB) : '',
      cashB: result.cashB !== null ? String(result.cashB) : '',
      debtB: result.debtB !== null ? String(result.debtB) : '',
      // Use the filing-derived non-recourse split when available; otherwise clear prior-company edits.
      nonRecourseDebtB: p?.nonRecourseDebtB != null ? String(p.nonRecourseDebtB) : '0',
      futureCashB: result.cashB !== null ? String(result.cashB) : '',
      futureDebtB: result.debtB !== null ? String(result.debtB) : '',
    }));
    // Company history from filings feeds the cash-flow and safety sections.
    const p = result.profile;
    if (!p) {
      setDcfForm((previous: DcfForm) => ({ ...previous, marginNowPct: '', marginTargetPct: '' }));
      return;
    }
    const str = (v: number | null | undefined) => (v === null || v === undefined ? undefined : String(v));
    const pick = <T extends object>(entries: [keyof T, string | undefined][]) =>
      Object.fromEntries(entries.filter(([, v]) => v !== undefined)) as Partial<T>;
    // Propose inputs from filings now; peer- and price-based inputs follow when market data arrives.
    const loadedClass = classifyCompany({
      operatingMarginPct: p.operatingMarginPct ?? 0,
      startingGrowthPct: crashAdjustedRevenueGrowth(p.revenueHistory)?.growthPct ?? p.revenueGrowth1yPct ?? p.revenueCagr5yPct ?? 0,
      revenueCagr5yPct: crashAdjustedRevenueGrowth(p.revenueHistory)?.growthPct ?? p.revenueCagr5yPct,
      profitableYearsOf10: p.profitableYearsOf10,
      historyYears: p.historyYears,
      freeCashFlowB: p.freeCashFlowB,
      freeCashFlowAfterStockCompB: p.freeCashFlowAfterStockCompB,
      stockCompPctRevenue: p.stockCompPctRevenue,
      marginVolatilityPts: cyclicalMarginSpread(p),
      sectorFlag: p.sectorFlag,
    }).cls;
    loadedClassRef.current = loadedClass;
    const ev = result.price !== null && result.sharesB !== null && result.revenueB ? (result.price * result.sharesB + (result.debtB ?? 0) - (result.cashB ?? 0)) / result.revenueB : Number.NaN;
    const ctxNow = marketRef.current?.symbol === result.symbol ? marketRef.current : null;
    const loadedProposals = proposeAssumptions(p, ctxNow, loadedClass, ev, nearGrowthFor(result.symbol, ctxNow, p?.revenueHistory, asOfDate ?? null, result.revenueB));
    applyProposals(loadedProposals);
    // A loaded company never inherits the demo margins (40% today, 38% target). If its filings give no operating
    // margin, the margin is left blank, so the cash-flow model reports a missing input instead of valuing it at 40%.
    const proposed = (key: string) => loadedProposals.some((pr) => pr.key === key);
    setDcfForm((previous) => ({
      ...previous,
      ...(proposed('s2c') ? {} : { salesToCapital: '' }),
      ...(proposed('s2cTarget') ? {} : { salesToCapitalTarget: '' }),
      ...(proposed('marginNow') ? {} : { marginNowPct: '' }),
      ...(proposed('marginTarget') ? {} : { marginTargetPct: '' }),
    }));
    // R18: no exit multiple is carried over from another company; without a proposal the cross-check gives no value.
    if (!proposed('exit')) setForm((previous) => ({ ...previous, exitMultiple: '' }));
    setSafetyForm((previous) => safetyFormFromProfile({
      ...p,
      longTermDebtB: p.longTermDebtB ?? result.debtB,
    }, previous.marginOfSafetyPct));
  }, [qData]);

  // Company type decides forecast length and which valuation methods deserve weight.
  const profileData = qData?.profile ?? null;
  const classification = useMemo(() => classifyCompany({
    operatingMarginPct: numOrNaN(dcfForm.marginNowPct),
    startingGrowthPct: num(form.growthPct),
    revenueCagr5yPct: profileData ? crashAdjustedRevenueGrowth(profileData.revenueHistory)?.growthPct ?? profileData.revenueCagr5yPct : null,
    profitableYearsOf10: profileData?.profitableYearsOf10,
    historyYears: profileData?.historyYears,
    freeCashFlowB: profileData?.freeCashFlowB,
    freeCashFlowAfterStockCompB: profileData?.freeCashFlowAfterStockCompB,
    stockCompPctRevenue: profileData?.stockCompPctRevenue,
    marginVolatilityPts: cyclicalMarginSpread(profileData),
    sectorFlag: profileData?.sectorFlag,
  }), [dcfForm.marginNowPct, form.growthPct, profileData]);
  // Business archetype (industry code plus financials) chooses the framework; the user can override it.
  // Financials count for classification only when they belong to the requested company.
  const quoteForRequested = !!qData;
  // Banks, insurers and utilities can be valued without operating revenue (on equity); pre-revenue companies on cash and products.
  const finBlock = qData?.profile?.financials ?? null;
  const preRevenue = quoteForRequested && (qData?.revenueB == null || qData.revenueB <= 0) && qData?.sharesB != null && qData?.cashB != null && (finBlock?.burnB ?? 0) > 0;
  const financialsAvailable = requestedSymbol ? quoteForRequested && (qData?.revenueB != null || preRevenue || (finBlock?.roePct?.length ?? 0) > 0) : true;
  const lookupError = quote.isError
    ? ((quote as unknown as { error?: { data?: { error?: string } } }).error?.data?.error ?? (quote.error instanceof Error ? quote.error.message : null) ?? 'the financial-data service did not respond')
    : null;
  const identityName = qData?.name ?? (market?.symbol === requestedSymbol ? market?.name : null) ?? (requestedSymbol ? identityNames[requestedSymbol] : null) ?? null;
  const archetype = classifyArchetype({
    financialsAvailable,
    companyName: identityName,
    sic: qData?.symbol === requestedSymbol
      ? qData.sic ?? (market?.symbol === requestedSymbol ? market.sic : null)
      : market?.symbol === requestedSymbol ? market.sic : null,
    sicDescription: qData?.symbol === requestedSymbol
      ? qData.sicDescription ?? (market?.symbol === requestedSymbol ? market.sicDescription : null)
      : market?.symbol === requestedSymbol ? market.sicDescription : null,
    financialClass: classification.cls,
    operatingMarginPct: numOrNaN(dcfForm.marginNowPct),
    rdIntensityPct: profileData?.rdIntensityPct,
    sectorFlag: profileData?.sectorFlag,
    marginVolatilityPts: cyclicalMarginSpread(profileData),
    // Version 5.21: capital intensity, so a software-coded infrastructure owner is recognized.
    capexPctRevenue: profileData?.capexB != null && (qData?.revenueB ?? 0) > 0 ? (profileData.capexB / qData!.revenueB!) * 100 : null,
    fixedAssetsToRevenue: profileData?.depreciableAssetsB != null && (qData?.revenueB ?? 0) > 0 ? profileData.depreciableAssetsB / qData!.revenueB! : null,
  });
  const primaryArchetype: Archetype = classOverride === 'auto' ? archetype.primary.archetype : classOverride;
  // Version 5.21: the industry tag, not the profit stage, sets the exit-multiple sector (a loss-making infrastructure
  // owner is still infrastructure). A string, so the memoized cash-flow inputs do not rebuild on every render.
  const sectorArchetype: Archetype = classOverride === 'auto' ? archetype.tags.find((t) => t.archetype !== 'preprofit')?.archetype ?? primaryArchetype : classOverride;
  const archetypeGuide = classOverride === 'auto' ? combinedGuide(primaryArchetype, archetype.tags, archetype.commercialPharma) : combinedGuide(primaryArchetype, [], archetype.commercialPharma);
  const companyClass: CompanyClass = classForArchetype(primaryArchetype, classification.cls, archetype.commercialPharma);
  const effectiveYears = autoHorizon ? classInfo[companyClass].horizon : num(form.years);
  const specialKind: SpecialKind | null = requestedSymbol && quoteForRequested ? specialKindFor(primaryArchetype, { commercialPharma: archetype.commercialPharma, preRevenue, sectorFlag: profileData?.sectorFlag, equityRecordYears: profileData?.financials?.roePct?.length ?? 0 }) : null;


  // Claims outside the operating business: minority shareholders' stake in consolidated subsidiaries is owed to
  // others; stakes in companies that are not consolidated are extra assets. Bridge adjustments only.
  // Claims outside the business: subtracted (minority stakes, and from v5.20 redeemable stakes in subsidiaries,
  // preferred stock and non-current derivative liabilities such as warrants) or added (unconsolidated stakes).
  const otherClaimsB = qData?.profile ? claimsOf(qData.profile).net : 0;
  // R17 near-term forecast (years 1–3): your own, else analyst consensus, else the company's record. Never for past dates.
  const [forecastRevision, setForecastRevision] = useState(0);
  const manualForecast = useMemo(() => loadForecast(requestedSymbol), [requestedSymbol, forecastRevision]);
  const consensus = useMemo(() => consensusPath(
    market && market.symbol === requestedSymbol ? market.estimates : null,
    qData?.profile?.revenueHistory,
    numOrNaN(form.revenueB),
  ), [market, requestedSymbol, qData, form.revenueB]);
  const latestAnnualEnd = qData?.profile?.revenueHistory?.at(-1)?.end ?? null;
  const near = useMemo(() => nearTermFor(manualForecast, consensus, asOfDate ?? null, latestAnnualEnd), [manualForecast, consensus, asOfDate, latestAnnualEnd]);
  // Shared engine: one discount rate, one growth path, one set of long-run economics.
  // Version 5.16: the Treasury yield curve on the valuation date, so each year's cash flow is discounted at its own rate.
  const rfCurve = market && market.symbol === requestedSymbol ? market.riskFree?.curve ?? null : null;
  // Rivian's October 7, 2026 Volkswagen loan was funded after the June 30 balance-sheet
  // date used by its latest 10-Q. Add its $1bn proceeds and matching debt to current
  // valuations until a later filed balance sheet already reflects it. Never apply this
  // post-date fact to historical/as-of-date valuations.
  const rivianLoan = useMemo(
    () => rivianLoanOverlay({ symbol: requestedSymbol, asOfDate, reportedDebtB: num(form.debtB) }),
    [requestedSymbol, asOfDate, form.debtB],
  );
  const dcfBase = useMemo(() => ({
    price: numOrNaN(form.price), revenueB: numOrNaN(form.revenueB), sharesB: numOrNaN(form.sharesB),
    cashB: numOrNaN(form.cashB) + rivianLoan.cashIncreaseB,
    debtB: numOrNaN(form.debtB) + rivianLoan.debtIncreaseB, otherClaimsB,
    years: effectiveYears, growthPct: numOrNaN(form.growthPct), exitMultiple: num(form.exitMultiple), rfCurve,
    rfCurveKind: market?.riskFree?.curveKind, nearTerm: near.nearTerm,
    // Version 5.16: asset-heavy inputs from the filings, the hand-entered non-recourse debt and the exit-multiple sector.
    depreciationPctRevenue: qData?.profile?.depreciationPctRevenue ?? null,
    depreciableAssetsB: qData?.profile?.depreciableAssetsB ?? null,
    nonRecourseDebtB: num(form.nonRecourseDebtB) + rivianLoan.nonRecourseDebtIncreaseB,
    sector: terminalSectorFor(sectorArchetype, qData?.profile?.capexB != null && (qData?.revenueB ?? 0) > 0 ? (qData.profile.capexB / qData.revenueB!) * 100 : null),
  }), [form.price, form.revenueB, form.sharesB, form.cashB, form.debtB, otherClaimsB, effectiveYears, form.growthPct, form.exitMultiple, rfCurve, qData, form.nonRecourseDebtB, sectorArchetype, market?.riskFree?.curveKind, near.nearTerm, rivianLoan]);
  const preRun = useMemo(() => runDcf(dcfBase, dcfForm), [dcfBase, dcfForm]);
  // The long-run return uses filing history when supported, capped by observed and forecast economics.
  const recordRocPct = qData?.profile?.roicAvgPct ?? null;
  const record = useMemo(() => roicRecord(qData?.profile?.roicHistory), [qData]);
  // R19: when sales-to-capital is measured on the operating side, its rolling windows are the history quoted and
  // simulated (the book-capital series measures something else).
  const s2cWindows = useMemo(() => (qData?.profile && operatingReinvestment(qData.profile) ? operatingReinvestmentHistory(qData.profile).map((w) => w.salesToCapital) : null), [qData]);
  const recordReturn = useMemo(
    () => recordBasedStableRoc(preRun.stableWacc * 100, dcfBase.years, { recordRocPct, forecastRocPct: preRun.steadyStateRoc * 100, recordMedianRocPct: record.medianPct, recordYears: record.years }),
    [preRun.stableWacc, preRun.steadyStateRoc, dcfBase.years, recordRocPct, record],
  );
  const dcfOverrides = useMemo<DcfOverrides>(() => {
    const stableRocPct = dcfForm.stableRocPct.trim() === '' ? recordReturn.stableRocPct : undefined;
    return { ...(stableRocPct == null ? {} : { stableRocPct }), holdYears: growthAdjustedHold(defaultHoldYears(dcfBase.years), dcfBase.growthPct) };
  }, [dcfForm.stableRocPct, recordReturn.stableRocPct, dcfBase.years, dcfBase.growthPct]);
  const dcfRun = useMemo(() => runDcf(dcfBase, dcfForm, dcfOverrides), [dcfBase, dcfForm, dcfOverrides]);
  const forwardEpsProjection = useMemo(() => {
    const latestRevenue = profileData?.revenueHistory.at(-1) ?? null;
    const latestOperatingMargin = latestRevenue
      ? profileData?.operatingMarginHistory.find((row) => row.fy === latestRevenue.fy)?.value ?? null
      : null;
    const latestCommonIncome = latestRevenue
      ? profileData?.financials?.netIncomeCommonB.find((row) => row.fy === latestRevenue.fy)?.value ?? null
      : null;
    const yearOne = dcfRun.rows[0];
    return projectModelEps({
      latestAnnualRevenueB: latestRevenue?.value ?? null,
      latestAnnualNetIncomeCommonB: latestCommonIncome,
      latestAnnualOperatingMarginPct: latestOperatingMargin,
      forecastRevenueB: yearOne?.revenue ?? null,
      forecastOperatingMarginPct: yearOne ? yearOne.margin * 100 : null,
      taxPct: dcfRun.t * 100,
      dilutedSharesB: num(form.sharesB) + (yearOne?.newShares ?? 0),
    });
  }, [profileData, dcfRun, form.sharesB]);
  // Version 5.16: range of outcomes, 10,000 runs of the same model. Deferred so typing in an input stays responsive;
  // a backtest records 900 ms after the page settles, by which time it has caught up.
  const mcSpreads = useMemo(() => monteCarloSpreads({
    revenueHistory: qData?.profile?.revenueHistory?.map((r) => r.value),
    marginHistoryPct: qData?.profile?.operatingMarginHistory?.map((m) => m.value),
    s2cHistory: s2cWindows ?? qData?.profile?.salesToCapitalHistory?.map((h) => h.value),
    stableRocPct: dcfRun.rocS * 100, stableWaccPct: dcfRun.stableWacc * 100,
  }), [qData, s2cWindows, dcfRun.rocS, dcfRun.stableWacc]);
  const mcBase = useDeferredValue(dcfBase);
  const mcForm = useDeferredValue(dcfForm);
  const mcOverrides = useDeferredValue(dcfOverrides);
  const mcSpreadsDeferred = useDeferredValue(mcSpreads);
  const monteCarlo = useMemo(
    () => (specialKind ? null : monteCarloDcf(mcBase, mcForm, mcOverrides, mcSpreadsDeferred, { price: mcBase.price })),
    [specialKind, mcBase, mcForm, mcOverrides, mcSpreadsDeferred],
  );
  const reliability = useMemo(() => dcfReliability(dcfRun), [dcfRun]);
  const impliedMargin = useMemo(() => impliedTargetMargin(dcfBase, dcfForm, dcfOverrides), [dcfBase, dcfForm, dcfOverrides]);
  // R18: the equity risk premium today's price implies for this forecast (reverse valuation), for the market check.
  const impliedErp = useMemo(() => (specialKind ? null : impliedErpPct(dcfBase, dcfForm, dcfOverrides)), [specialKind, dcfBase, dcfForm, dcfOverrides]);
  const effectiveRequiredReturnPct = linkRate ? Math.round(dcfRun.costEquity * 10000) / 100 : num(form.requiredReturnPct);
  const sharedStableGrowthPct = dcfRun.gs * 100;
  const sharedHoldYears = dcfRun.holdYears;
  const specialCtx = useMemo(() => ({
    symbol: requestedSymbol ?? undefined,
    // Carry non-controlling claims and unconsolidated investments into dedicated models too,
    // using the same sign convention as the operating-company DCF.
    fin: finBlock, sharesB: numOrNaN(form.sharesB), cashB: numOrNaN(form.cashB), debtB: numOrNaN(form.debtB) + otherClaimsB, price: numOrNaN(form.price),
    // R18: the dedicated models (banks, REITs) do not tie growth to reinvestment, so they keep a conservative long-run
    // growth (at most 2.5%, below the risk-free rate) instead of the cash-flow model's risk-free rate.
    costEquityPct: dcfRun.costEquity * 100, waccPct: dcfRun.wacc * 100, stableGrowthPct: Math.max(0, Math.min(2.5, dcfRun.rf * 100 - 0.25, dcfRun.gs * 100)), taxPct: numOrNaN(dcfForm.taxPct),
    resourceOperatingHistory: (qData?.profile?.operatingHistory ?? []).map((row) => ({
      fy: row.fy, ebitB: row.ebitB, dnaB: row.dnaB, capexB: row.capexB, nwcB: row.nwcB,
    })),
  }), [requestedSymbol, finBlock, form.sharesB, form.cashB, form.debtB, otherClaimsB, form.price, dcfRun.costEquity, dcfRun.wacc, dcfRun.gs, dcfRun.rf, dcfForm.taxPct, qData?.profile?.operatingHistory]);
  const specialProposals = useMemo(() => (specialKind ? proposeSpecial(specialKind, specialCtx) : []), [specialKind, specialCtx]);
  const specialValues = useMemo(() => {
    const v: Record<string, string> = {};
    if (!specialKind) return v;
    const base = emptySpecialForm()[specialKind] as Record<string, string>;
    for (const k of Object.keys(base)) v[k] = specialEdits[k] ?? specialProposals.find((p) => p.field === k)?.value ?? base[k];
    return v;
  }, [specialKind, specialEdits, specialProposals]);
  const specialResult = useMemo(() => {
    if (!specialKind) return null;
    const f = emptySpecialForm();
    const full = { ...f, [specialKind]: specialValues } as SpecialForm;
    return runSpecial(specialKind, full, specialCtx);
  }, [specialKind, specialValues, specialCtx]);

  const values = useMemo(() => {
    const price = numOrNaN(form.price);
    const revenue = numOrNaN(form.revenueB);
    const shares = numOrNaN(form.sharesB);
    const cash = numOrNaN(form.cashB);
    const debt = numOrNaN(form.debtB) + otherClaimsB;
    const years = effectiveYears;
    const growth = safeRate(numOrNaN(form.growthPct));
    // R18: the exit multiple is entered on operating profit (EV / EBIT), as analysts quote it, and applied to the final
    // forecast year's operating profit. Internally it is carried as EV / revenue at that year's margin, so the method's
    // arithmetic is unchanged. No positive operating profit in the final year: the method gives no value.
    const exitEvEbit = num(form.exitMultiple);
    const exitMarginFrac = dcfRun.rows.at(-1)?.margin ?? Number.NaN;
    const exitMultiple = exitMarginFrac > 0 && exitEvEbit > 0 ? exitEvEbit * exitMarginFrac : Number.NaN;
    const requiredReturn = safeRate(effectiveRequiredReturnPct);
    const dilution = safeRate(num(form.annualDilutionPct));
    const futureCash = num(form.futureCashB);
    const futureDebt = num(form.futureDebtB);
    const forecastRevenue = revenueAfterPath(revenue, growth, safeRate(sharedStableGrowthPct), years, sharedHoldYears, dcfBase.nearTerm);
    const futureShares = shares * Math.pow(1 + dilution, years);
    const futureEV = forecastRevenue * exitMultiple;
    const futureEquity = futureEV - futureDebt + futureCash;
    const futureSharePrice = futureShares > 0 ? futureEquity / futureShares : Number.NaN;
    const presentValue = calculatePresentValuePerShare({
      revenueB: revenue,
      sharesB: shares,
      years,
      growthPct: num(form.growthPct),
      exitMultiple,
      requiredReturnPct: effectiveRequiredReturnPct,
      dilutionPct: num(form.annualDilutionPct),
      futureCashB: futureCash,
      futureDebtB: futureDebt,
      stableGrowthPct: sharedStableGrowthPct,
      holdYears: sharedHoldYears, nearTerm: dcfBase.nearTerm,
      forecastCashFlowPvB: dcfRun.rows.map((row) => row.pv),
    });
    const impliedReturn = price > 0 && futureSharePrice > 0 ? (Math.pow(futureSharePrice / price, 1 / Math.max(years, 1)) - 1) * 100 : Number.NaN;
    const marketValue = price * shares;
    const currentEV = marketValue + debt - cash;
    const currentEVRevenue = revenue > 0 ? currentEV / revenue : Number.NaN;
    const currentMarginFrac = numOrNaN(dcfForm.marginNowPct) / 100;
    const currentEvEbit = revenue > 0 && currentMarginFrac > 0 ? currentEV / (revenue * currentMarginFrac) : Number.NaN;
    const targetFutureEquity = price * futureShares * Math.pow(1 + requiredReturn, years);
    const targetFutureEV = targetFutureEquity + futureDebt - futureCash;
    const impliedExitMultiple = forecastRevenue > 0 ? targetFutureEV / forecastRevenue : Number.NaN;
    // Reverse the full cross-check: forecast cash flows plus the exit value must equal today's price.
    const impliedGrowth = (() => {
      if (!(revenue > 0) || !(shares > 0) || !(price > 0) || !(exitMultiple > 0)) return Number.NaN;
      const valueAt = (growthPct: number) => {
        const forecast = runDcf(dcfBase, dcfForm, { ...dcfOverrides, growthPct });
        return calculatePresentValuePerShare({
          revenueB: revenue, sharesB: shares, years, growthPct, exitMultiple,
          requiredReturnPct: effectiveRequiredReturnPct, dilutionPct: num(form.annualDilutionPct),
          futureCashB: futureCash, futureDebtB: futureDebt,
          stableGrowthPct: sharedStableGrowthPct, holdYears: sharedHoldYears, nearTerm: dcfBase.nearTerm,
          forecastCashFlowPvB: forecast.rows.map((row) => row.pv),
        });
      };
      let left = -90;
      let leftGap = valueAt(left) - price;
      for (let right = -80; right <= 300; right += 10) {
        const rightGap = valueAt(right) - price;
        if (Number.isFinite(leftGap) && Number.isFinite(rightGap) && leftGap * rightGap <= 0) {
          let lo = left, hi = right, loGap = leftGap;
          for (let i = 0; i < 60; i += 1) {
            const mid = (lo + hi) / 2;
            const gap = valueAt(mid) - price;
            if (!Number.isFinite(gap)) return Number.NaN;
            if (loGap * gap <= 0) hi = mid;
            else { lo = mid; loGap = gap; }
          }
          return (lo + hi) / 2;
        }
        left = right;
        leftGap = rightGap;
      }
      return Number.NaN;
    })();
    return {
      price, revenue, shares, cash, debt, years, growth, exitMultiple, requiredReturn, dilution, futureCash, futureDebt,
      forecastRevenue, futureShares, futureEV, futureEquity, futureSharePrice, presentValue, impliedReturn, marketValue,
      currentEV, currentEVRevenue, targetFutureEV, impliedExitMultiple, impliedGrowth,
      exitEvEbit, exitMarginFrac, currentEvEbit, impliedExitEvEbit: exitMarginFrac > 0 ? impliedExitMultiple / exitMarginFrac : Number.NaN,
    };
  }, [form, effectiveRequiredReturnPct, sharedStableGrowthPct, sharedHoldYears, effectiveYears, otherClaimsB, dcfBase, dcfForm, dcfOverrides, dcfRun]);

  const presentValueTone = getMarketValueTone(values.presentValue, values.price);
  const presentValueSpreadPct = values.price > 0
    ? ((values.presentValue / values.price) - 1) * 100
    : Number.NaN;

  const sensitivity = useMemo(() => {
    const growths = [-15, -7, 0, 7, 15].map((delta) => values.growth * 100 + delta);
    const multiples = [0.6, 0.8, 1, 1.2, 1.4].map((factor) => Math.max(0.5, Math.round(values.exitEvEbit * factor * 10) / 10));
    const cells = growths.map((growthPct) => multiples.map((exitEvEbit) => calculatePresentValuePerShare({
      revenueB: values.revenue,
      sharesB: values.shares,
      years: values.years,
      growthPct,
      exitMultiple: values.exitMarginFrac > 0 ? exitEvEbit * values.exitMarginFrac : Number.NaN,
      requiredReturnPct: values.requiredReturn * 100,
      dilutionPct: values.dilution * 100,
      futureCashB: values.futureCash,
      futureDebtB: values.futureDebt,
      stableGrowthPct: sharedStableGrowthPct,
      holdYears: sharedHoldYears, nearTerm: dcfBase.nearTerm,
      forecastCashFlowPvB: runDcf(dcfBase, dcfForm, { ...dcfOverrides, growthPct }).rows.map((row) => row.pv),
    })));
    return { growths, multiples, cells };
  }, [values, sharedStableGrowthPct, sharedHoldYears, dcfBase, dcfForm, dcfOverrides]);

  // Scenarios centre on the exit multiple in use (peer-based when available), not today's multiple,
  // so the market-multiple scenarios and the single-case exit multiple rest on the same anchor. R18: EV / EBIT.
  const currentMultipleForScenarios = Number.isFinite(values.exitEvEbit) && values.exitEvEbit > 0
    ? values.exitEvEbit
    : Number.isFinite(values.currentEvEbit) && values.currentEvEbit > 0 ? values.currentEvEbit : 10;
  const roundScenarioMultiple = (multiple: number) => Math.round(multiple * 10) / 10;
  const baseGrowthForScenarios = Math.round(values.growth * 1000) / 10;
  const scenarioDefaults: Record<ScenarioKey, Record<ScenarioField, number>> = {
    bear: { growth: Math.round((baseGrowthForScenarios - 5) * 10) / 10, exitMultiple: roundScenarioMultiple(currentMultipleForScenarios * 0.75), weight: 25 },
    base: { growth: baseGrowthForScenarios, exitMultiple: roundScenarioMultiple(currentMultipleForScenarios), weight: 50 },
    bull: { growth: Math.round((baseGrowthForScenarios + 3) * 10) / 10, exitMultiple: roundScenarioMultiple(currentMultipleForScenarios * 1.375), weight: 25 },
  };
  const getScenarioInput = (scenario: ScenarioKey, field: ScenarioField) => {
    const override = scenarioOverrides[scenario]?.[field];
    return override === undefined ? scenarioDefaults[scenario][field] : num(override);
  };
  const buildScenario = (scenario: ScenarioKey): ScenarioValues => {
    const growth = getScenarioInput(scenario, 'growth');
    const exitMultiple = getScenarioInput(scenario, 'exitMultiple'); // EV / EBIT
    const weight = getScenarioInput(scenario, 'weight');
    const presentValue = calculatePresentValuePerShare({
      revenueB: values.revenue,
      sharesB: values.shares,
      years: values.years,
      growthPct: growth,
      exitMultiple: values.exitMarginFrac > 0 ? exitMultiple * values.exitMarginFrac : Number.NaN,
      requiredReturnPct: values.requiredReturn * 100,
      dilutionPct: values.dilution * 100,
      futureCashB: values.futureCash,
      futureDebtB: values.futureDebt,
      stableGrowthPct: sharedStableGrowthPct,
      holdYears: sharedHoldYears, nearTerm: dcfBase.nearTerm,
      forecastCashFlowPvB: runDcf(dcfBase, dcfForm, { ...dcfOverrides, growthPct: growth }).rows.map((row) => row.pv),
    });
    return {
      growth,
      exitMultiple,
      weight,
      presentValue,
      spreadPct: values.price > 0 ? ((presentValue / values.price) - 1) * 100 : Number.NaN,
    };
  };
  const scenarios: Record<ScenarioKey, ScenarioValues> = {
    bear: buildScenario('bear'),
    base: buildScenario('base'),
    bull: buildScenario('bull'),
  };
  const scenarioWeightTotal = scenarios.bear.weight + scenarios.base.weight + scenarios.bull.weight;
  const scenarioWeightsValid = [scenarios.bear.weight, scenarios.base.weight, scenarios.bull.weight]
    .every((weight) => Number.isFinite(weight) && weight >= 0 && weight <= 100)
    && Math.abs(scenarioWeightTotal - 100) < 0.05;
  const weightedValue = scenarioWeightsValid
    ? (scenarios.bear.presentValue * scenarios.bear.weight
      + scenarios.base.presentValue * scenarios.base.weight
      + scenarios.bull.presentValue * scenarios.bull.weight) / 100
    : Number.NaN;
  // Fundamental scenarios change growth, margins, capital efficiency and long-run economics together.
  const scenarioWeights = scenarioWeightsValid
    ? { bear: scenarios.bear.weight, base: scenarios.base.weight, bull: scenarios.bull.weight }
    : { bear: 0, base: 100, bull: 0 };
  const scenarioCashFlow = fundamentalScenarios(dcfBase, dcfForm, dcfOverrides,
    { bear: scenarios.bear.growth, base: scenarios.base.growth, bull: scenarios.bull.growth }, scenarioWeights, companyClass === 'preprofit');
  const dcfLow = scenarioCashFlow.rows[0].value;
  const dcfHigh = scenarioCashFlow.rows[2].value;
  // R16: trading comparables and the football field. Display only: the cash-flow model sets the value and the call.
  const comps = useMemo(() => peerMultipleValues({
    market: market && market.symbol === requestedSymbol ? market : null,
    revenueB: numOrNaN(form.revenueB), operatingMarginPct: numOrNaN(dcfForm.marginNowPct),
    cashB: numOrNaN(form.cashB), debtB: numOrNaN(form.debtB), otherClaimsB, sharesB: numOrNaN(form.sharesB), forward: forwardComps,
  }), [market, requestedSymbol, form.revenueB, form.cashB, form.debtB, form.sharesB, dcfForm.marginNowPct, otherClaimsB, forwardComps]);
  const fieldRows = footballFieldRows({ low: dcfLow, base: dcfRun.perShare, high: dcfHigh }, comps.methods);
  const safetyBase = useMemo(() => ({
    price: values.price, sharesB: values.shares, debtB: values.debt, growthPct: values.growth * 100, riskFreePct: dcfRun.rf * 100,
    revenueMultiplePv: values.presentValue, cashFlowPv: dcfRun.perShare,
  }), [values.price, values.shares, values.debt, values.growth, dcfRun.rf, values.presentValue, dcfRun.perShare]);
  const safetyRun = useMemo(() => runSafetyLens(safetyBase, safetyForm), [safetyBase, safetyForm]);
  const manualCriticalInputs = num(form.price) > 0 && num(form.revenueB) > 0 && num(form.sharesB) > 0;
  const expectedGrowthPct = scenarioWeightsValid
    ? (scenarios.bear.growth * scenarios.bear.weight
      + scenarios.base.growth * scenarios.base.weight
      + scenarios.bull.growth * scenarios.bull.weight) / 100
    : Number.NaN;
  const expectedExitMultiple = scenarioWeightsValid
    ? (scenarios.bear.exitMultiple * scenarios.bear.weight
      + scenarios.base.exitMultiple * scenarios.base.weight
      + scenarios.bull.exitMultiple * scenarios.bull.weight) / 100
    : Number.NaN;
  const marginBand = Math.min(100, Math.max(0, scenarioOverrides.marginBand === undefined ? 15 : num(scenarioOverrides.marginBand)));
  const marginOfSafetyPct = values.price > 0 ? ((weightedValue / values.price) - 1) * 100 : Number.NaN;
  const impliedRevenueAtExpectedMultiple = expectedExitMultiple > 0 && values.exitMarginFrac > 0
    ? values.targetFutureEV / (expectedExitMultiple * values.exitMarginFrac)
    : Number.NaN;
  // Same solver and inputs as section 04, so every reverse figure in the report agrees.
  void impliedRevenueAtExpectedMultiple;
  const priceImpliedGrowthAtExpectedMultiple = values.impliedGrowth;
  const growthGapPct = values.growth * 100 - priceImpliedGrowthAtExpectedMultiple;
  const expectedForecastRevenue = values.revenue * Math.pow(1 + safeRate(expectedGrowthPct), values.years);
  void expectedForecastRevenue;
  const priceImpliedExitMultipleAtExpectedGrowth = values.impliedExitMultiple;
  const impliedMultipleRatio = values.currentEVRevenue > 0
    ? priceImpliedExitMultipleAtExpectedGrowth / values.currentEVRevenue
    : Number.NaN;
  const sensitivityConfidenceCount = values.price > 0
    ? sensitivity.cells.flat().filter((presentValue) => presentValue > values.price).length
    : 0;
  const sensitivityCaseTotal = sensitivity.cells.flat().length;
  type SignalDirection = 'undervalued' | 'neutral' | 'overvalued';
  const marginDirection: SignalDirection = !Number.isFinite(marginOfSafetyPct)
    ? 'neutral'
    : marginOfSafetyPct > marginBand
      ? 'undervalued'
      : marginOfSafetyPct < -marginBand
        ? 'overvalued'
        : 'neutral';
  const growthDirection: SignalDirection = !Number.isFinite(growthGapPct)
    ? 'neutral'
    : growthGapPct > 0.05
      ? 'undervalued'
      : growthGapPct < -0.05
        ? 'overvalued'
        : 'neutral';
  const multipleDirection: SignalDirection = !Number.isFinite(impliedMultipleRatio)
    ? 'neutral'
    : impliedMultipleRatio > 1 + marginBand / 100
      ? 'overvalued'
      : impliedMultipleRatio < 1 - marginBand / 100
        ? 'undervalued'
        : 'neutral';
  const signalDirections = [marginDirection, growthDirection, multipleDirection];
  const valuationSignal: SignalDirection = scenarioWeightsValid && signalDirections.every((direction) => direction === 'undervalued')
    ? 'undervalued'
    : scenarioWeightsValid && signalDirections.every((direction) => direction === 'overvalued')
      ? 'overvalued'
      : 'neutral';
  const allChecksNeutral = signalDirections.every((direction) => direction === 'neutral');
  const signalExplanation = !scenarioWeightsValid
    ? 'Adjust the case weights so they total 100% before using the weighted value.'
    : !Number.isFinite(marginOfSafetyPct) || !Number.isFinite(growthGapPct) || !Number.isFinite(impliedMultipleRatio)
      ? 'Check that price, revenue, shares, and the scenario assumptions are valid.'
      : valuationSignal !== 'neutral'
        ? `Weighted value is ${formatSignedPct(marginOfSafetyPct)} vs. price; margin and both reverse checks agree.`
        : allChecksNeutral
          ? `Weighted value is within the ±${formatNumber(marginBand, 0)}% neutral band; reverse checks are inconclusive.`
          : `Mixed checks: weighted value ${formatSignedPct(marginOfSafetyPct)}, growth gap ${formatSignedPct(growthGapPct)} pp, and price-implied exit ${formatNumber(impliedMultipleRatio, 2)}× today's multiple.`;

  const warnings = useMemo(() => {
    const local: string[] = [];
    for (const note of profileData?.notes ?? []) {
      if (note.startsWith('Unreconciled long-term/nonmarketable investments')
        || note.startsWith('Mandatory convertible preferred stock')
        || note.startsWith('Carried forward:')) local.push(note); // R21: a filing check carried to a later balance sheet
    }
    if (values.price <= 0) local.push('Current price must be greater than zero.');
    if (values.revenue <= 0 || values.shares <= 0) local.push('Revenue and shares are required for a meaningful valuation.');
    if (values.years <= 0) local.push('Forecast horizon must be at least one year.');
    if (!(values.exitEvEbit > 0)) local.push('No exit multiple: the exit-multiple cross-check is left out (no profitable peers and no meaningful multiple today).');
    if (!(values.exitMarginFrac > 0)) local.push('The exit-multiple cross-check needs positive operating profit in the final forecast year; it is left out.');
    if (values.exitEvEbit > 0 && Number.isFinite(values.currentEvEbit) && values.currentEvEbit > 0 && values.exitEvEbit > values.currentEvEbit * 2) {
      local.push(`Exit multiple of ${values.exitEvEbit.toFixed(1)}× operating profit is more than double today's ${values.currentEvEbit.toFixed(1)}×. Most of the modeled upside comes from multiple expansion, not growth.`);
    }
    if (values.exitEvEbit > 30) local.push(`An exit at ${values.exitEvEbit.toFixed(1)}× operating profit is very high for a mature business at the end of a forecast period. Check it against peer multiples.`);
    if (values.requiredReturn <= -1) local.push('Required return must be above -100%.');
    if (values.impliedReturn < 0) local.push('The modeled future price implies a negative annual return from today.');
    return local;
  }, [values, profileData]);

  const updateField = (event: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = event.target;
    setForm((previous) => ({ ...previous, [name]: value }));
  };

  const updateScenario = (scenario: ScenarioKey, field: ScenarioField, value: number) => {
    setScenarioOverrides((previous) => ({
      ...previous,
      [scenario]: {
        ...previous[scenario],
        [field]: String(value),
      },
    }));
  };

  const updateMarginBand = (value: number) => {
    setScenarioOverrides((previous) => ({
      ...previous,
      marginBand: String(Math.min(100, Math.max(0, value))),
    }));
  };

  const handleLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (bt.running || scan.running) return; // a manual look-up would interrupt the backtest or the scan
    lookupSymbol(lookupInput, asOfDate);
  };
  function lookupSymbol(raw: string, asOf: string | null) {
    const symbol = raw.trim().toUpperCase();
    if (!symbol) return;
    setLookupInput(symbol);
    const dateChanged = (asOf ?? null) !== (asOfDate ?? null);
    setAsOfDate(asOf);
    // A new company (or the same one on another date) starts clean: nothing carried over may be valued.
    if (symbol !== requestedSymbol || dateChanged) {
      setForm((previous) => ({ ...previous, price: '', revenueB: '', sharesB: '', cashB: '', debtB: '', futureCashB: '', futureDebtB: '', exitMultiple: '' }));
      setDcfForm(dcfDefaults);
      setSafetyForm(safetyDefaults(0));
      setScenarioOverrides({});
      setSegEdits({});
      setSpecialEdits({});
      setClassOverride('auto');
      // R17: hand-picked peers saved for this company apply whenever it is valued today (scans included).
      setPeerTickers(asOf ? '' : loadPeers(symbol));
      setMarket(null);
      setMarketMessage(null);
    }
    setQuoteSettledSymbol(null);
    setRequestedSymbol(symbol);
    setQuoteParams(asOf ? { symbol, asOf } : { symbol });
    submittedRef.current = true;
    setHasSubmitted(true);
  }

  const resetDemo = () => {
    setForm(demoForm);
    setScenarioOverrides({});
    setLookupInput('MSFT');
    setQuoteParams({ symbol: 'MSFT' });
    setHasSubmitted(false);
    setQuoteSettledSymbol(null);
    submittedRef.current = false;
    queryClient.removeQueries({ queryKey: getGetQuoteQueryKey() });
  };

  const sourceCount = qData?.sources?.length ?? 0;
  const hasQuote = Boolean(qData);

  // Lenders, insurers and utilities valued on equity, and REITs, are not valued on debt, so the debt check is skipped.
  const debtOptional = specialKind === 'equity' || specialKind === 'reit';
  const dataQuality = assessDataQuality({
    // A failed lookup is a hard stop only until the user supplies the minimum valuation inputs.
    // Once price, revenue and shares are entered manually, allow an indicative grade-C analysis
    // while keeping the source warning prominent.
    lookupFailed: requestedSymbol && !quoteForRequested && !quote.isFetching && !manualCriticalInputs ? (lookupError ?? 'no financial data returned') : null,
    loaded: hasQuote, asOfDate: asOfDate ?? undefined,
    price: qData?.price,
    priceSource: qData?.priceSource ?? null,
    revenueB: qData ? qData.revenueB ?? (num(form.revenueB) > 0 ? num(form.revenueB) : null) : null,
    sharesB: qData?.sharesB,
    cashB: qData?.cashB,
    debtB: qData?.debtB,
    sources: qData?.sources ?? [],
    warnings: [
      ...(qData?.warnings ?? []),
      ...(profileData?.notes ?? []).filter((note) => note.startsWith('Unreconciled long-term/nonmarketable investments')
        || note.startsWith('Mandatory convertible preferred stock')
        || note.startsWith('Preferred conversion approximation:')
        || note.startsWith('Carried forward:')),
    ],
    historyYears: qData?.profile?.historyYears,
    marginHistoryYears: qData?.profile?.operatingMarginHistory?.length,
    marginEstimated: qData?.profile?.operatingMarginEstimated,
    debtUnverified: qData?.profile?.debtUnverified,
    marginHistoryOptional: specialKind === 'equity' || specialKind === 'reit',
    revenueOptional: !!specialKind,
    debtOptional,
  });
  const classConfidence = classificationConfidence(dataQuality.grade, qData?.profile?.historyYears, classOverride !== 'auto');
  // Sum of the parts from reported segments.
  const segReport = market?.segments ?? null;
  // Segment growth keeps each segment's relative pace but is anchored to the company's starting growth,
  // so one year of acquisitions or a spike in one segment does not inflate the sum of the parts.
  const segWithGrowth = (segReport?.segments ?? []).filter((sg) => sg.growthPct !== null);
  const segRevForAvg = segWithGrowth.reduce((a, sg) => a + sg.revenueB, 0);
  const segAvgGrowth = segRevForAvg > 0 ? segWithGrowth.reduce((a, sg) => a + (sg.growthPct as number) * sg.revenueB, 0) / segRevForAvg : null;
  const segShift = segAvgGrowth !== null ? values.growth * 100 - segAvgGrowth : 0;
  const segInputs = (segReport?.segments ?? []).map((sg) => {
    const e = segEdits[sg.member] ?? {};
    const reportedGrowth = sg.growthPct === null ? values.growth * 100 : Math.max(-99.9, sg.growthPct + segShift);
    const marginNow = sg.operatingMarginPct ?? numOrNaN(dcfForm.marginNowPct);
    return {
      key: sg.member,
      name: sg.name,
      revenueB: sg.revenueB,
      growthPct: e.growthPct !== undefined && e.growthPct !== '' ? num(e.growthPct) : reportedGrowth,
      marginNowPct: marginNow,
      // Profitable companies keep each segment's reported margin; a loss-maker's segments share the company's target.
      marginTargetPct: e.marginTargetPct !== undefined && e.marginTargetPct !== '' ? num(e.marginTargetPct) : companyClass === 'preprofit' || sg.operatingMarginPct === null ? numOrNaN(dcfForm.marginTargetPct) : sg.operatingMarginPct,
      reportedGrowthPct: sg.growthPct,
      reportedMarginPct: sg.operatingMarginPct,
    };
  });
  const reportedSegRevenueTotal = segInputs.reduce((a, x) => a + x.revenueB, 0);
  const matchedAnnualRevenue = segReport?.source?.periodEnd
    ? profileData?.revenueHistory.find((row) => row.end === segReport.source?.periodEnd)?.value ?? null
    : null;
  const segmentPeriodsCompatible = matchedAnnualRevenue != null && matchedAnnualRevenue > 0
    && reportedSegRevenueTotal > 0 && Math.abs(reportedSegRevenueTotal / matchedAnnualRevenue - 1) <= 0.02;
  const segmentScale = segmentPeriodsCompatible ? values.revenue / reportedSegRevenueTotal : 1;
  const segInputsForValue = segInputs.map((segment) => ({ ...segment, revenueB: segment.revenueB * segmentScale }));
  const segRevenueTotal = segInputsForValue.reduce((a, x) => a + x.revenueB, 0);
  // Which reported segment is driving growth: its share of last year's revenue increase.
  const segmentDriver = (() => {
    const segs = (segReport?.segments ?? []).filter((sg) => sg.priorRevenueB != null);
    if (segs.length < 2) return null;
    const added = segs.map((sg) => ({ sg, add: sg.revenueB - (sg.priorRevenueB as number) }));
    const total = added.reduce((a, x) => a + x.add, 0);
    const totalRev = segs.reduce((a, x) => a + x.revenueB, 0);
    if (!(total > 0) || !(totalRev > 0)) return null;
    const top = added.sort((a, b) => b.add - a.add)[0];
    return `${top.sg.name} supplied ${Math.round((top.add / total) * 100)}% of last year's revenue increase (${top.sg.growthPct != null ? `${top.sg.growthPct >= 0 ? '+' : ''}${top.sg.growthPct.toFixed(1)}% on ` : ''}${Math.round((top.sg.revenueB / totalRev) * 100)}% of revenue), so the forecast leans on that segment.`;
  })();
  const allSegOi = (segReport?.segments ?? []).every((sg) => sg.operatingIncomeB !== null);
  const segmentReconciliationWarning = segInputs.length >= 2 && !segmentPeriodsCompatible
    ? 'Segment valuation is withheld because the segment report period cannot be matched to consolidated annual revenue within 2%.'
    : null;
  const corporateMarginPct = segInputs.length >= 2 && allSegOi && segRevenueTotal > 0 && segmentPeriodsCompatible
    ? ((numOrNaN(dcfForm.marginNowPct) / 100) * values.revenue - (segReport!.segmentOperatingIncomeB ?? 0) * segmentScale) / segRevenueTotal * 100
    : 0;
  const allSegmentMarginsReported = segInputs.every((segment) => segment.reportedMarginPct !== null);
  const segmentSotpReady = segInputs.length >= 2 && segmentPeriodsCompatible && allSegmentMarginsReported && !segReport?.geographic;
  const sotp = segmentSotpReady ? sumOfParts(dcfBase, dcfForm, dcfOverrides, segInputsForValue, corporateMarginPct) : null;
  // The sum of the parts only adds information when segments report their own profits.
  const sotpReconciled = !!sotp && segmentPeriodsCompatible && segInputs.every((sg) => sg.reportedMarginPct !== null) && !segReport?.geographic;

  useEffect(() => {
    if (!forecastRevision) return;
    const g1 = near.nearTerm?.growth[0];
    const history = proposals.find((pr) => pr.key === 'growth')?.value;
    if (g1 != null) setForm((previous) => ({ ...previous, growthPct: String(Math.round(g1 * 1000) / 10) }));
    else if (history != null) setForm((previous) => ({ ...previous, growthPct: history }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forecastRevision]);
  const proposals = useMemo(
    () => (qData?.profile ? proposeAssumptions(qData.profile, market, companyClass, values.currentEVRevenue,
      near.nearTerm ? { growthPct: near.nearTerm.growth[0] * 100, source: near.label === 'Your forecast' ? 'Your forecast' : 'Consensus', basis: near.detail } : null) : []),
    [qData, market, companyClass, values.currentEVRevenue, near],
  );
  const capitalProfile = useMemo(() => {
    const pr = qData?.profile;
    const rev = qData?.revenueB ?? null;
    if (!pr || !rev || rev <= 0) return undefined;
    const ca = pr.currentAssetsB, cl = pr.currentLiabilitiesB, cash = qData?.cashB ?? 0;
    return {
      capexPctRevenue: pr.capexB != null ? (pr.capexB / rev) * 100 : null,
      workingCapitalPctRevenue: ca != null && cl != null ? ((ca - (cash ?? 0) - cl) / rev) * 100 : null,
      freeCashFlowB: pr.freeCashFlowB ?? null,
      backlogB: pr.backlogB ?? null,
      nwcPctRevenue: pr.nwcPctRevenue ?? null,
      amortizationPctRevenue: pr.amortizationPctRevenue ?? null,
      history: pr.operatingHistory ?? [],
      acquisitions: pr.acquisitionsHistory ?? [],
    };
  }, [qData]);
  // Required cash-flow inputs that are blank: the model reports them as missing instead of substituting a default.
  const DCF_REQUIRED: [keyof DcfForm, string][] = [
    ['marginNowPct', 'operating margin today'], ['marginTargetPct', 'target operating margin'], ['salesToCapital', 'sales-to-capital'],
    ['taxPct', 'tax rate'], ['beta', 'beta'], ['riskFreePct', 'risk-free rate'], ['erpPct', 'equity risk premium'],
    ['preTaxDebtPct', 'pre-tax cost of debt'], ['stableGrowthPct', 'stable growth'], ['stableRocPct', 'stable return on capital'],
  ];
  const missingDcfInputs = specialKind ? [] : DCF_REQUIRED
    // A blank stable return is supplied from filing history, or cost of capital when history is insufficient.
    .filter(([k]) => !(k === 'stableRocPct' && dcfForm.stableRocPct.trim() === ''))
    .filter(([k]) => { const v = String(dcfForm[k] ?? '').trim(); return v === '' || !Number.isFinite(Number(v)); })
    .map(([, label]) => label);
  const needsFundingReview = !specialKind && dcfRun.fundingReview;
  const financingScenarios = useMemo(() => [0, 70, 100].flatMap((equityFundingPct) => {
    const result = runDcf(dcfBase, { ...dcfForm, equityFundingPct: String(equityFundingPct) }, dcfOverrides);
    const debtRate = Number(dcfForm.preTaxDebtPct) / 100;
    const minCashPctRevenue = Number(dcfForm.minCashPctRevenue) / 100;
    if (result.validationErrors.length || !Number.isFinite(debtRate) || debtRate < 0 || debtRate > 1
      || !Number.isFinite(minCashPctRevenue) || minCashPctRevenue < 0 || minCashPctRevenue > 1
      || result.rows.some((row) => !Number.isFinite(row.fcff) || !Number.isFinite(row.revenue))) return [];
    const refinanceCases = equityFundingPct === 100 ? [null] : [0, 50, 100];
    return refinanceCases.map((refinancePct) => {
      const financing = simulateFinancing({
        projection: result.rows.map((row) => ({ year: row.year, revenueB: row.revenue, fcffB: row.fcff })),
        initialCashB: dcfBase.cashB,
        minCashPctRevenue,
        equityFundingPct: equityFundingPct / 100,
        debtTermYears: financingDebtTermYears,
        refinancePct: (refinancePct ?? 0) / 100,
        debtRate,
        equityIssuePriceBase: dcfBase.price,
        costEquity: result.costEquity,
      });
      const adjustedEquityValue = result.equityValue + financing.presentValueNetDebtFlowsB;
      const valuePerShare = Number.isFinite(adjustedEquityValue) && dcfBase.sharesB + financing.totalNewSharesB > 0
        ? adjustedEquityValue / (dcfBase.sharesB + financing.totalNewSharesB)
        : null;
      return { key: `${equityFundingPct}-${refinancePct ?? 'na'}`, equityFundingPct, refinancePct, result, financing, valuePerShare };
    });
  }), [dcfBase, dcfForm, dcfOverrides, financingDebtTermYears]);
  const selectedFinancingCase = financingScenarios.find((scenario) => scenario.key === '70-50');
  const summaryInputs: SummaryInputs = {
    price: values.price,
    dcf: {
      perShare: selectedFinancingCase?.valuePerShare ?? scenarioCashFlow.weighted, low: dcfLow, high: dcfHigh, terminalShare: dcfRun.terminalShare, impliedExitMultiple: dcfRun.impliedExitMultiple,
      evToFcf: dcfRun.evToFcf, stableRocPct: dcfRun.rocS * 100, reliability, baseCaseValue: selectedFinancingCase?.valuePerShare ?? dcfRun.perShare, runwayYears: dcfRun.runwayYears,
      capitalRaisedB: dcfRun.capitalRaised, dilutionPct: dcfRun.dilutionPct, breakevenYear: dcfRun.breakevenYear, horizon: dcfRun.N,
      reportedFcfB: qData?.profile?.freeCashFlowB ?? null, cashB: form.cashB.trim() === '' ? null : num(form.cashB),
    },
    currentEvRevenue: values.currentEVRevenue,
    company: {
      cls: companyClass, label: classInfo[companyClass].label, framework: classInfo[companyClass].framework, reasons: classification.reasons, auto: classOverride === 'auto',
      confidence: classOverride === 'auto' && archetype.primary.confidence === 'Low' ? 'Low' : classConfidence,
      archetype: primaryArchetype,
      archetypeLabel: archetypeGuide.label,
      support: specialKind
        ? specialKind === 'equity' ? archetypeGuide.support
          : specialKind === 'pipeline' || specialKind === 'resource' ? 'partial' : 'full'
        : archetypeGuide.support,
      method: specialKind ? `${KIND_LABEL[specialKind]}. ${archetypeGuide.method}` : archetypeGuide.method,
      cautions: archetypeGuide.cautions,
      drivers: archetypeGuide.drivers,
      tags: archetype.tags.map((t) => ({ label: GUIDES[t.archetype].label, confidence: t.confidence, reason: t.reason })),
    },
    dataQuality,
    special: specialResult,
    marketMultipleWeighted: weightedValue,
    peerEvRevenue: market && market.summary.evRevenue.count >= 3 ? market.summary.evRevenue : null,
    sotp: sotp ? { perShare: sotp.perShare, reconciled: sotpReconciled, count: segInputs.length, geographic: !!segReport?.geographic } : null,
    impliedMargin,
    targetMarginPct: numOrNaN(dcfForm.marginTargetPct),
    onCompanyOverride: setClassOverride,
    safety: { earningsGrowthValue: safetyRun.earningsGrowthValue, earningsBookCeiling: safetyRun.earningsBookCeiling, marginOfSafety: safetyRun.mos, priceToBook: safetyRun.pb },
    revenueMultipleBase: values.presentValue,
    revenueMultipleWeighted: weightedValue,
    revenueMultipleBear: scenarios.bear.presentValue,
    revenueMultipleBull: scenarios.bull.presentValue,
    priceImpliedGrowthPct: values.impliedGrowth,
    history: qData?.profile ? { revenueCagr5yPct: crashAdjustedRevenueGrowth(qData.profile.revenueHistory)?.growthPct ?? qData.profile.revenueCagr5yPct, revenueGrowthYears: (() => { const a = crashAdjustedRevenueGrowth(qData.profile.revenueHistory); return a ? a.latestFY - a.peakFY : 5; })(), roicAvgPct: qData.profile.roicAvgPct, operatingMarginPct: qData.profile.operatingMarginPct, notes: [...(specialKind === 'resource' ? qData.profile.notes.filter((note) => !/^(Operating margins exclude|Average revenue ÷ invested capital is descriptive only|Dividend record counts the)/.test(note)) : qData.profile.notes), ...(Math.abs(otherClaimsB) >= 0.01 ? [claimsOf(qData.profile).note] : [])] } : null,
    startingGrowthPct: values.growth * 100,
    exitMultiple: values.exitMultiple,
    exitEvEbit: values.exitEvEbit, currentEvEbit: values.currentEvEbit, exitMarginPct: values.exitMarginFrac * 100,
    provenance: { loaded: hasQuote, symbol: qData?.symbol ?? requestedSymbol ?? undefined, name: qData?.name ?? identityName ?? undefined, retrievedAt: qData?.retrievedAt ? String(qData.retrievedAt) : undefined },
    marginRead: qData?.profile ? readMargins(qData.profile) : null,
    acquisitions: qData?.profile ? readAcquisitions(qData.profile) : null,
    salesToCapital: { used: num(dcfForm.salesToCapital), target: dcfForm.salesToCapitalTarget.trim() === '' ? null : numOrNaN(dcfForm.salesToCapitalTarget), history: s2cWindows ?? (qData?.profile?.salesToCapitalHistory ?? []).map((h) => h.value), exAcquisitions: s2cWindows ? null : qData?.profile?.salesToCapitalExAcquisitions ?? null, averageCapitalFallback: !s2cWindows && !!qData?.profile?.notes.some((note) => note.startsWith('Sales-to-capital uses revenue ÷ invested capital')) },
    segmentDriver,
    peerMarginPct: market && market.summary.operatingMarginPct.count >= 3 ? { median: market.summary.operatingMarginPct.median, p75: market.summary.operatingMarginPct.p75 } : null,
    histMaxMarginPct: qData?.profile?.operatingMarginHistory?.length ? Math.max(...qData.profile.operatingMarginHistory.map((m) => m.value)) : null,
    priceImpliedExitMultiple: values.impliedExitMultiple,
    missingInputs: missingDcfInputs,
  };
  const summaryResult = buildSummary(summaryInputs);
  // Version 2 decision layer: quality and deterioration checks on top of the valuation-only call (version 1).
  const quality = useMemo(() => (qData?.profile ? assessQuality({
    profile: qData.profile, kind: specialKind, waccPct: dcfRun.wacc * 100, costEquityPct: dcfRun.costEquity * 100,
    netDebtB: num(form.debtB) - num(form.cashB), revenueB: num(form.revenueB), oneOffYear: !!readOneOff(qData.profile),
    cashB: num(form.cashB), marketCapB: num(form.price) * num(form.sharesB),
  }) : null), [qData, specialKind, dcfRun.wacc, dcfRun.costEquity, form.debtB, form.cashB, form.revenueB, form.price, form.sharesB]);
  // R20: earnings-quality checks (Financial Intelligence). Shown and recorded; never part of the value or the call.
  const earnings = useMemo(() => earningsQuality(qData?.profile?.qualityHistory, !!specialKind), [qData, specialKind]);
  // R20: price trend and the latest earnings reaction, recorded for the forward test's secondary tests only.
  const signals = market && market.symbol === requestedSymbol ? market.signals ?? null : null;
  // Peer mismatch: revenue multiple vs what peers' pricing implies for this margin and growth (operating companies).
  const mismatch = useMemo(() => (!specialKind && market && market.symbol === requestedSymbol ? peerMismatch(modelPeers(market), {
    marginPct: numOrNaN(dcfForm.marginTargetPct), growthPct: (qData?.profile ? crashAdjustedRevenueGrowth(qData.profile.revenueHistory)?.growthPct ?? qData.profile.revenueCagr5yPct : null) ?? num(form.growthPct), evRevenue: values.currentEVRevenue,
  }) : null), [specialKind, market, requestedSymbol, dcfForm.marginTargetPct, qData, form.growthPct, values.currentEVRevenue]);
  // Return layer: expected yearly return if the price moves to the base value, against the market's expected return.
  const expReturn = expectedReturn({ value: summaryResult.base, price: values.price, costEquityPct: dcfRun.costEquity * 100, riskFreePct: dcfRun.rf * 100, erpPct: num(dcfForm.erpPct) });
  const callV1 = modelCall(summaryInputs);
  const currentCorporateFlag = requestedSymbol ? corporateFlags[requestedSymbol] : undefined;
  const insufficientMarginHistory = !!requestedSymbol && !!qData?.profile
    && qData.profile.operatingMarginHistory.length < 3;
  const ungatedCall = decisionCall(callV1, quality, values.price, !!currentCorporateFlag?.active, insufficientMarginHistory);
  const s2cMissingExplanation = (() => {
    if (!missingDcfInputs.includes('sales-to-capital')) return null;
    const history = qData?.profile?.operatingHistory ?? [];
    const firstFy = history[0]?.fy;
    const lastFy = history.at(-1)?.fy;
    const missingSeries = [
      history.some((row) => row.capexB == null) ? 'capital spending' : null,
      history.some((row) => row.dnaB == null) ? 'depreciation and amortization' : null,
      history.some((row) => row.nwcB == null) ? 'non-cash working capital' : null,
    ].filter((value): value is string => value !== null);
    const years = firstFy != null && lastFy != null
      ? `${history.length} standalone fiscal years (FY${firstFy}–FY${lastFy})`
      : 'the available filing history';
    const gaps = missingSeries.length
      ? ` Required operating reinvestment data are incomplete: ${missingSeries.join(', ')}.`
      : history.length < 4
        ? ' A comparable four-year history is not available to measure the three-year revenue and reinvestment change.'
        : '';
    return `Sales-to-capital is a calculated input, not a reported line item. The SEC profile contains ${years}.${gaps} Average revenue ÷ invested capital is not a valid substitute for incremental reinvestment. No default is used; enter an explicit assumption below or treat the DCF as unavailable.`;
  })();
  const inputErrors = specialKind
    ? (specialResult?.ok ? [] : specialResult?.missing ?? ['Specialist model is unavailable.'])
    : missingDcfInputs.length
      ? [s2cMissingExplanation ?? `Cash-flow inputs are missing: ${missingDcfInputs.join(', ')}. No default is used.`]
      : dcfRun.validationErrors;
  const absoluteCall = inputErrors.length
    ? {...ungatedCall, action:'No call' as const, lean:'inputs missing or invalid', why:inputErrors.join(' '), tone:'mid' as const, buyBelow:NaN, sellAbove:NaN, changed:'Model input validation failed'}
    : needsFundingReview && selectedFinancingCase?.valuePerShare != null
      ? {...ungatedCall, why:`${ungatedCall.why} This is a provisional financing-aware call using the 70% equity / 30% debt case with 50% refinancing; the financing alternatives are shown alongside it.`, changed:'Financing-aware provisional call'}
      : ungatedCall;
  // ---- One formula per industry and one call ----
  // Version 5.20: with no financial data the profit stage is unknown, so no formula is named (CBRS was headed
  // "Mature company" with no revenue in the filings).
  const unclassifiable = archetype.stageKnown === false && classOverride === 'auto' && !(num(form.revenueB) > 0);
  const industry = unclassifiable ? null : industryOf(primaryArchetype, {
    specialKind, cyclical: proposals.find((pr) => pr.key === 'marginTarget')?.method === 'cyclical', growth: companyClass === 'growth' || companyClass === 'preprofit',
  });
  const formulaBlocked = !hasQuote || dataQuality.grade === 'D' || !industry || (!specialKind && dcfRun.validationErrors.length > 0);
  const formulaValue = formulaBlocked || !Number.isFinite(summaryResult.base) ? null : summaryResult.base;
  const formulaCall = simpleCall(formulaValue, values.price);
  // R18: 12-month price target and a rating relative to the coverage universe (the latest completed scan, Large cap
  // first). Past-date valuations never use a coverage universe built later; they keep the absolute rule.
  const costEquityForTarget = specialKind && Number.isFinite(numOrNaN(specialValues.costEquityPct ?? '')) ? numOrNaN(specialValues.costEquityPct ?? '') : dcfRun.costEquity * 100;
  // The latest fiscal year's dividend per share; a company that stopped paying has none.
  const dividendPerShare = (() => {
    const d = profileData?.financials?.dpsHistory?.at(-1);
    const lastFy = profileData?.revenueHistory?.at(-1)?.fy;
    return d && (lastFy == null || d.fy >= lastFy) ? d.value : 0;
  })();
  const target = priceTarget(formulaValue, values.price, costEquityForTarget, dividendPerShare);
  const gate = buyGate(quality, { dataVerified: dataQuality.grade === 'A' || dataQuality.grade === 'B', insufficientMarginHistory, proposalPending: !!currentCorporateFlag?.active,
    cashFlowSupported: absoluteCall.lean !== 'speculative' && (specialKind ? true : Number.isFinite(selectedFinancingCase?.valuePerShare ?? dcfRun.perShare) && (selectedFinancingCase?.valuePerShare ?? dcfRun.perShare) > 0) });
  const coverage: Coverage | null = useMemo(() => {
    // Never during a scan or a backtest: scan rows are rated against their own scan when it is complete.
    if (asOfDate || scan.running || bt.running) return null;
    for (const band of ['large', 'all', 'small'] as ScanBand[]) {
      const sc = savedScans[band];
      if (!sc || !sc.finishedAt || sc.running || sc.modelRevision !== SCANNER_MODEL_REVISION || sc.idx < sc.jobs.length || (sc.universeCount != null && sc.rows.length !== sc.universeCount)) continue;
      const c = coverageThresholds(sc.rows.filter((r) => !r.error).map((r) => ({ ticker: r.ticker, expectedReturnPct: r.expectedReturnPct, costEquityPct: r.costEquityPct, rated: r.rated, eligibleBuy: r.eligibleBuy })),
        `${band === 'large' ? 'Large cap' : band === 'all' ? 'All U.S. market' : 'Small cap'} scan of ${sc.finishedAt.slice(0, 10)}`);
      if (c) return c;
    }
    return null;
  }, [asOfDate, savedScans, scan.running, bt.running]);
  const rated = absoluteCall.action !== 'No call' && target != null;
  const callV2 = (() => {
    if (!rated || !target) return absoluteCall;
    const e = target.expectedReturnPct;
    const x = target.excessReturnPct;
    const head = `12-month price target $${target.target.toFixed(2)} (value rolled forward at the ${costEquityForTarget.toFixed(1)}% cost of equity${target.dividend > 0 ? `, less a $${target.dividend.toFixed(2)} dividend` : ''}); expected total return ${e >= 0 ? '+' : ''}${e.toFixed(1)}%, ${x >= 0 ? '+' : ''}${x.toFixed(1)} points against the cost of equity.`;
    if (!coverage) return { ...absoluteCall, why: `${absoluteCall.why} ${head} ${asOfDate ? 'Past-date valuation: rated with the absolute rule, since a coverage universe from today would bring in later knowledge.' : 'No coverage universe yet: ratings relative to the market need a completed scan, so the absolute rule (Buy below the buy level) applies.'}` };
    const action = relativeRating({ expectedReturnPct: e, costEquityPct: costEquityForTarget, rated: true, eligibleBuy: gate.eligible }, coverage);
    const prices = ratingPrices(target, coverage);
    const position = x >= coverage.buyAbovePct ? 'in the top 30%' : x <= coverage.sellBelowPct ? 'in the bottom 15%' : 'in the middle';
    const fmtPts = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
    const why = `${head} On return above the cost of equity that ranks ${position} of the ${coverage.n} companies in the ${coverage.label} (Buy from ${fmtPts(coverage.buyAbovePct)} points, Sell at or below ${fmtPts(coverage.sellBelowPct)}).${action === 'Hold' && x >= coverage.buyAbovePct && gate.reason ? ` Not a Buy: ${gate.reason}.` : ''}`;
    return { ...absoluteCall, action, why, lean: action === 'Hold' && x >= coverage.buyAbovePct ? gate.reason : null,
      tone: action === 'Buy' ? 'good' as const : action === 'Sell' ? 'bad' as const : 'mid' as const, buyBelow: prices.buyBelow, sellAbove: prices.sellAbove,
      changed: action !== absoluteCall.action ? 'Rated against coverage' : absoluteCall.changed };
  })();
  useEffect(() => {
    const ticker = trackedSnapshotRefreshRef.current;
    if (!ticker || requestedSymbol !== ticker || quoteSettledSymbol !== ticker || marketStatus !== 'ready' || market?.symbol !== ticker || formulaValue == null || formulaValue <= 0) return;
    const timer = window.setTimeout(() => {
      const capturedAt = new Date().toISOString();
      setTrackedStocks((previous) => previous.map((stock) => stock.ticker !== ticker ? stock : ({
        ...stock,
        valuationSnapshot: {
          capturedAt,
          valuePerShare: formulaValue,
          call: callV2.action,
          valueSignal: formulaCall,
          overallCall: callV2.action,
          modelKind: specialKind ? 'special' : 'operating-dcf',
          beta: Number(dcfForm.beta),
          riskFreePct: market.riskFree?.pct ?? Number(dcfForm.riskFreePct),
          riskFreeAsOf: market.riskFree?.asOf ?? null,
          erpPct: market.erp?.pct ?? Number(dcfForm.erpPct),
          erpAsOf: market.erp?.asOf ?? null,
          costEquityPct: dcfRun.costEquity * 100,
          dcfInputs: specialKind ? null : { base: dcfBase, form: dcfForm, overrides: dcfOverrides },
          specialInputs: specialKind ? {
            kind: specialKind,
            form: { ...emptySpecialForm(), [specialKind]: specialValues } as SpecialForm,
            base: { price: dcfBase.price, sharesB: dcfBase.sharesB, cashB: dcfBase.cashB, debtB: dcfBase.debtB },
          } : null,
        },
      })));
      trackedSnapshotRefreshRef.current = null;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [requestedSymbol, quoteSettledSymbol, marketStatus, market, formulaValue, formulaCall, callV2.action, dcfForm, dcfRun.costEquity, dcfBase, dcfOverrides, specialKind, specialValues]);
  const pctf = (v: number) => (Number.isFinite(v) ? `${(Math.round(v * 10) / 10).toFixed(1)}%` : '—');
  const SPECIAL_LABEL: Record<string, string> = { bookPerShare: 'Book value per share', roeNowPct: 'Return on equity today', roeLongPct: 'Long-run return on equity', costEquityPct: 'Required return', stableGrowthPct: 'Long-run growth', payoutPct: 'Payout', affoPerShare: 'AFFO per share', growthPct: 'Starting growth', peakSalesB: 'Peak sales ($bn)', probabilityPct: 'Probability of approval', yearsToLaunch: 'Years to launch', marginPct: 'Margin at peak', annualCashFlowB: 'Through-cycle cash flow', reserveLifeYears: 'Proved reserve life', annualDeclinePct: 'Annual cash-flow decline', standardizedMeasureB: 'SEC standardized measure (PV-10)' };
  const formulaInputs: { label: string; value: string }[] = specialKind
    ? Object.entries(specialValues).filter(([k, v]) => SPECIAL_LABEL[k] && v !== '').slice(0, 6).map(([k, v]) => ({ label: SPECIAL_LABEL[k], value: /Pct$/.test(k) ? pctf(Number(v)) : k === 'bookPerShare' || k === 'affoPerShare' ? `$${Number(v).toFixed(2)}` : v }))
    : [
        { label: qData?.sources?.some((source) => source.field === 'Revenue (TTM)') ? 'Revenue (TTM)' : 'Revenue', value: `$${num(form.revenueB).toFixed(1)}bn` },
        { label: 'Starting revenue growth', value: pctf(num(form.growthPct)) },
        { label: `Operating margin (FY ${qData?.profile?.operatingMarginHistory.at(-1)?.fy ?? 'latest'}): actual → target`, value: `${pctf(numOrNaN(dcfForm.marginNowPct))} → ${pctf(numOrNaN(dcfForm.marginTargetPct))}` },
        { label: 'Forecast years', value: String(dcfBase.years) },
        { label: 'Required return (cost of capital)', value: pctf(dcfRun.wacc * 100) },
        { label: 'Long-run growth', value: pctf(dcfRun.gs * 100) },
      ];
  const formulaWarnings = [
    ...(!specialKind ? dcfRun.validationErrors.filter((error) =>
      !(missingDcfInputs.length > 0 && error === 'Model did not produce a finite equity value.')
      && !(missingDcfInputs.includes('sales-to-capital') && error === 'Sales-to-capital ratios must be positive and finite.')) : []),
    ...(needsFundingReview ? ['The forecast requires outside capital. The displayed central value and call use a provisional 70% equity / 30% debt financing case with 50% refinancing; alternatives remain visible and the forecast is sensitive to financing assumptions.'] : []),
    ...(hasQuote && s2cMissingExplanation ? [s2cMissingExplanation] : []),
    ...(hasQuote && missingDcfInputs.some((input) => input !== 'sales-to-capital') ? [`Missing cash-flow inputs: ${missingDcfInputs.filter((input) => input !== 'sales-to-capital').join(', ')}. They were not found in the filings; enter them in the cash-flow valuation below. No default is used.`] : []),
    ...(hasQuote && dataQuality.grade === 'D' ? ['The filings do not give enough data to value this company reliably.'] : []),
    ...(hasQuote && !industry && !unclassifiable ? ['This kind of business is not covered by the industry formulas.'] : []),
    ...(specialResult && !specialResult.ok && specialResult.missing.length ? [`Missing inputs: ${specialResult.missing.join(', ')}. Add them in the valuation section below.`] : []),
    ...(qData?.profile?.notes ?? []),
    ...(formulaValue != null && values.price > 0 && (formulaValue / values.price > 3 || formulaValue / values.price < 1 / 3) ? [`The value is more than 3× away from the price. ${extremeGapReason(dataQuality.grade)}`] : []),
  ];
  const reportWarnings = [...new Set([
    ...warnings,
    ...(qData?.warnings ?? []).filter((w) => !(debtOptional && /^debt is unverified/i.test(w))),
    ...dataQuality.checks.filter((check) => check.status !== 'ok').map((check) => `${check.label}: ${check.detail}`),
    ...(quality?.checks ?? []).filter((check) => check.status === 'fail').map((check) => `${check.label}: ${check.detail}`),
    ...formulaWarnings,
    ...(segmentReconciliationWarning ? [segmentReconciliationWarning] : []),
  ])];
  const card = useMemo(() => scorecard(bt.rows), [bt.rows]);
  // Backtest: look up each ticker as of the date, wait for its data to settle, record the call, then fetch what
  // happened since. Each company goes through exactly the same steps as a normal lookup.
  const snapshotRef = useRef<Omit<BacktestRow, 'outcome' | 'error' | 'asOf'> & {
    asOf: string | null;
    priceImpliedGrowthPct: number | null;
    forecastAudit: ScanForecastAudit;
  }>(null as never);
  {
    const c = callV1;
    const etfIndustry = archetype.tags.find((t) => SECTOR_ETF[t.archetype])?.archetype;
    const growthProposal = proposals.find((proposal) => proposal.key === 'growth');
    const usedGrowthPct = values.growth * 100;
    const proposedGrowthPct = growthProposal ? Number(growthProposal.value) : Number.NaN;
    const dcfGrowthSource = growthProposal
      ? Number.isFinite(usedGrowthPct) && Number.isFinite(proposedGrowthPct) && Math.abs(usedGrowthPct - proposedGrowthPct) < 0.11
        ? `matches the ${growthProposal.source} proposal`
        : `differs from the current ${growthProposal.source} proposal`
      : 'no automatic proposal available';
    const forecastAudit: ScanForecastAudit = {
      source: near.label,
      detail: near.detail,
      dcfGrowthPct: Number.isFinite(usedGrowthPct) ? usedGrowthPct : null,
      dcfGrowthSource,
      dcfGrowthBasis: growthProposal?.basis ?? null,
      years: near.nearTerm?.source === 'consensus' && consensus.usable
        ? consensus.rows.map((row) => ({
          fiscalYear: `FY ${row.fiscalYearEnd.slice(0, 4)}`,
          growthPct: row.growthPct,
          revenueB: row.revenueB,
          revenueLowB: row.revenueLowB,
          revenueHighB: row.revenueHighB,
          analysts: row.analysts,
        }))
        : (near.nearTerm?.growth ?? []).map((growthPct, index) => ({
          fiscalYear: `Year ${index + 1}`,
          growthPct: growthPct * 100,
          revenueB: null,
          revenueLowB: null,
          revenueHighB: null,
          analysts: null,
        })),
    };
    snapshotRef.current = {
      predictionSnapshot: {
        id: bt.jobs[bt.idx]?.snapshotId ?? `${requestedSymbol ?? 'unknown'}@${asOfDate ?? 'unknown'}:${MODEL_RULE_VERSION}`,
        modelVersion: MODEL_RULE_VERSION,
        recordedAt: new Date().toISOString(),
        signalDate: asOfDate ?? '',
        signalPriceDate: qData?.priceSource?.asOf ?? null,
        signalPrice: values.price > 0 ? values.price : null,
        entryDate: qData?.entryDate ?? null,
        entryPrice: qData?.entryPrice ?? null,
        informationCutoffExclusive: asOfDate ?? '',
        dataRetrievedAt: qData?.retrievedAt ?? null,
        financialInputs: {
          revenueB: Number.isFinite(num(form.revenueB)) ? num(form.revenueB) : null,
          sharesB: Number.isFinite(num(form.sharesB)) ? num(form.sharesB) : null,
          cashB: Number.isFinite(num(form.cashB)) ? num(form.cashB) : null,
          debtB: Number.isFinite(num(form.debtB)) ? num(form.debtB) : null,
        },
        sources: (qData?.sources ?? []).map((source) => ({
          field: source.field, periodEnd: source.periodEnd, filed: source.filed, form: source.form, provider: source.provider,
        })),
        valuationCall: formulaCall,
        qualityAdjustedCall: callV2.action,
        valuePerShare: formulaValue,
        assumptions: !specialKind ? {
          growthPct: Number.isFinite(values.growth * 100) ? values.growth * 100 : null,
          marginNowPct: Number.isFinite(numOrNaN(dcfForm.marginNowPct)) ? numOrNaN(dcfForm.marginNowPct) : null,
          marginTargetPct: Number.isFinite(numOrNaN(dcfForm.marginTargetPct)) ? numOrNaN(dcfForm.marginTargetPct) : null,
          salesToCapital: Number.isFinite(numOrNaN(dcfForm.salesToCapital)) ? numOrNaN(dcfForm.salesToCapital) : null,
          salesToCapitalTarget: Number.isFinite(dcfForm.salesToCapitalTarget.trim() === '' ? numOrNaN(dcfForm.salesToCapital) : numOrNaN(dcfForm.salesToCapitalTarget))
            ? (dcfForm.salesToCapitalTarget.trim() === '' ? numOrNaN(dcfForm.salesToCapital) : numOrNaN(dcfForm.salesToCapitalTarget))
            : null,
          forecastYears: Number.isFinite(dcfBase.years) ? dcfBase.years : null,
          waccPct: Number.isFinite(dcfRun.wacc * 100) ? dcfRun.wacc * 100 : null,
          stableGrowthPct: Number.isFinite(dcfRun.gs * 100) ? dcfRun.gs * 100 : null,
        } : undefined,
      },
      symbol: requestedSymbol ?? '', asOf: asOfDate, name: qData?.name ?? requestedSymbol ?? '', businessType: archetypeGuide.label, forecastSource: specialKind ? null : near.label,
      forecastAudit,
      priceImpliedGrowthPct: Number.isFinite(values.impliedGrowth) ? values.impliedGrowth : null,
      peerSource: market && market.symbol === requestedSymbol ? (market.peerSource === 'manual' ? 'Your peers' : market.peerSource === 'industry' ? 'Industry' : 'None') : null,
      impliedErpPct: impliedErp, erpPct: Number.isFinite(numOrNaN(dcfForm.erpPct)) ? numOrNaN(dcfForm.erpPct) : null,
      priceTarget: target ? target.target : null, expectedReturnPct: target ? target.expectedReturnPct : null, rated, eligibleBuy: gate.eligible,
      archetype: SECTOR_ETF[primaryArchetype] ? primaryArchetype : etfIndustry ?? primaryArchetype,
      // The call recorded is the industry formula's: undervalued = Buy, overvalued = Sell.
      call: formulaCall === 'Undervalued' ? 'Buy' : formulaCall === 'Overvalued' ? 'Sell' : formulaCall === 'Fairly valued' ? 'Hold' : 'No call', lean: null, call2: callV2.action, lean2: callV2.lean, changed: callV2.changed,
      quality: quality?.summary ?? null, qualityPass: quality ? quality.pass : null, deteriorating: quality ? quality.deteriorating : null,
      checks: quality ? Object.fromEntries(quality.checks.map((c) => [c.key, c.status])) : null,
      marginMethod: proposals.find((pr) => pr.key === 'marginTarget')?.method ?? null,
      industry, klass: primaryArchetype, startMarginPct: Number.isFinite(numOrNaN(dcfForm.marginNowPct)) ? numOrNaN(dcfForm.marginNowPct) : null,
      gap: formulaValue != null && formulaValue > 0 && values.price > 0 ? formulaValue / values.price - 1 : null,
      mismatch: mismatch ? mismatch.score : null, mismatchReliable: mismatch ? mismatch.reliable : null,
      expExcess: expReturn ? expReturn.excessPct : null,
      // Version 5.16: the range of outcomes, to test later whether it says anything about returns.
      // Recorded only when the deferred run has caught up with the current inputs.
      ...(() => { const fresh = monteCarlo && !specialKind && mcBase === dcfBase && mcForm === dcfForm && mcOverrides === dcfOverrides && mcSpreadsDeferred === mcSpreads;
        return { mcP10: fresh ? monteCarlo!.p10 : null, mcP50: fresh ? monteCarlo!.p50 : null, mcP90: fresh ? monteCarlo!.p90 : null, mcProbAbovePrice: fresh ? monteCarlo!.probAbovePrice : null }; })(),
      // The valuation's own forecast for the end of the holding period, to check against what was later reported.
      baseRevB: num(form.revenueB) > 0 ? num(form.revenueB) : null, baseMarginPct: qData?.profile?.operatingMarginPct ?? null,
      fcRevB: !specialKind && dcfRun.rows.length ? dcfRun.rows[Math.min(bt.horizon, dcfRun.rows.length) - 1].revenue : null,
      fcMarginPct: !specialKind && dcfRun.rows.length ? dcfRun.rows[Math.min(bt.horizon, dcfRun.rows.length) - 1].margin * 100 : null,
      fcBy: !specialKind && dcfRun.rows.length ? Object.fromEntries(HORIZONS.map((h) => { const r = dcfRun.rows[Math.min(h, dcfRun.rows.length) - 1]; return [String(h), h <= dcfRun.rows.length ? { revB: r.revenue, marginPct: r.margin * 100 } : null]; })) : undefined,
      // R18: the cost of equity behind the value and the price target (the dedicated model's own for banks and REITs).
      costEquityPct: costEquityForTarget, marketPct: dcfRun.rf * 100 + num(dcfForm.erpPct), riskFreePct: dcfRun.rf * 100,
      // Simple alternatives, measured the same day.
      earningsYield: (() => { const ni = qData?.profile?.financials?.netIncomeCommonB?.at(-1)?.value; const mc = values.price * num(form.sharesB); return ni != null && mc > 0 ? (ni / mc) * 100 : null; })(),
      ebitYield: (() => { const ebit = num(form.revenueB) * ((qData?.profile?.operatingMarginPct ?? Number.NaN) / 100); const ev = values.price * num(form.sharesB) + num(form.debtB) - num(form.cashB); return !specialKind && Number.isFinite(ebit) && ev > 0 ? (ebit / ev) * 100 : null; })(),
      roic: !specialKind ? qData?.profile?.roicAvgPct ?? null : null,
      // R20: recorded for the forward test's secondary tests (never part of the value or the call).
      return12mPct: signals?.return12mPct ?? null, earningsFiled: signals?.earnings?.filed ?? null, earningsZ: signals?.earnings?.z ?? null,
      earningsDaysAgo: signals?.earnings?.daysAgo ?? null,
      // Null when no check could run, so an unchecked company never counts as a clean one.
      accountingFlags: earnings && earnings.checked ? earnings.flags.length : null, accountingFlagKeys: earnings && earnings.checked ? earnings.flags.map((f) => f.key).join(',') : null,
      confidence: summaryResult.overall ?? null, priceThen: values.price > 0 ? values.price : null,
      base: formulaValue, cashFlowValue: specialResult ? (Number.isFinite(specialResult.base) ? specialResult.base : null) : Number.isFinite(dcfRun.perShare) ? dcfRun.perShare : null,
      buyBelow: Number.isFinite(callV2.buyBelow) ? callV2.buyBelow : null, sellAbove: Number.isFinite(callV2.sellAbove) ? callV2.sellAbove : null,
      odds: null, dataGrade: dataQuality.grade,
      valuationAssumptions: specialKind ? undefined : {
        growthPct: Number.isFinite(values.growth * 100) ? values.growth * 100 : null,
        marginNowPct: Number.isFinite(numOrNaN(dcfForm.marginNowPct)) ? numOrNaN(dcfForm.marginNowPct) : null,
        marginTargetPct: Number.isFinite(numOrNaN(dcfForm.marginTargetPct)) ? numOrNaN(dcfForm.marginTargetPct) : null,
        salesToCapital: Number.isFinite(numOrNaN(dcfForm.salesToCapital)) ? numOrNaN(dcfForm.salesToCapital) : null,
        salesToCapitalTarget: Number.isFinite(dcfForm.salesToCapitalTarget.trim() === '' ? numOrNaN(dcfForm.salesToCapital) : numOrNaN(dcfForm.salesToCapitalTarget))
          ? (dcfForm.salesToCapitalTarget.trim() === '' ? numOrNaN(dcfForm.salesToCapital) : numOrNaN(dcfForm.salesToCapitalTarget))
          : null,
        forecastYears: Number.isFinite(dcfBase.years) ? dcfBase.years : null,
        waccPct: Number.isFinite(dcfRun.wacc * 100) ? dcfRun.wacc * 100 : null,
        stableGrowthPct: Number.isFinite(dcfRun.gs * 100) ? dcfRun.gs * 100 : null,
      },
     valuationIssues: valuationIssues({ loaded: hasQuote, grade: dataQuality.grade, checks: dataQuality.checks, industry, specialKind, special: specialResult, value: formulaValue, modelValue: specialKind ? specialResult?.base : dcfRun.perShare, price: values.price, missingDcfInputs, modelErrors: specialKind ? [] : [...dcfRun.validationErrors, ...(needsFundingReview ? ['Funding commitments require review.'] : [])] }),
    };
  }
  const btJob = bt.running ? bt.jobs[bt.idx] ?? null : null;
  const btCurrent = btJob?.symbol ?? null;
  const btDate = btJob?.date ?? '';
  // Settled only once this lookup's own request has finished (success or failure), so a retry never re-reads the
  // previous attempt's error.
  const btSettled = !!btCurrent && requestedSymbol === btCurrent && asOfDate === btDate && !quote.isFetching && quoteSettledSymbol === btCurrent
    && (quote.isError || (marketStatus !== 'loading' && (marketStatus === 'unavailable' || market?.symbol === btCurrent)));
  const btKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!btSettled || !btCurrent) return;
    const key = `${btCurrent}@${btDate}#${bt.idx}.${bt.attempt}`;
    if (btKeyRef.current === key) return;
    btKeyRef.current = key;
    const timer = setTimeout(async () => {
      const snap = snapshotRef.current;
      const row: BacktestRow = snap.symbol === btCurrent && snap.asOf === btDate
        ? { ...snap, asOf: btDate, outcome: null, error: quote.isError ? `Lookup failed: ${lookupError ?? 'no response'}` : null }
        : { symbol: btCurrent, asOf: btDate, name: btCurrent, businessType: '', archetype: '', call: 'No call', lean: null, call2: 'No call', lean2: null, changed: null, quality: null, qualityPass: null, deteriorating: null, gap: null, mismatch: null, mismatchReliable: null, expExcess: null, baseRevB: null, baseMarginPct: null, fcRevB: null, fcMarginPct: null, confidence: null, priceThen: null, base: null, cashFlowValue: null, buyBelow: null, sellAbove: null, odds: null, dataGrade: 'D', outcome: null, error: 'Lookup did not complete' };
      const snapshotSavedEarly = !quote.isError && row.predictionSnapshot
        ? savePredictionSnapshot(row.predictionSnapshot)
        : false;
      // Every valuation is scored over 1, 3 and 5 years: the same valuation, three holding periods.
      const etf = SECTOR_ETF[row.archetype as keyof typeof SECTOR_ETF];
      row.outcomes = {};
      row.realizedBy = {};
      for (const h of HORIZONS) {
        try {
          const entryDate = row.predictionSnapshot?.entryDate;
          if (!entryDate) throw new Error('No next trading session is available for a tradable entry.');
          row.outcomes[String(h)] = await customFetch<BacktestOutcome>(`/api/backtest/outcome?symbol=${encodeURIComponent(btCurrent)}&asOf=${btDate}&entryDate=${entryDate}&years=${h}${etf ? `&sector=${etf}` : ''}`);
        } catch (err) {
          row.outcomes[String(h)] = null;
          if (h === bt.horizon) row.error = row.error ?? ((err as { data?: { error?: string } })?.data?.error ?? 'Returns unavailable');
        }
        // What the fundamentals turned out to be (optional: a missing report does not fail the row).
        if (row.fcBy?.[String(h)]) {
          try { row.realizedBy[String(h)] = await customFetch<NonNullable<BacktestRow['realized']>>(`/api/backtest/fundamentals?symbol=${encodeURIComponent(btCurrent)}&asOf=${btDate}&years=${h}`); } catch { row.realizedBy[String(h)] = null; }
        }
      }
      row.outcome = row.outcomes[String(bt.horizon)] ?? null;
      row.realized = row.realizedBy[String(bt.horizon)] ?? null;
      setBt((prev) => {
        const cur = prev.jobs[prev.idx];
        if (!prev.running || !cur || cur.symbol !== btCurrent || cur.date !== btDate) return prev;
        const entryPending = row.error?.includes('The next trading session has not closed yet') ?? false;
        const failed = !entryPending && (!row.outcome || /^Lookup failed|did not complete/.test(row.error ?? ''));
        // A failed lookup is usually a data source refusing requests for a while (rate limits) or the server
        // restarting: wait and retry it twice before moving on, rather than recording a gap.
        if (failed && prev.attempt < 2) {
          const wait = 20000 * (prev.attempt + 1);
          setTimeout(() => lookupSymbol(cur.symbol, cur.date), wait);
          return { ...prev, attempt: prev.attempt + 1, note: `Retrying ${cur.symbol} as of ${cur.date} in ${wait / 1000} seconds (${row.error ?? 'no data'}).` };
        }
        if (row.predictionSnapshot) savePredictionSnapshot(row.predictionSnapshot);
        const rows = [...prev.rows.filter((r) => !(r.symbol === btCurrent && r.asOf === btDate)), row];
        const streak = failed ? prev.streak + 1 : 0;
        const next = prev.idx + 1;
        const snapshotNote = snapshotSavedEarly ? null : 'Could not save this prediction snapshot in browser storage. Download the results before leaving this page.';
        // Many failures in a row mean the data source is blocking requests: pause instead of filling the run with gaps.
        if (streak >= 5) return { ...prev, rows, idx: next, attempt: 0, streak, running: false, note: `Paused after ${streak} failed lookups in a row (last: ${row.error ?? 'no data'}). The data sources are probably limiting requests or the server restarted. Wait 10–15 minutes, then press Resume.` };
        if (next >= prev.jobs.length) return { ...prev, rows, idx: next, attempt: 0, streak, running: false, note: snapshotNote };
        setTimeout(() => lookupSymbol(prev.jobs[next].symbol, prev.jobs[next].date), 0);
        return { ...prev, rows, idx: next, attempt: 0, streak, note: snapshotNote };
      });
    }, 900);
    return () => { clearTimeout(timer); btKeyRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [btSettled, btCurrent, bt.idx, btDate, bt.attempt]);
  const runBacktest = (jobs: BacktestJob[], horizon: number, pit: PitReport | null = null) => {
    if (!jobs.length) return;
    if (scan.running) { setBt((prev) => ({ ...prev, note: 'A scan is running. Start the backtest once it finishes or is stopped.' })); return; }
    btKeyRef.current = null;
    setBtPit(pit); savePit(pit);
    const runId = globalThis.crypto.randomUUID();
    const identifiedJobs = jobs.map((job) => ({ ...job, snapshotId: `${runId}:${job.symbol}@${job.date}` }));
    setBt({ running: true, jobs: identifiedJobs, idx: 0, horizon, rows: [], attempt: 0, streak: 0, note: null });
    lookupSymbol(identifiedJobs[0].symbol, identifiedJobs[0].date);
  };
  const resumeBacktest = () => {
    if (bt.idx >= bt.jobs.length) return;
    btKeyRef.current = null;
    setBt((prev) => ({ ...prev, running: true, attempt: 0, streak: 0, note: null }));
    lookupSymbol(bt.jobs[bt.idx].symbol, bt.jobs[bt.idx].date);
  };

  return (
    <div className="dashboard-shell">

      <header className="topbar" data-testid="topbar">
        <div className="topbar-inner">
          <div className="topbar-brand-nav">
            <img className="h-7 w-8 object-contain" src="/hidden-decimal-mark.svg" alt="" aria-hidden="true" data-testid="brand-mark" />
            <div className="text-[15px] font-semibold tracking-[-0.01em]">Hidden Decimal</div>
            <nav className="topbar-tabs flex rounded-md border border-[hsl(var(--card-border))] p-0.5 text-xs" data-report-exclude data-testid="view-tabs" aria-label="Main sections">
              {(['valuation', 'scanner', 'tracker', 'backtest', 'forward', 'economic', 'quality'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} data-testid={`tab-${v}`}
                  className={`flex-none whitespace-nowrap rounded px-2 py-1 font-semibold ${view === v ? 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'}`}>
                  {v === 'valuation' ? 'Value a stock' : v === 'scanner' ? <>Scanner{scan.running && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[hsl(38_80%_50%)] align-middle" />}</> : v === 'tracker' ? `Tracked${trackedStocks.length ? ` (${trackedStocks.length})` : ''}` : v === 'forward' ? 'Forward test' : v === 'economic' ? 'Macro' : v === 'quality' ? 'Quality' : <>Backtest{bt.running && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[hsl(38_80%_50%)] align-middle" />}</>}
                </button>
              ))}
            </nav>
          </div>
          <div className="topbar-controls flex w-full items-center gap-2 md:w-auto">
            <form onSubmit={handleLookup} className={`${view !== 'valuation' ? 'hidden' : 'flex'} flex-1 gap-2 md:w-[300px] md:flex-none`} data-testid="form-ticker-lookup">
              <div className="relative flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
                <input
                  id="ticker-lookup"
                  className="field-input ticker-search-input h-9 py-0 uppercase"
                  data-testid="input-ticker-lookup"
                  value={lookupInput}
                  onChange={(event) => setLookupInput(event.target.value)}
                  maxLength={10}
                  placeholder="Ticker, e.g. MSFT"
                  aria-label="Ticker symbol"
                />
              </div>
              <button className="flex h-9 items-center gap-2 rounded-md bg-[hsl(var(--primary))] px-3.5 text-sm font-semibold text-[hsl(var(--primary-foreground))] hover:opacity-90 disabled:cursor-wait disabled:opacity-60" type="submit" disabled={quote.isFetching} data-testid="button-submit-lookup">
                {quote.isFetching ? <LoaderCircle size={14} className="animate-spin" /> : <Search size={14} />}
                Look up
              </button>
            </form>
            <ReportDownloadButton ticker={view !== 'valuation' ? undefined : requestedSymbol ?? undefined}
              waitingFor={view === 'valuation' && requestedSymbol && (quote.isFetching || marketStatus === 'loading' || (marketStatus !== 'unavailable' && market?.symbol !== requestedSymbol)) ? 'Loading market data…' : null}
              provenance={view === 'scanner' ? "Scan of today's valuations; candidates to review, not recommendations" : view === 'backtest' ? 'Backtest of the valuation model on past dates, using only filings and prices available at each date' : view === 'tracker' ? 'Tracked stocks with price performance since they were added' : view === 'forward' ? 'Forward test: calls recorded before their outcomes, scored a year later against the S&P 500' : (sourceCount > 0 ? qData?.sources?.some((source) => source.provider === 'yahoo') ? `Yahoo Finance backup figures for ${qData?.symbol ?? requestedSymbol}; SEC filing data unavailable` : `Figures for ${qData?.symbol ?? requestedSymbol} loaded from public filings` : requestedSymbol ? `${requestedSymbol} identified; filing fundamentals incomplete, so no valuation is shown` : 'Figures entered manually, not loaded from company filings')} />
          </div>
        </div>
      </header>

      <main className="dashboard-main">
        <div style={view === 'scanner' ? undefined : { display: 'none' }} data-testid="view-scanner">
          <div className="pb-1">
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">Scanner: overall Buy candidates</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">Applies the same valuation, data-quality, and business checks across U.S.-listed companies with SEC-reported public float. Start with the full market or scan a size band; only overall Buy candidates are listed.</p>
          </div>
          <Panel className="mt-4 overflow-hidden" testId="panel-scanner">
            <ScannerPanel scan={scan} saved={savedScans} trackedTickers={trackedStocks.map((stock) => stock.ticker)} blocked={bt.running ? 'A backtest is running; the scan can start when it finishes.' : null} active={view === 'scanner'}
              onStart={startScan} onResume={resumeScan}
              onStop={stopScan}
              onAddTracked={async (stock) => {
                if (stock.price == null || !Number.isFinite(stock.price) || stock.price <= 0) return;
                const alreadyTracked = trackedStocks.some((item) => item.ticker === stock.ticker);
                if (alreadyTracked) return;
                const [stockQuoteResult, benchmarkResult, marketContextResult] = await Promise.allSettled([
                  customFetch<{ price: number | null }>(`/api/quote?symbol=${encodeURIComponent(stock.ticker)}`),
                  customFetch<{ price: number }>('/api/market/benchmark-price'),
                  customFetch<MarketContext>(`/api/market-context?symbol=${encodeURIComponent(stock.ticker)}`),
                ]);
                const liveEntryPrice = stockQuoteResult.status === 'fulfilled'
                  && Number.isFinite(stockQuoteResult.value.price)
                  && stockQuoteResult.value.price! > 0
                  ? stockQuoteResult.value.price!
                  : stock.price;
                let benchmarkEntryPrice: number | null = null;
                if (benchmarkResult.status === 'fulfilled' && Number.isFinite(benchmarkResult.value.price) && benchmarkResult.value.price > 0) {
                  benchmarkEntryPrice = benchmarkResult.value.price;
                }
                const marketSnapshot = marketContextResult.status === 'fulfilled' ? marketContextResult.value : null;
                const modelRiskFree = Number(stock.valuationInputs?.form.riskFreePct);
                const modelErp = Number(stock.valuationInputs?.form.erpPct);
                const baselineRiskFree = Number.isFinite(modelRiskFree) ? modelRiskFree : stock.riskFreePct ?? marketSnapshot?.riskFree?.pct ?? null;
                const baselineErp = Number.isFinite(modelErp) ? modelErp : stock.erpPct ?? marketSnapshot?.erp?.pct ?? null;
                const riskFreeDateMatches = marketSnapshot?.riskFree && baselineRiskFree != null
                  && Math.abs(marketSnapshot.riskFree.pct - baselineRiskFree) < 0.01;
                const erpDateMatches = marketSnapshot?.erp && baselineErp != null
                  && Math.abs(marketSnapshot.erp.pct - baselineErp) < 0.01;
                setTrackedStocks((previous) => previous.some((item) => item.ticker === stock.ticker)
                  ? previous
                  : [...previous, {
                    ticker: stock.ticker, name: stock.name, entryPrice: liveEntryPrice, addedAt: new Date().toISOString(), benchmarkEntryPrice,
                    valuationSnapshot: {
                      capturedAt: new Date().toISOString(),
                      valuePerShare: stock.value != null && Number.isFinite(stock.value) ? stock.value : null,
                      call: stock.overallCall ?? null,
                      riskFreePct: baselineRiskFree,
                      riskFreeAsOf: stock.riskFreeAsOf ?? (riskFreeDateMatches ? marketSnapshot?.riskFree?.asOf ?? null : null),
                      erpPct: baselineErp,
                      erpAsOf: stock.erpAsOf ?? (erpDateMatches ? marketSnapshot?.erp?.asOf ?? null : null),
                      costEquityPct: stock.costEquityPct ?? null,
                      valueSignal: stock.call ?? null,
                      overallCall: stock.overallCall ?? null,
                      modelKind: stock.valuationInputs ? 'operating-dcf' : 'special',
                      dcfInputs: stock.valuationInputs ?? null,
                    },
                  }]);
              }}
              onOpen={(t) => { if (scan.running) stopScan(); setView('valuation'); lookupSymbol(t, null); }} />
          </Panel>
        </div>
        <div style={view === 'tracker' ? undefined : { display: 'none' }} data-testid="view-tracker">
          <Panel className="mt-4 overflow-hidden" testId="panel-tracker">
            <TrackedStocksPanel
              active={view === 'tracker'}
              stocks={trackedStocks}
              onRemove={(ticker) => setTrackedStocks((previous) => previous.filter((stock) => stock.ticker !== ticker))}
              onOpenEconomic={() => setView('economic')}
              onOpen={(ticker) => {
                if (bt.running) return;
                if (scan.running) stopScan();
                trackedSnapshotRefreshRef.current = ticker;
                setView('valuation');
                lookupSymbol(ticker, null);
              }}
            />
          </Panel>
        </div>
        <div style={view === 'economic' ? undefined : { display: 'none' }} data-testid="view-economic">
          <Panel className="mt-4 overflow-hidden" testId="panel-economic-conditions">
            <EconomicConditionsPanel active={view === 'economic'} />
          </Panel>
        </div>
        <div style={view === 'quality' ? undefined : { display: 'none' }} data-testid="view-quality">
          <ResearchQualityPanel active={view === 'quality'} sources={qData?.sources ?? []} profile={qData?.profile} savedScans={savedScans} backtestRows={bt.rows} />
        </div>
        <div style={view === 'forward' ? undefined : { display: 'none' }} data-testid="view-forward">
          <div className="pb-1">
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">Forward test: do the calls beat the market?</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">The backtest uses today&apos;s companies and past data the model was built on, so it cannot prove anything. This test can: calls are recorded before their outcome exists and scored a year later.</p>
          </div>
          <Panel className="mt-4 overflow-hidden" testId="panel-forward">
            <ForwardTestPanel active={view === 'forward'} saved={savedScans} scanRunning={scan.running} />
          </Panel>
          <MetaLabelingPanel active={view === 'forward'} />
        </div>
        <div className="backtest-view" style={view === 'backtest' ? undefined : { display: 'none' }} data-testid="view-backtest">
          <div className="backtest-page-heading pb-1">
            <p className="backtest-eyebrow">Historical research</p>
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">Historical market backtest</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">Choose a past date and market size to see each stock’s valuation call and compare its subsequent return with the S&amp;P 500.</p>
          </div>
          <Panel className="mt-4 overflow-hidden" testId="panel-backtest">
            <BacktestSimple running={bt.running} progress={{ done: bt.idx, total: bt.jobs.length, current: btCurrent ? `${btCurrent} as of ${btDate}` : null }} rows={bt.rows} note={bt.note}
              canResume={!bt.running && bt.idx < bt.jobs.length && bt.jobs.length > 0} onResume={resumeBacktest}
              onRun={runBacktest} onStop={() => setBt((prev) => ({ ...prev, running: false }))} onOpen={(sym, date) => { setView('valuation'); lookupSymbol(sym, date); }}
              pit={btPit} blocked={scan.running} />
          </Panel>
        </div>
        <div style={view === 'valuation' ? undefined : { display: 'none' }} data-testid="view-valuation">
        {scan.running && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[hsl(38_80%_50%/.5)] bg-[hsl(38_80%_50%/.08)] px-4 py-2.5 text-sm" data-report-exclude data-testid="scan-running-banner">
            <span className="font-semibold">A scan is running</span>
            <span className="text-[hsl(var(--muted-foreground))]">({scan.idx + 1} of {scan.jobs.length}). This page shows each company as the scan values it; look-ups are paused until it finishes or you stop it.</span>
            <button type="button" onClick={() => setView('scanner')} className="ml-auto font-semibold text-[hsl(var(--accent))]">Go to Scanner</button>
          </div>
        )}
        {bt.running && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[hsl(38_80%_50%/.5)] bg-[hsl(38_80%_50%/.08)] px-4 py-2.5 text-sm" data-report-exclude data-testid="backtest-running-banner">
            <span className="font-semibold">A backtest is running</span>
            <span className="text-[hsl(var(--muted-foreground))]">({bt.idx + 1} of {bt.jobs.length}). This page shows each company as the run values it; look-ups are paused until it finishes.</span>
            <button type="button" onClick={() => setView('backtest')} className="ml-auto font-semibold text-[hsl(var(--accent))]">Go to Backtest</button>
          </div>
        )}
        {(hasQuote || quote.isFetching || quote.isError) && (
        <div className="flex flex-col justify-between gap-3 pb-1 sm:flex-row sm:items-end" data-testid="page-title">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[hsl(var(--foreground))]">
              {requestedSymbol ? <>{requestedSymbol} <span className="font-normal text-[hsl(var(--muted-foreground))]">{identityName ?? (marketStatus === 'loading' ? 'Identifying…' : 'Company name unavailable')}</span></> : null}
            </h1>
            <div className="mt-1.5 flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]" data-testid="lookup-status">
              <span className={`h-1.5 w-1.5 rounded-full ${quote.isError ? 'bg-[hsl(var(--destructive))]' : hasQuote ? 'bg-[hsl(145_47%_42%)]' : 'bg-[hsl(var(--muted-foreground)/.5)]'}`} />
              {quote.isFetching
                ? 'Retrieving market and filing data…'
                : hasQuote
                   ? `${qData?.sources?.some((source) => source.provider === 'yahoo') ? 'Yahoo Finance backup loaded · SEC data unavailable' : 'Loaded from public filings'} · retrieved ${new Date(qData?.retrievedAt ?? Date.now()).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
                  : `Financial data unavailable: ${lookupError ?? 'lookup not completed'}. Company identity and industry are kept; valuation is disabled until figures load.`}
            </div>
          </div>
          {qData?.symbol === requestedSymbol && qData.price != null && qData.price > 0 && !asOfDate && (
            <button
              type="button"
              disabled={trackedStocks.some((stock) => stock.ticker === requestedSymbol)}
              onClick={() => {
                if (!requestedSymbol || !qData || qData.price == null || qData.price <= 0) return;
                const capturedAt = new Date().toISOString();
                const riskFreePct = market?.riskFree?.pct ?? numOrNaN(dcfForm.riskFreePct);
                const erpPct = market?.erp?.pct ?? numOrNaN(dcfForm.erpPct);
                setTrackedStocks((previous) => previous.some((stock) => stock.ticker === requestedSymbol)
                  ? previous
                  : [...previous, {
                    ticker: requestedSymbol,
                    name: identityName ?? requestedSymbol,
                    addedAt: capturedAt,
                    entryPrice: qData.price!,
                    benchmarkEntryPrice: null,
                    valuationSnapshot: {
                      capturedAt,
                      valuePerShare: formulaValue != null && Number.isFinite(formulaValue) ? formulaValue : null,
                      call: callV2.action,
                      valueSignal: formulaCall,
                      overallCall: callV2.action,
                      modelKind: specialKind ? 'special' : 'operating-dcf',
                      beta: Number.isFinite(numOrNaN(dcfForm.beta)) ? numOrNaN(dcfForm.beta) : null,
                      riskFreePct: Number.isFinite(riskFreePct) ? riskFreePct : null,
                      riskFreeAsOf: market?.riskFree?.asOf ?? null,
                      erpPct: Number.isFinite(erpPct) ? erpPct : null,
                      erpAsOf: market?.erp?.asOf ?? null,
                      costEquityPct: Number.isFinite(dcfRun.costEquity) ? dcfRun.costEquity * 100 : null,
                      dcfInputs: specialKind ? null : { base: dcfBase, form: dcfForm, overrides: dcfOverrides },
                      specialInputs: specialKind ? {
                        kind: specialKind,
                        form: { ...emptySpecialForm(), [specialKind]: specialValues } as SpecialForm,
                        base: { price: dcfBase.price, sharesB: dcfBase.sharesB, cashB: dcfBase.cashB, debtB: dcfBase.debtB },
                      } : null,
                    },
                  }]);
              }}
              className="h-9 shrink-0 rounded-md border border-[hsl(var(--card-border))] px-3 text-sm font-semibold hover:bg-[hsl(var(--muted))] disabled:cursor-default disabled:opacity-60"
              data-testid="button-add-to-tracked"
            >
              {trackedStocks.some((stock) => stock.ticker === requestedSymbol) ? 'Already tracked' : 'Add to tracked'}
            </button>
          )}
        </div>
        )}

        {asOfDate && (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-[hsl(var(--accent)/.4)] bg-[hsl(var(--accent)/.06)] px-4 py-3 text-sm" data-testid="historical-banner">
            <span className="font-semibold">Historical mode: valued as of {asOfDate}.</span>
            <span className="text-[hsl(var(--muted-foreground))]">Only filings filed by then, that day&apos;s prices and the Treasury yield then are used.</span>
            {!bt.running && <button type="button" data-report-exclude onClick={() => lookupSymbol(requestedSymbol ?? lookupInput, null)} className="ml-auto font-semibold text-[hsl(var(--accent))]">Return to today</button>}
          </div>
        )}

        {/* Version 5.15: one page. The value card states the call; everything below it is the supporting detail, in the
            order a reader needs it, and only the sections that apply to this company are shown. */}
        {requestedSymbol ? (
          <Panel className="mt-6 overflow-hidden" testId="panel-value">
            <ValueCard symbol={requestedSymbol} name={identityName ?? requestedSymbol} asOf={asOfDate} industry={industry} unclassifiedLabel={unclassifiable ? 'Not enough filing data to classify' : null} value={formulaValue} price={values.price > 0 ? values.price : null}
              valueRange={callV2.valueView || dataQuality.grade === 'C' ? { low: summaryResult.conservative, high: summaryResult.bull } : null}
              call={callV2} inputs={formulaInputs} warnings={formulaWarnings} trust={trustMark(card, industry)}
              target={rated && target ? { target: target.target, expectedReturnPct: target.expectedReturnPct } : null} relative={rated && !!coverage} />
          </Panel>
        ) : (
          <Panel className="mt-6 overflow-hidden" testId="panel-intro">
            <div className="p-6 sm:p-8">
              <div className="eyebrow">Company research</div>
              <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em]">Start with a ticker</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">Get an industry-specific value, the price range that matters and the main risks, with the full workings on the same page.</p>
            </div>
          </Panel>
        )}
        {quote.isError && (
          <div className="mt-6 flex items-center gap-3 rounded-lg border border-[hsl(var(--destructive)/.28)] bg-[hsl(var(--destructive)/.07)] px-4 py-3 text-sm" data-testid="state-lookup-error">
            <CircleAlert size={17} className="shrink-0 text-[hsl(var(--destructive))]" />
            <span className="flex-1 text-[hsl(var(--foreground))]">Financial data for {requestedSymbol} could not be loaded: {lookupError}. Figures from any previous company were cleared, so no valuation is shown.</span>
            <button type="button" onClick={() => quote.refetch()} className="flex items-center gap-1.5 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--destructive))]" data-testid="button-retry-lookup"><RefreshCw size={13} /> Retry</button>
          </div>
        )}
        {requestedSymbol && (<>
        <Panel className={`mt-5 overflow-hidden`} testId="panel-glance">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
            <div className="section-label">In plain terms</div>
          </div>
          <AtAGlance {...summaryInputs} hideCall decision={callV2} control={callV1} quality={quality} mismatch={mismatch} expected={Number.isFinite(summaryResult.base) && values.price > 0 && isExtremeGap(summaryResult.base, values.price) ? null : expReturn} valueToPrice={Number.isFinite(summaryResult.base) && values.price > 0 ? summaryResult.base / values.price : null} />
        </Panel>

        <Panel className="mt-5 overflow-hidden" testId="panel-company-context">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
            <div className="section-label">Business stage &amp; financial snapshot</div>
            <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">A compact read of reported operating trends and the valuation method selected for this company.</p>
          </div>
          <CompanyContextPanel
            profile={qData?.profile ?? null}
            preRevenue={specialKind === 'pipeline'}
            valuationMethod={summaryInputs.company.method}
          />
        </Panel>

        {needsFundingReview && (
          <Panel className="mt-5 overflow-hidden" testId="panel-financing-scenarios">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
              <div className="section-label">Financing-dependent forecast</div>
              <h2 className="mt-1 text-lg font-semibold">Funding and dilution scenarios</h2>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                The provisional call now uses the 70% equity / 30% debt case with 50% refinancing. The table shows the alternative financing outcomes; future funding is not guaranteed.
              </p>
            </div>
            <div className="overflow-x-auto px-5 py-3 sm:px-7">
              {rivianLoan.debtIncreaseB > 0 && (
                <div className="mb-3 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--muted)/.25)] p-3 text-xs leading-5">
                  <strong>Rivian filing update:</strong> the Oct. 7, 2026 Form 8-K confirms a funded $1.0bn Volkswagen-linked loan, fixed Loan B rate of {RIVIAN_OCTOBER_2026_LOAN.ratePct.toFixed(2)}%, 10-year maturity (Oct. 7, 2036), $100m annual amortization starting in year 3, and limited recourse secured by Rivian’s 50% JV interest. The model adds the funded proceeds to cash and the obligation to debt because the latest balance-sheet inputs predate the funding. This is not a current cash balance: interim cash use since June 30 is not yet reflected.
                  {' '}<a className="underline underline-offset-2" href={RIVIAN_OCTOBER_2026_LOAN.secUrl} target="_blank" rel="noreferrer">Open SEC Form 8-K</a>
                </div>
              )}
              <label className="mb-3 flex items-center gap-2 text-xs">
                <span>Illustrative debt term</span>
                <select value={financingDebtTermYears} onChange={(event) => setFinancingDebtTermYears(Number(event.target.value))} className="rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] px-2 py-1">
                  {[3, 5, 7].map((years) => <option key={years} value={years}>{years} years</option>)}
                </select>
              </label>
              <table className="w-full min-w-[1100px] font-data text-xs tabular-nums" data-testid="financing-scenarios-table">
                <thead className="text-left text-[hsl(var(--muted-foreground))]">
                  <tr><th className="py-2 font-normal">Case</th><th className="font-normal">Refinance rate</th><th className="font-normal">Capital raised</th><th className="font-normal">New debt</th><th className="font-normal">Runway without funding</th><th className="font-normal">New shares</th><th className="font-normal">Dilution</th><th className="font-normal">Interest paid</th><th className="font-normal">Principal repaid</th><th className="font-normal">Debt at horizon</th><th className="font-normal">Value/share</th></tr>
                </thead>
                <tbody>{financingScenarios.map(({ key, equityFundingPct, refinancePct, result, financing, valuePerShare }) => (
                  <tr key={key} className="border-t border-[hsl(var(--card-border))]">
                    <td className="py-2 font-sans font-semibold">{equityFundingPct === 0 ? 'All debt' : equityFundingPct === 100 ? 'All equity' : `${equityFundingPct}% equity / ${100 - equityFundingPct}% debt`}</td>
                    <td>{refinancePct == null ? '—' : `${refinancePct}%`}</td>
                    <td>${financing.totalCapitalRaisedB.toFixed(2)}bn</td>
                    <td>${financing.rows.reduce((sum, row) => sum + row.newDebtB, 0).toFixed(2)}bn</td>
                    <td>{result.runwayYears == null ? 'Through forecast' : `${result.runwayYears.toFixed(1)} years`}</td>
                    <td>{financing.totalNewSharesB.toFixed(3)}bn</td>
                    <td>{(dcfBase.sharesB > 0 ? financing.totalNewSharesB / dcfBase.sharesB * 100 : 0).toFixed(1)}%</td>
                    <td>${financing.totalInterestB.toFixed(2)}bn</td>
                    <td>${financing.totalPrincipalRepaidB.toFixed(2)}bn</td>
                    <td>${financing.endingDebtB.toFixed(2)}bn</td>
                    <td>{valuePerShare == null ? 'Not available' : `$${valuePerShare.toFixed(2)}`}</td>
                  </tr>
                ))}</tbody>
              </table>
              <p className="mt-2 text-[11px] leading-5 text-[hsl(var(--muted-foreground))]">
                These are prospective funding sensitivities, not committed financing terms. Future equity issuance is estimated at today&apos;s share price grown at the model&apos;s cost of equity. New debt uses the entered pre-tax rate and selected term; future interest, repayment, refinancing, and dilution are included. Existing Rivian debt terms are sourced separately above; the model does not assume Rivian can repeat the Volkswagen facility for future funding.
              </p>
              {financingScenarios.length === 0 && <p className="mt-2 text-xs text-[hsl(var(--destructive))]">Financing scenarios are unavailable because one or more required forecast or debt inputs failed validation.</p>}
            </div>
          </Panel>
        )}

        {!asOfDate && hasQuote && (
          <Panel className="mt-5 overflow-hidden" testId="panel-research-changes">
            <ResearchChangePanel
              symbol={requestedSymbol!}
              current={{
                reportedPeriodEnd: qData?.profile?.revenueHistory?.at(-1)?.end ?? null,
                price: Number.isFinite(values.price) ? values.price : null,
                revenueB: Number.isFinite(values.revenue) ? values.revenue : null,
                reportedMarginPct: qData?.profile?.operatingMarginPct ?? null,
                forecastGrowthPct: Number.isFinite(values.growth) ? values.growth * 100 : null,
                forecastMarginPct: Number.isFinite(dcfRun.rows.at(-1)?.margin) ? dcfRun.rows.at(-1)!.margin * 100 : null,
                modelValue: Number.isFinite(summaryResult.base) ? summaryResult.base : null,
              }}
              impliedGrowthPct={Number.isFinite(values.impliedGrowth) ? values.impliedGrowth : null}
              impliedMarginPct={impliedMargin && Number.isFinite(impliedMargin.marginPct) ? impliedMargin.marginPct : null}
              forecastBasis={near.nearTerm?.source === 'consensus' ? 'consensus' : near.nearTerm?.source === 'manual' ? 'manual' : 'history'}
            />
          </Panel>
        )}

        <Panel className="mt-5 overflow-hidden" testId="panel-summary">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
            <div className="section-label">Valuation summary</div>
          </div>
          <ValuationSummary {...summaryInputs} hideVerdict decision={callV2} />
        </Panel>

        {earnings && (
          <Panel className="mt-5 overflow-hidden" testId="panel-earnings-quality">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
              <div className="section-label">Earnings quality{earnings.flags.length ? ` · ${earnings.flags.length} flag${earnings.flags.length > 1 ? 's' : ''}` : ''}</div>
            </div>
            <EarningsQualityPanel q={earnings} />
          </Panel>
        )}

        {requestedSymbol && !asOfDate && hasQuote && !scan.running && !bt.running && (callV2.action === 'Buy' || reviewRelevant(reviewForPage?.info ?? null, new Date().toISOString().slice(0, 7))) && (
          <Panel className="mt-5 overflow-hidden" testId="panel-review">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
              <div className="section-label">Analyst review</div>
            </div>
            <ReviewPanel key={requestedSymbol}
              context={{ symbol: requestedSymbol, name: qData?.name ?? requestedSymbol, price: values.price, modelCall: reviewForPage?.info?.modelCall ?? null }}
              info={reviewForPage?.info ?? null} unavailable={reviewForPage?.error ?? null} pageCall={callV2.action} onRecorded={() => setReviewRevision((v) => v + 1)}
              impliedNote={impliedMargin ? `e.g. Today's price needs a long-run operating margin of about ${impliedMargin.marginPct.toFixed(0)}%; the model assumes ${dcfForm.marginTargetPct}%.` : null}
              warnings={warnings} />
          </Panel>
        )}

        {!specialKind && (
          <Panel className="mt-5 overflow-hidden" testId="panel-football-field">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
              <div className="section-label">Valuation range by method</div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">The cash-flow model beside what peers&apos; trading multiples imply for this company. When they disagree widely, check the forecast before trusting either.</p>
            </div>
            <FootballField rows={fieldRows} price={values.price} notes={comps.notes} />
          </Panel>
        )}

        {!specialKind && requestedSymbol && !asOfDate && (
          <Panel className="mt-5 overflow-hidden" testId="panel-near-term">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
              <div className="section-label">Next three years</div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">Where the forecast for years 1–3 comes from. After year 3, growth fades to the long-run rate and margins move to the target.</p>
            </div>
            <NearTermPanel key={`${requestedSymbol}#${forecastRevision}`} symbol={requestedSymbol} consensus={consensus} manual={manualForecast} label={near.label} detail={near.detail} anchorEnd={latestAnnualEnd} stale={!!near.stale}
              modelRows={dcfRun.rows.slice(0, 3).map((row) => ({ year: row.year, growthPct: row.growth * 100, marginPct: row.margin * 100 }))}
              onSave={(f) => { saveForecast(requestedSymbol, f); setForecastRevision((v) => v + 1); }} />
          </Panel>
        )}

        {(primaryArchetype === 'infrastructure' || sectorArchetype === 'infrastructure') && profileData && (
          <InfrastructureReadout
            ticker={requestedSymbol}
            price={values.price}
            revenueB={values.revenue}
            sharesB={values.shares}
            cashB={values.cash}
            debtB={values.debt}
            profile={{
              backlogB: profileData.backlogB ?? null,
              nonRecourseDebtB: profileData.nonRecourseDebtB ?? null,
              leaseLiabilityB: profileData.leaseLiabilityB ?? null,
              operatingCashFlowB: profileData.operatingCashFlowB ?? null,
              capexB: profileData.capexB ?? null,
              freeCashFlowB: profileData.freeCashFlowB ?? null,
              operatingMarginHistory: profileData.operatingMarginHistory,
            }}
            dataQuality={dataQuality}
            call={callV2}
            dcf={summaryInputs.dcf}
            market={{
              currentEvRevenue: summaryInputs.currentEvRevenue,
              revenueMultipleBase: summaryInputs.revenueMultipleBase,
              revenueMultipleWeighted: summaryInputs.revenueMultipleWeighted,
              revenueMultipleBear: summaryInputs.revenueMultipleBear,
              revenueMultipleBull: summaryInputs.revenueMultipleBull,
            }}
          />
        )}

        {!summaryResult.exploratory && !specialKind && monteCarlo && monteCarlo.valid > 0 && (
        <Panel className="mt-5 overflow-hidden" testId="panel-monte-carlo">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
            <div className="section-label">Range of outcomes</div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">How sure is the value? {monteCarlo.runs.toLocaleString()} runs of the cash-flow model</h2>
          </div>
          <MonteCarloPanel result={monteCarlo} price={values.price} pointValue={dcfRun.perShare} />
        </Panel>
        )}

        {specialKind && specialResult && (
          <Panel className="mt-5 overflow-hidden" testId="panel-special">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
              <div className="section-label">{specialKind === 'equity' ? (primaryArchetype === 'utility' ? 'Utility valuation' : primaryArchetype === 'insurance' ? 'Insurer valuation' : 'Bank valuation') : specialKind === 'reit' ? 'REIT valuation' : specialKind === 'resource' ? 'Reserve valuation' : 'Pre-revenue valuation'}</div>
              <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">{KIND_LABEL[specialKind]}</h2>
            </div>
            <SpecialValuationPanel kind={specialKind} label={identityName ?? requestedSymbol ?? 'This company'} proposals={specialProposals} values={specialValues} overrides={specialEdits}
              onChange={(field, value) => setSpecialEdits((prev) => ({ ...prev, [field]: value }))} onReset={() => setSpecialEdits({})} result={specialResult} price={values.price} />
          </Panel>
        )}

        {!summaryResult.exploratory && !specialKind && (
        <Panel className="mt-5 overflow-hidden" testId="panel-cash-flow">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
            <div className="section-label">Cash-flow valuation</div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Discounted cash flow (free cash flow to the firm)</h2>
            <p className="mt-2 max-w-2xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">The model behind the value. Revenue becomes operating profit, reinvestment is subtracted, and the result is discounted at a CAPM-based cost of capital.</p>
          </div>
          <CashFlowValuationPanel
            base={dcfBase}
            form={dcfForm}
            setForm={setDcfForm}
            overrides={dcfOverrides}
            requiredReturn={{ linked: linkRate, pct: effectiveRequiredReturnPct }}
            scenarioRows={scenarioCashFlow.rows}
            scenarioWeighted={scenarioCashFlow.weighted}
            revenueMultiplePv={values.presentValue}
            capital={capitalProfile}
            consensusEps={consensus.usable ? consensus.rows.map((row) => row.eps) : undefined}
            onUseExitMultiple={(multiple) => setForm((previous) => ({ ...previous, exitMultiple: String(multiple) }))}
          />
        </Panel>
        )}

        {!specialKind && (
        <Panel className="mt-5 overflow-hidden" testId="panel-assumption-sources">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
            <div className="section-label">Where the inputs come from</div>
          </div>
          <AssumptionSources
            proposals={proposals}
            profile={qData?.profile}
            market={market}
            cik={qData?.cik}
            loaded={hasQuote}
            marketStatus={marketStatus}
            current={(pr) => String(pr.target === 'form' ? (form as Record<string, string>)[pr.field] ?? '' : (dcfForm as unknown as Record<string, string>)[pr.field] ?? '')}
            onApply={applyProposals}
          />
        </Panel>
        )}

        {!specialKind && (
        <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.04fr)_minmax(0,.96fr)]">
          <Panel className="overflow-hidden" testId="panel-assumptions">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
              <div className="flex items-start justify-between gap-5">
                <div>
                  <div className="section-label">Inputs</div>
                  <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Assumptions</h2>
                </div>
                <div className="flex items-center gap-2 rounded-full bg-[hsl(var(--secondary))] px-3 py-1.5 font-data text-[10px] text-[hsl(var(--muted-foreground))]" data-testid="status-inputs-editable">
                  <SlidersHorizontal size={12} /> Editable
                </div>
              </div>
              <p className="mt-2 max-w-xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">Change any assumption and every output below recalculates instantly.</p>
            </div>
            <div className="grid gap-7 px-5 py-6 sm:grid-cols-2 sm:px-7">
              {inputGroups.map((group) => (
                <div key={group.title}>
                  <div className="mb-4 flex items-baseline justify-between border-b border-[hsl(var(--card-border))] pb-2">
                    <h3 className="text-sm font-semibold">{group.title}</h3>
                    <span className="font-data text-[9px] text-[hsl(var(--muted-foreground))]">{group.note}</span>
                  </div>
                  <div className="space-y-4">
                    {group.fields.map(([field, label, suffix]) => (
                      field === 'years' ? (
                        <div key={field}>
                          <AppField field={field} label={label} suffix={suffix} value={autoHorizon ? String(effectiveYears) : form[field]} onChange={updateField} readOnly={autoHorizon} />
                          <label className="mt-1.5 flex items-center gap-2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
                            <input id="auto-horizon" type="checkbox" checked={autoHorizon} onChange={(e) => setAutoHorizon(e.target.checked)} />
                            Set by company type ({financialsAvailable ? classInfo[companyClass].label.toLowerCase() : 'profit stage unknown until financial data loads'})
                          </label>
                        </div>
                      ) : (
                        <AppField key={field} field={field} label={label} suffix={suffix} value={form[field]} onChange={updateField} />
                      )
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/.34)] px-5 py-3 sm:px-7">
              <span className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">Assumptions are not overwritten by lookup</span>
              <button type="button" onClick={resetDemo} className="font-data text-[10px] uppercase tracking-wider text-[hsl(var(--accent))] hover:underline" data-testid="button-reset-demo">Reset inputs</button>
            </div>
          </Panel>
          {!summaryResult.exploratory && (
            <Panel className="overflow-hidden" testId="panel-current-valuation">
              <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
                <div className="section-label">Market valuation today</div>
                <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Current market valuation</h2>
              </div>
              <div className="grid grid-cols-2 gap-4 px-5 py-6 sm:px-7">
                 <Metric label="Market value" value={formatMoney(values.marketValue)} detail="USD bn · price × shares" testId="value-market-value" />
                 <Metric label="Current enterprise value" value={formatMoney(values.currentEV)} detail="USD bn · market value + net debt" testId="value-current-ev" />
                <Metric label="Current EV / EBIT" value={Number.isFinite(values.currentEvEbit) ? `${formatNumber(values.currentEvEbit, 1)}×` : 'n/m'} detail={`Trading multiple · EV / revenue ${formatNumber(values.currentEVRevenue, 1)}×`} testId="value-current-multiple" />
                <Metric label="Current share price" value={formatMoney(values.price, 2)} detail="Input / lookup" testId="value-current-price" />
              </div>
              <div className="mx-5 mb-6 rounded-lg border border-[hsl(var(--accent)/.28)] bg-[hsl(var(--accent)/.055)] px-4 py-3 sm:mx-7" data-testid="text-valuation-spread">
                <div className="flex items-center justify-between gap-4 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--muted-foreground))]"><span>PV vs. today</span><span className={values.presentValue >= values.price ? 'text-[hsl(145_47%_36%)]' : 'text-[hsl(var(--destructive))]'}>{formatPct(values.price ? ((values.presentValue / values.price) - 1) * 100 : Number.NaN)}</span></div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[hsl(var(--card-border))]"><div className="h-full rounded-full bg-[hsl(var(--accent))] transition-all" style={{ width: `${Math.min(100, Math.max(6, values.price > 0 ? (values.presentValue / values.price) * 50 : 6))}%` }} /></div>
              </div>
            </Panel>
          )}
        </div>
        )}

        {!specialKind && !summaryResult.exploratory && (
        <Panel className="mt-5 overflow-hidden" testId="panel-market-multiple-diagnostics">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
            <div className="section-label">Valuation · Market-multiple diagnostics</div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Model-projected forward P/E</h2>
          </div>
          <ForwardPeDiagnostic
            key={requestedSymbol ?? 'demo'}
            symbol={requestedSymbol ?? 'DEMO'}
            price={values.price}
            projection={forwardEpsProjection}
            filingEnd={profileData?.revenueHistory.at(-1)?.end ?? null}
            dataGrade={dataQuality.grade}
          />
        </Panel>
        )}

        {/* Show a clear reason when reported segments are withheld for a revenue reconciliation mismatch. */}
        {!specialKind && segReport && (segInputs.length >= 2 || segReport.notes.length > 0) && (
        <Panel className="mt-5 overflow-hidden" testId="panel-segments">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
            <div className="section-label">Segments</div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Sum of the parts</h2>
          </div>
          <SegmentsPanel unavailableReason={
            segInputs.length >= 2 && !segmentPeriodsCompatible
              ? "Segment valuation is withheld because segment revenue does not reconcile to the matching annual consolidated filing within 2%."
              : segInputs.length >= 2 && !allSegmentMarginsReported
                ? "Segment valuation is withheld because at least one segment lacks its own reported operating margin. The consolidated margin is not substituted."
                : segReport.geographic
                  ? "Geographic segment data is not treated as separate businesses."
                  : undefined
          }
            status={marketStatus}
            report={segReport}
            rows={(sotp?.rows ?? []).map((r) => ({ ...r, revenueB: r.revenueB / segmentScale, reportedGrowthPct: segInputs.find((x) => x.key === r.key)?.reportedGrowthPct ?? null, reportedMarginPct: segInputs.find((x) => x.key === r.key)?.reportedMarginPct ?? null }))}
            corporateMarginPct={corporateMarginPct}
            corporateValueB={sotp?.corporateValueB ?? 0}
            operatingValueB={sotp?.operatingValueB ?? 0}
            perShare={sotp?.perShare ?? Number.NaN}
            consolidatedPerShare={dcfRun.perShare}
            consolidatedRevenueB={matchedAnnualRevenue ?? values.revenue}
            edits={segEdits}
            setEdits={setSegEdits}
            companyGrowthPct={values.growth * 100}
            horizonYears={effectiveYears}
          />
        </Panel>
        )}

        {market && market.symbol === requestedSymbol && market.filingResearch && (
          <Panel className="mt-5 overflow-hidden" testId="panel-filing-research">
            <FilingResearchPanel research={market.filingResearch} />
          </Panel>
        )}

        {/* Shown only when comparable companies were found. */}
        {!specialKind && market && market.symbol === requestedSymbol && (
        <Panel className="mt-5 overflow-hidden" testId="panel-peers">
          <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
            <div className="section-label">Peer comparison</div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">How the company compares with its industry</h2>
          </div>
          <PeerComparison
            status={marketStatus}
            message={marketMessage}
            market={market}
            own={hasQuote ? { symbol: qData!.symbol, revenueB: values.revenue, growthPct: qData?.profile ? crashAdjustedRevenueGrowth(qData.profile.revenueHistory)?.growthPct ?? qData.profile.revenueCagr5yPct : null, marginPct: qData?.profile?.operatingMarginPct ?? null, evRevenue: values.currentEVRevenue, beta: market?.beta?.adjusted ?? null } : null}
            exitMultiple={values.exitEvEbit}
            targetMarginPct={numOrNaN(dcfForm.marginTargetPct)}
            onPeersChange={changePeers}
            key={requestedSymbol ?? ''}
            savedPeers={peerTickers}
            pastDate={!!asOfDate}
            forward={forwardComps}
          />
        </Panel>
        )}

        <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,.92fr)]">
          <Panel className="overflow-hidden" testId="panel-warnings">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
              <div className="section-label">Model checks</div>
              <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Warnings & caveats</h2>
            </div>
            <div className="px-5 py-5 sm:px-7">
              {quote.isFetching ? (
                <div className="space-y-3" data-testid="state-warnings-loading"><div className="skeleton h-4 w-4/5" /><div className="skeleton h-4 w-3/5" /></div>
              ) : reportWarnings.length ? (
                <div className="space-y-3" data-testid="state-warnings-present">
                  {reportWarnings.map((warning, index) => <div key={`${warning}-${index}`} className="flex gap-3 text-sm leading-5 text-[hsl(var(--muted-foreground))]" data-testid={`warning-item-${index}`}><ShieldAlert size={16} className="mt-0.5 shrink-0 text-[hsl(var(--accent))]" /><span>{warning}</span></div>)}
                </div>
              ) : (
                <div className="flex items-start gap-3 text-sm leading-5 text-[hsl(var(--muted-foreground))]" data-testid="state-warnings-empty"><Check size={17} className="mt-0.5 shrink-0 text-[hsl(145_47%_40%)]" /><span>No filing, input, data-quality, or business-quality warnings are active. Model-integrity checks and valuation confidence are reported separately.</span></div>
              )}
            </div>
          </Panel>

          <Panel className="overflow-hidden" testId="panel-sources">
            <div className="border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
              <div className="flex items-center justify-between gap-4"><div><div className="section-label">Sources</div><h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Filing & source links</h2></div><FileText size={19} className="text-[hsl(var(--accent))]" /></div>
            </div>
            <div className="px-5 py-5 sm:px-7">
              {quote.isFetching ? <div className="space-y-3" data-testid="state-sources-loading"><div className="skeleton h-4 w-full" /><div className="skeleton h-4 w-4/5" /></div> : qData ? (
                <div className="space-y-3" data-testid="state-sources-present">
                  {qData.priceSource && (
                    <div className="rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5" data-testid="source-price">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-medium">{qData.priceSource.source} · {qData.priceSource.currency}{qData.priceSource.exchange ? ` · ${qData.priceSource.exchange}` : ''}</span>
                        <a href={qData.priceSource.url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-[hsl(var(--accent))]">Quote <ExternalLink size={12} /></a>
                      </div>
                      <div className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">As of {qData.priceSource.asOf ? new Date(qData.priceSource.asOf).toLocaleString() : 'time unavailable'}</div>
                    </div>
                  )}
                  {qData.sources.map((source, index) => {
                    const cutoff = asOfDate ?? new Date().toISOString().slice(0, 10);
                    const periodAgeDays = Math.floor((Date.parse(`${cutoff}T00:00:00Z`) - Date.parse(`${source.periodEnd}T00:00:00Z`)) / 86400000);
                    const filedAgeDays = Math.floor((Date.parse(`${cutoff}T00:00:00Z`) - Date.parse(`${source.filed}T00:00:00Z`)) / 86400000);
                    const ageLabel = (days: number) => Number.isFinite(days) ? days >= 0 ? `${days}d before cutoff` : `${-days}d after cutoff` : 'age unavailable';
                    return <div key={`${source.url}-${index}`} className="rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5" data-testid={`source-filing-${index}`}>
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-medium">{source.field}</span>
                        <a href={source.url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-[hsl(var(--accent))]">{source.form} filed {source.filed} <ExternalLink size={12} /></a>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
                        <span>Period end {source.periodEnd} · {ageLabel(periodAgeDays)}</span>
                        <span>Filed {ageLabel(filedAgeDays)}</span>
                        {source.unit && <span>Native unit: {source.unit}</span>}
                        <span className={source.provider === 'yahoo' ? 'text-amber-700 dark:text-amber-300' : ''}>
                          {source.provider === 'yahoo' ? 'Unverified fallback' : 'SEC filing'}
                        </span>
                        <code className="break-all">{source.tag}</code>
                      </div>
                      {source.method && <div className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{source.method}</div>}
                    </div>
                  })}
                  {!sourceCount && !qData.priceSource && <div className="text-sm text-[hsl(var(--muted-foreground))]" data-testid="state-sources-empty">No source links were returned for this lookup.</div>}
                  <div className="mt-4 flex items-center gap-2 border-t border-[hsl(var(--card-border))] pt-3 font-data text-[10px] text-[hsl(var(--muted-foreground))]" data-testid="text-source-metadata"><Info size={13} /> CIK {qData.cik ?? 'not provided'} · {sourceCount} filing source{sourceCount === 1 ? '' : 's'}</div>
                </div>
              ) : (
                <div className="flex items-start gap-3 text-sm leading-5 text-[hsl(var(--muted-foreground))]" data-testid="state-sources-demo"><BookOpen size={17} className="mt-0.5 shrink-0 text-[hsl(var(--accent))]" /><span>Run a ticker lookup to attach reported figures, filing periods, and price provenance.</span></div>
              )}
            </div>
          </Panel>
        </div>

          <Panel className={`mt-5 p-4 ${currentCorporateFlag?.active ? 'border-amber-500/40 bg-amber-500/5' : ''}`} testId="corporate-action-flag">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={!!currentCorporateFlag?.active} onChange={(e) => {
                  const next = { ...corporateFlags, [requestedSymbol]: { active: e.target.checked, source: currentCorporateFlag?.source ?? '' } };
                  setCorporateFlags(next);
                  try { localStorage.setItem('evl-corporate-action-flags-v1', JSON.stringify(next)); } catch { /* browser storage unavailable */ }
                }} />
                Active acquisition proposal (manual research flag)
              </label>
              <input aria-label="Acquisition proposal source" placeholder="Source URL or filing reference" value={currentCorporateFlag?.source ?? ''} className="min-w-[240px] flex-1 rounded border border-[hsl(var(--card-border))] bg-background px-3 py-2 text-sm"
                onChange={(e) => {
                  const next = { ...corporateFlags, [requestedSymbol]: { active: !!currentCorporateFlag?.active, source: e.target.value } };
                  setCorporateFlags(next);
                  try { localStorage.setItem('evl-corporate-action-flags-v1', JSON.stringify(next)); } catch { /* browser storage unavailable */ }
                }} />
              {currentCorporateFlag?.active && <span className="text-xs text-amber-800 dark:text-amber-200">The overall call cannot be Buy while this flag is active.</span>}
            </div>
            <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">No automatic corporate-action feed is available. Confirm the proposal and add its filing or source before using this flag; it is saved in this browser for the ticker.</p>
          </Panel>
        </>)}

        </div>
        <footer className="mt-8 border-t border-[hsl(var(--border))] pt-4 text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="page-footer">
          For research only, not investment advice. Market data may be delayed and filings can be restated; verify figures before acting. All figures in USD unless noted.
        </footer>
      </main>
    </div>
  );
}

function Metric({ label, value, detail, testId, positive }: { label: string; value: string; detail: string; testId: string; positive?: boolean }) {
  return (
    <div className="bg-[hsl(var(--card))] px-4 py-4 sm:px-5" data-testid={testId}>
      <div className="font-data text-[9px] uppercase leading-4 tracking-[0.08em] text-[hsl(var(--muted-foreground))]">{label}</div>
      <div className={`mt-2 font-data text-[clamp(1rem,2vw,1.25rem)] font-semibold tracking-[-0.04em] ${positive === true ? 'text-[hsl(145_47%_36%)]' : ''}`} data-testid={`${testId}-number`}>{value}</div>
      <div className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">{detail}</div>
    </div>
  );
}

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
