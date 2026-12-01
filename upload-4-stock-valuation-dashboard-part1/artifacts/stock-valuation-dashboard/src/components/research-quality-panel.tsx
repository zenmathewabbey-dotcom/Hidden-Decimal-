import { useEffect, useMemo, useState } from 'react';
import { customFetch } from '@workspace/api-client-react';
import { forecastAccuracy, type BacktestRow } from '@/components/backtest-panel';
import { loadPredictionSnapshots } from '@/lib/prediction-ledger';
import { summarizeScanAttempts } from '@/lib/scan-reliability';
import type { ScanBand, ScanState } from '@/components/scanner-panel';
import type { CompanyProfile } from '@workspace/api-client-react';

type Source = { field: string; tag: string; filed: string; periodEnd: string; url: string; unit?: string; provider?: 'sec' | 'yahoo' };
type LedgerStatus = {
  guard: 'installed' | 'unavailable';
  chain: { ok: boolean; checked: number; reason: string | null };
  cohorts: { cohort: string; band: string; total: number }[];
  scanReliability?: {
    recordedRuns: number;
    recordedRows: number;
    dataFailures: number;
    valuationNoCalls: number;
    retryAttempts: number;
    retryTrackedRows: number;
    latestRecordedAt: string | null;
  };
};
type Props = {
  active: boolean;
  sources: Source[];
  profile?: CompanyProfile | null;
  savedScans: Record<ScanBand, ScanState | null>;
  backtestRows: BacktestRow[];
};
type Check = {
  title: string;
  state: 'Passed' | 'Measured' | 'Partial' | 'Not measured' | 'Blocked';
  evidence: string;
  releaseGate: string;
  nextStep: string;
};

const stateClass: Record<Check['state'], string> = {
  Passed: 'border-emerald-500/40 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300',
  Measured: 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300',
  Partial: 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300',
  'Not measured': 'border-[hsl(var(--card-border))] bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
  Blocked: 'border-destructive/40 bg-destructive/5 text-destructive',
};
const stateLabel: Record<Check['state'], string> = {
  Passed: 'Gate validated',
  Measured: 'Metric tracked · not validated',
  Partial: 'Evidence partial',
  'Not measured': 'Not assessed',
  Blocked: 'Tracking unavailable',
};
const fmt = (x: number | null | undefined, digits = 1) => x == null || !Number.isFinite(x)
  ? '—'
  : x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export default function ResearchQualityPanel({ active, sources, profile, savedScans, backtestRows }: Props) {
  const [ledger, setLedger] = useState<LedgerStatus | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [snapshotCount, setSnapshotCount] = useState(0);
  const [scanTelemetry, setScanTelemetry] = useState(() => summarizeScanAttempts());

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setSnapshotCount(loadPredictionSnapshots().length);
    customFetch<LedgerStatus>('/api/ledger/status')
      .then((result) => { if (!cancelled) { setLedger(result); setLedgerError(null); } })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLedger(null);
          setLedgerError((error as { data?: { error?: string } })?.data?.error ?? (error instanceof Error ? error.message : 'Forward-test status unavailable.'));
        }
      });
    return () => { cancelled = true; };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const refresh = () => setScanTelemetry(summarizeScanAttempts());
    refresh();
    window.addEventListener('hidden-decimal-scan-attempts-changed', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('hidden-decimal-scan-attempts-changed', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [active]);

  const sourceComplete = sources.filter((source) => !!source.url && !!source.tag && !!source.filed && !!source.periodEnd && !!source.unit).length;
  const fallbackCount = sources.filter((source) => source.provider === 'yahoo').length;
  const historicalInputs = [
    ...(profile?.revenueHistory ?? []),
    ...(profile?.operatingMarginHistory ?? []),
    ...(profile?.operatingHistory ?? []),
    ...(profile?.taxHistory ?? []),
    ...(profile?.dilutedShareHistory ?? []),
  ];
  const tracedHistoricalInputs = historicalInputs.filter((row) => !!row.sources?.length).length;
  const accuracy = useMemo(() => forecastAccuracy(backtestRows).find((group) => group.label === 'All') ?? null, [backtestRows]);
  const scans = Object.values(savedScans).filter((scan): scan is ScanState => !!scan);
  const latestScan = [...scans].sort((a, b) => (b.finishedAt ?? b.startedAt ?? '').localeCompare(a.finishedAt ?? a.startedAt ?? ''))[0] ?? null;
  const expected = latestScan?.universeCount ?? latestScan?.jobs.length ?? 0;
  const failed = latestScan?.rows.filter((row) => !!row.error).length ?? 0;
  const noCalls = latestScan?.rows.filter((row) => !row.error && (row.overallCall ?? row.call) === 'No call').length ?? 0;
  const scanFinished = !!latestScan?.finishedAt && latestScan.rows.length === expected && latestScan.idx >= latestScan.jobs.length;
  const scoredRows = backtestRows.filter((row) => row.outcome && row.outcome.complete !== false).length;
  const unresolvedRows = backtestRows.filter((row) => row.outcome?.complete === false || row.error).length;
  const cohortCount = ledger?.cohorts.filter((cohort) => cohort.band !== 'review').reduce((sum, cohort) => sum + cohort.total, 0) ?? 0;
  const reliability = ledger?.scanReliability;
  const scanHistory = scanTelemetry;
  const scanReliabilityPassed = scanHistory.runs90d >= 100
    && scanHistory.running90d === 0
    && (scanHistory.completionRate90d ?? 0) >= 0.99
    && (scanHistory.providerFailureRate90d ?? 1) < 0.01;
  const checks: Check[] = [
    {
      title: 'Input provenance',
      state: sources.length ? 'Partial' : 'Not measured',
      evidence: sources.length
        ? `${sourceComplete} of ${sources.length} displayed filing/fundamental sources have a link, tag, dates, and native unit; ${fallbackCount} use the unverified Yahoo fallback. Period-level sources are attached to ${tracedHistoricalInputs} of ${historicalInputs.length} annual revenue, margin, reinvestment, tax, and diluted-share observations. Other derived inputs are not yet fully linked.`
        : 'Load a company to inspect its source records. The current source panel covers reported fundamentals, not every derived assumption.',
      releaseGate: 'Pass only at 100% coverage of material inputs and derived assumptions, each linked to its source or formula, dates, units, freshness, and fallback status.',
      nextStep: 'Trace every remaining model input and derived assumption; show the numerator and denominator for complete lineage.',
    },
    {
      title: 'Forecast accuracy',
      state: accuracy ? 'Measured' : 'Not measured',
      evidence: accuracy
        ? `${accuracy.n} historical rows. Revenue MAE ${fmt((accuracy.revMae ?? NaN) * 100)}% vs ${fmt((accuracy.revNaiveMae ?? NaN) * 100)}% no-change; margin MAE ${fmt(accuracy.marginMae)} vs ${fmt(accuracy.marginNaiveMae)} points; implied operating-income error ${fmt((accuracy.operatingIncomeMae ?? NaN) * 100)}% of starting revenue vs ${fmt((accuracy.operatingIncomeNaiveMae ?? NaN) * 100)}% baseline.`
        : 'No eligible historical forecasts with later reported outcomes are loaded. The backtest compares revenue, margin, and implied operating income against a no-change baseline.',
      releaseGate: 'At least 30 matured forecasts in each reported horizon/business-type group; show bias and MAE versus a naive baseline, with uncertainty on the difference. Pass only when holdout error is not worse than baseline.',
      nextStep: 'Collect more matured outcomes, add bias and uncertainty intervals, and report each horizon and business type separately.',
    },
    {
      title: 'Reproducible research',
      state: ledger?.chain.ok && cohortCount > 0 ? 'Partial' : snapshotCount > 0 ? 'Partial' : 'Blocked',
      evidence: ledger
        ? `${snapshotCount} historical prediction snapshots in this browser; ${cohortCount} server-recorded forward calls; hash chain ${ledger.chain.ok ? 'intact' : 'broken'} across ${ledger.chain.checked} records. Portable JSON export/import is available, but historical snapshots are not automatically synced server-side.`
        : `${snapshotCount} historical snapshots in this browser. Portable JSON export/import is available; automatic server sync is not. Forward ledger status is unavailable${ledgerError ? `: ${ledgerError}` : ''}.`,
      releaseGate: 'Every record is immutable and retrievable by ID from a second browser, with exact inputs, assumptions, sources, result, and model version.',
      nextStep: 'Add authenticated record ownership and server-side immutable storage; keep portable export/import until sync is safe.',
    },
    {
      title: 'Decision-grade backtests',
      state: backtestRows.length ? 'Partial' : 'Not measured',
      evidence: `${backtestRows.length} historical rows loaded; ${scoredRows} have complete outcomes; ${unresolvedRows} are unresolved or failed. Point-in-time universe support exists, but delisted proceeds and trading costs are not fully represented.`,
      releaseGate: 'Pass only when point-in-time inputs/universe, delisted outcomes, dividends, trading costs, liquidity, SPY/simple benchmarks, and untouched dates are covered and missing outcomes are disclosed.',
      nextStep: 'Complete delisted-stock and cost treatment, then publish coverage counts for every test period and benchmark.',
    },
    {
      title: 'Uncertainty calibration',
      state: 'Not measured',
      evidence: 'Scenario ranges are displayed as model scenarios. Their coverage has not been calibrated against enough later observed outcomes to call them confidence intervals or probabilities.',
      releaseGate: 'For each horizon, collect at least 100 matured forecasts and publish empirical 80%/90% range coverage with confidence intervals on untouched outcomes.',
      nextStep: 'Keep ranges labeled as scenarios until the required forecast outcomes mature and coverage is measured.',
    },
    {
      title: 'Scan reliability',
      state: scanReliabilityPassed ? 'Passed' : scanHistory.runs90d ? 'Measured' : reliability?.recordedRuns ? 'Partial' : latestScan ? scanFinished ? 'Partial' : 'Blocked' : 'Not measured',
      evidence: latestScan
        ? `${latestScan.band} latest local scan ${scanFinished ? 'finished' : 'did not finish'}: ${latestScan.rows.length} of ${expected} rows present, ${failed} final data lookup failures, ${noCalls} valuation no-calls. All-attempt history in this browser (last 90 days): ${scanHistory.runs90d} attempts; ${scanHistory.completed90d} completed, ${scanHistory.interrupted90d} interrupted, ${scanHistory.failed90d} failed, ${scanHistory.running90d} running; ${scanHistory.completionRate90d == null ? 'completion rate not available' : `${fmt(scanHistory.completionRate90d * 100)}% completed`}; ${scanHistory.retries90d} retries, ${scanHistory.providerFailures90d} final failed company lookups across ${scanHistory.processedRows90d} rows${scanHistory.providerFailureRate90d == null ? '' : ` (${fmt(scanHistory.providerFailureRate90d * 100, 2)}%)`}, ${scanHistory.noCalls90d} valuation no-calls. ${reliability ? `Forward-test ledger: ${reliability.recordedRuns} completed cohorts (not an all-attempt denominator).` : ''} Browser-local history starts with instrumented runs and is not cross-browser.`
        : reliability
          ? `All-attempt history in this browser (last 90 days): ${scanHistory.runs90d} attempts. Forward-test ledger has ${reliability.recordedRuns} recorded completed cohorts, ${reliability.recordedRows} company rows, ${reliability.dataFailures} failed lookups, ${reliability.valuationNoCalls} valuation no-calls; it is not the all-attempt denominator. Browser-local reliability history is not cross-browser.`
        : scanHistory.runs90d
          ? `All-attempt history in this browser (last 90 days): ${scanHistory.runs90d} attempts; ${scanHistory.completed90d} completed, ${scanHistory.interrupted90d} interrupted, ${scanHistory.failed90d} failed, ${scanHistory.running90d} running; ${scanHistory.completionRate90d == null ? 'completion rate not available' : `${fmt(scanHistory.completionRate90d * 100)}% completed`}; ${scanHistory.retries90d} retries, ${scanHistory.providerFailures90d} final failed lookups across ${scanHistory.processedRows90d} rows${scanHistory.providerFailureRate90d == null ? '' : ` (${fmt(scanHistory.providerFailureRate90d * 100, 2)}%)`}, ${scanHistory.noCalls90d} no-calls. History is browser-local and includes only instrumented runs.`
        : 'No instrumented scan attempts yet. New starts, resumes, interruptions, retries, final lookup failures, and valuation no-calls will be recorded in this browser.',
      releaseGate: 'Retain every started run and attempt; over a rolling 90 days require at least 100 runs, ≥99% completion after retries, and <1% unresolved provider failures.',
      nextStep: 'Persist interrupted runs and provider-attempt telemetry, then accumulate the 90-day sample before evaluating the thresholds.',
    },
  ];
  const passed = checks.filter((check) => check.state === 'Passed').length;
  const measured = checks.filter((check) => check.state === 'Measured').length;

  return (
    <section className="mx-auto w-full max-w-6xl px-4 pb-8 sm:px-6" data-testid="research-quality">
      <div className="rounded-xl border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-5 sm:p-7">
        <p className="section-label">Research quality</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">Research evidence coverage</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">
              This measures how completely we have verified and recorded the research process. It is not a rating of whether the model is useful, whether a specific report is correct, or whether picks beat the market.
            </p>
          </div>
          <div className="rounded-lg border border-[hsl(var(--card-border))] px-4 py-3 text-right">
            <div className="font-data text-2xl font-semibold">{passed} / {checks.length}</div>
            <div className="text-xs text-[hsl(var(--muted-foreground))]">evidence gates validated</div>
            <div className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">{measured} metrics tracked · validation still open</div>
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--muted))] px-4 py-3 text-sm leading-6">
          <strong>How to read this:</strong> “Not assessed” means there is not enough recorded evidence to judge that area. “Evidence partial” means only some inputs or runs are tracked. Neither means the model failed at research; it means we cannot yet verify that part of the process.
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {checks.map((check) => (
            <article key={check.title} className="rounded-lg border border-[hsl(var(--card-border))] p-4" data-testid={`quality-${check.title.toLowerCase().replaceAll(' ', '-')}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{check.title}</h2>
                <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${stateClass[check.state]}`}>{stateLabel[check.state]}</span>
              </div>
              <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{check.evidence}</p>
              <div className="mt-3 border-t border-[hsl(var(--card-border))] pt-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Release gate</div>
                <p className="mt-1 text-xs leading-5">{check.releaseGate}</p>
                <div className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Next measurable step</div>
                <p className="mt-1 text-xs leading-5">{check.nextStep}</p>
              </div>
            </article>
          ))}
        </div>
        <p className="mt-5 border-t border-[hsl(var(--card-border))] pt-4 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
          A green gate means the stated verification standard has been met. This page reports verification coverage, not a score for the model’s research ability or stock-picking performance. Three-year strategy returns are scored separately, and outcome-dependent checks stay open until enough observations mature.
        </p>
      </div>
    </section>
  );
}
