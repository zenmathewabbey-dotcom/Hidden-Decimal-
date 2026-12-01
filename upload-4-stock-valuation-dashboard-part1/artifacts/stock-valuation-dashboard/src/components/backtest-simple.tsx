import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { HORIZONS, PRIMARY_HORIZON, atHorizon, bucketFor, yearlyExcess, type BacktestJob, type BacktestRow } from '@/components/backtest-panel';
import { FORMULAS, simpleCall } from '@/lib/industry-formula';
import { rowIndustry } from '@/lib/scorecard';
import { downloadExport } from '@/lib/backtest-export';
import { customFetch } from '@workspace/api-client-react';
import { jobsFromPit, rowsMatchReport, type PitReport, type PitUniverse } from '@/lib/pit-backtest';
import PitSurvivorship from '@/components/pit-survivorship';
import { downloadPredictionSnapshots, importPredictionSnapshots, loadPredictionSnapshots } from '@/lib/prediction-ledger';
import { scanCohortPerformance, type CohortPerformance, type ScanCohort } from '@/lib/scan-performance';
import { buildModelIndex, summarizeModelIndex, CONFIDENCE_MULTIPLIER } from '@/lib/model-index';

type Props = {
  running: boolean;
  progress: { done: number; total: number; current: string | null };
  rows: BacktestRow[];
  onRun: (jobs: BacktestJob[], horizon: number, pit?: PitReport | null) => void;
  onStop: () => void;
  onOpen: (symbol: string, date: string) => void;
  note?: string | null;
  canResume?: boolean;
  onResume?: () => void;
  pit?: PitReport | null;
  blocked?: boolean;
};
type PitUniverseJob = { id: string; status: 'running' | 'completed' | 'failed'; percent: number; detail: string; result?: PitUniverse; error?: string };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString().slice(0, 10);
};
const money = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `$${v.toFixed(2)}`;
const points = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)} pts`;
const percent = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const ratePercent = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `${v.toFixed(1)}%`;
const intervalLabel = (ci: [number, number] | null) => ci ? `${ci[0].toFixed(0)}–${ci[1].toFixed(0)}%` : '—';

export default function BacktestSimple({ running, progress, rows, onRun, onStop, onOpen, note, canResume, onResume, pit, blocked }: Props) {
  const [marketDate, setMarketDate] = useState(yearsAgo(4));
  const [marketBand, setMarketBand] = useState<'large' | 'small' | 'both' | 'all'>('both');
  const [marketPreparing, setMarketPreparing] = useState(false);
  const [prepProgress, setPrepProgress] = useState<{ percent: number; detail: string } | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [scoreHorizon, setScoreHorizon] = useState(PRIMARY_HORIZON);
  const [snapshotMessage, setSnapshotMessage] = useState<string | null>(null);
  const snapshotImportRef = useRef<HTMLInputElement>(null);
  const today = new Date().toISOString().slice(0, 10);
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  useEffect(() => {
    if (running) setRunStartedAt((started) => started ?? Date.now());
    else setRunStartedAt(null);
  }, [running]);
  useEffect(() => {
    if (!running && !marketPreparing) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, marketPreparing]);
  const elapsedSeconds = runStartedAt ? Math.max(1, Math.floor((now - runStartedAt) / 1000)) : 0;
  const secondsPerCompany = runStartedAt && progress.done > 0 ? elapsedSeconds / progress.done : null;
  const estimatedSecondsLeft = secondsPerCompany == null ? null : Math.max(0, Math.ceil(secondsPerCompany * (progress.total - progress.done)));
  const timeLabel = (seconds: number) => seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)} min`;
  const at = useMemo(() => atHorizon(rows, PRIMARY_HORIZON), [rows]);
  const showPit = rowsMatchReport(pit, rows);
  const savedSnapshotCount = loadPredictionSnapshots().length;
  const scanPerformance = useMemo(() => ({
    Buy: scanCohortPerformance(rows, scoreHorizon, 'Buy'),
    'No call': scanCohortPerformance(rows, scoreHorizon, 'No call'),
  }), [rows, scoreHorizon]);
  const modelIndexCohorts = useMemo(() => buildModelIndex(rows, PRIMARY_HORIZON), [rows]);
  const modelIndex = useMemo(() => summarizeModelIndex(modelIndexCohorts), [modelIndexCohorts]);

  const runMarketScan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!marketDate || marketDate >= today || running || blocked || marketPreparing) return;
    setPrepError(null);
    setMarketPreparing(true);
    setPrepProgress({ percent: 0, detail: 'Starting historical SEC data lookup' });
    try {
      const bands = marketBand === 'both' ? ['large', 'small'] as const : [marketBand] as const;
      const tasks = await Promise.all(bands.map((band) =>
        customFetch<{ id: string }>('/api/backtest/universe-jobs', {
          method: 'POST',
          body: JSON.stringify({ date: marketDate, band, n: 0 }),
        })));
      let universes: PitUniverse[] = [];
      while (true) {
        await pause(1000);
        const statuses = await Promise.all(tasks.map((task) =>
          customFetch<PitUniverseJob>(`/api/backtest/universe-jobs/${encodeURIComponent(task.id)}`, { cache: 'no-store' })));
        const failed = statuses.find((status) => status.status === 'failed');
        if (failed) throw new Error(failed.error ?? 'The historical company list could not be loaded.');
        setPrepProgress({
          percent: Math.round(statuses.reduce((sum, status) => sum + status.percent, 0) / statuses.length),
          detail: statuses.find((status) => status.status === 'running')?.detail ?? 'Historical market list ready',
        });
        if (statuses.every((status) => status.status === 'completed' && status.result)) {
          universes = statuses.map((status) => status.result!);
          break;
        }
      }
      const report: PitReport = {
        band: marketBand === 'both' ? 'large+small' : marketBand,
        perDate: universes.reduce((sum, u) => sum + u.sampleSize, 0),
        universes,
        fullUniverse: true,
      };
      const jobs = jobsFromPit(report);
      if (!jobs.length) {
        setPrepError(`No priceable companies were found for ${marketDate}.`);
        return;
      }
      onRun(jobs, PRIMARY_HORIZON, report);
    } catch (error) {
      setPrepError((error as { data?: { error?: string } })?.data?.error
        ?? (error instanceof Error ? error.message : 'The historical company list could not be loaded.'));
    } finally {
      setMarketPreparing(false);
      setPrepProgress(null);
    }
  };

  const copy = async () => {
    const head = ['Ticker', 'Signal date', 'Tradable entry date', 'Industry', 'Signal price', 'Entry price', 'Value', 'Valuation', 'Overall call (quality adjusted)', 'Model version', 'Stock % a year', 'S&P 500 % a year', 'Vs S&P pts a year', 'Error'];
    const lines = at.map((row) => [
      row.symbol, row.asOf, row.predictionSnapshot?.entryDate ?? '', rowIndustry(row) ?? '', row.priceThen,
      row.predictionSnapshot?.entryPrice ?? '', row.base, simpleCall(row.base, row.priceThen),
      bucketFor(row, 'v2'), row.predictionSnapshot?.modelVersion ?? '', row.outcome?.annualizedPct,
      row.outcome?.benchmarkAnnualizedPct, yearlyExcess(row.outcome), row.error ?? '',
    ].map((value) => typeof value === 'number' ? (Math.round(value * 100) / 100).toString() : value ?? '').join('\t'));
    try {
      await navigator.clipboard.writeText([head.join('\t'), ...lines].join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be blocked by the browser; the table and JSON export remain available.
    }
  };

  return (
    <div className="backtest-simple">
      <section className="backtest-controls border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7" data-testid="historical-market-backtest">
        <div className="flex flex-col gap-1">
          <p className="backtest-eyebrow">Point-in-time scan</p>
          <h2 className="text-lg font-semibold tracking-[-0.02em]">Scan a market on a past date</h2>
          <p className="max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            Freeze the valuation using information available on the chosen date; simulated returns start at the next trading session's close. Compare returns with the S&amp;P 500. Companies without price histories are counted separately.
          </p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={downloadPredictionSnapshots} className="backtest-utility-button rounded-md border px-3 py-1.5 text-xs font-semibold" title="Export append-only research snapshots for backup or transfer to another browser">Export snapshots ({savedSnapshotCount})</button>
          <button type="button" onClick={() => snapshotImportRef.current?.click()} className="backtest-utility-button rounded-md border px-3 py-1.5 text-xs font-semibold" title="Merge a snapshot export from another browser without replacing existing records">Import snapshots</button>
          <input ref={snapshotImportRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import Hidden Decimal snapshots"
            onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              const result = importPredictionSnapshots(await file.text());
              setSnapshotMessage(result.error ?? `Imported ${result.imported}; skipped ${result.skipped} existing IDs. Existing records were not overwritten.`);
              input.value = '';
            }} />
          <span className="text-[10px] text-[hsl(var(--muted-foreground))]">Portable JSON backup; import merges by record ID.</span>
        </div>
        {snapshotMessage && <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]" role="status" data-testid="snapshot-import-status">{snapshotMessage}</p>}
        <form onSubmit={runMarketScan} className="mt-4 grid gap-3 sm:grid-cols-[minmax(170px,1fr)_minmax(170px,1fr)_auto] sm:items-end" data-testid="form-historical-market-backtest">
          <label className="block">
            <span className="field-label">Market coverage</span>
            <select className="field-input h-10" value={marketBand} onChange={(event) => setMarketBand(event.target.value as 'large' | 'small' | 'both' | 'all')} aria-label="Historical market size" data-testid="select-historical-market-band" disabled={running || marketPreparing}>
              <option value="both">All large + small caps</option>
              <option value="large">All large caps</option>
              <option value="small">All small caps</option>
              <option value="all">Full U.S. market</option>
            </select>
          </label>
          <label className="block">
            <span className="field-label">Valuation date</span>
            <input className="field-input h-10" type="date" value={marketDate} max={new Date(Date.now() - 86400000).toISOString().slice(0, 10)} onChange={(event) => setMarketDate(event.target.value)} aria-label="Historical market valuation date" data-testid="input-historical-market-date" disabled={running || marketPreparing} />
          </label>
          <button type="submit" className="backtest-run-button h-10 rounded-[7px] px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50" disabled={!marketDate || marketDate >= today || running || blocked || marketPreparing} data-testid="button-run-market-backtest">
            {marketPreparing ? 'Building historical universe…' : 'Scan and backtest'}
          </button>
        </form>
        <p className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Large caps use reported public float over $10bn; small caps use $300m–$2bn. Large + small excludes mid-caps; choose Full U.S. market to include all reported-float sizes.</p>
        {marketPreparing && prepProgress && <div className="mt-4" aria-live="polite" data-testid="pit-preparing">
          <div className="flex justify-between gap-3 text-xs"><span className="font-semibold">{prepProgress.detail}</span><span>{prepProgress.percent}%</span></div>
          <div className="mt-1 h-2 overflow-hidden rounded bg-[hsl(var(--muted))]" role="progressbar" aria-label="Preparing historical market list" aria-valuemin={0} aria-valuemax={100} aria-valuenow={prepProgress.percent}>
            <div className="h-full rounded bg-[hsl(var(--primary))] transition-[width] duration-500" style={{ width: `${prepProgress.percent}%` }} />
          </div>
          <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Progress updates as SEC data is processed; the time can vary with market size.</p>
        </div>}
        {running && <div className="mt-4" aria-live="polite">
          <div className="flex justify-between text-xs"><span className="font-semibold">Valuing {Math.min(progress.done + 1, progress.total)} of {progress.total}: {progress.current}…</span><span>{pct}%</span></div>
          <div className="mt-1 h-2 overflow-hidden rounded bg-[hsl(var(--muted))]" role="progressbar" aria-label="Valuing companies" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full rounded bg-[hsl(var(--primary))] transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">
            {progress.done < 3 || estimatedSecondsLeft == null
              ? `Elapsed ${timeLabel(elapsedSeconds)} · estimating completion time…`
              : `Elapsed ${timeLabel(elapsedSeconds)} · about ${timeLabel(estimatedSecondsLeft)} remaining`}
          </p>
          <button type="button" onClick={onStop} className="mt-2 rounded-md border border-[hsl(var(--card-border))] px-3 py-1 text-xs font-semibold">Stop scan</button>
        </div>}
        {canResume && onResume && <button type="button" onClick={onResume} className="mt-3 rounded-md border border-[hsl(var(--primary))] px-3 py-1.5 text-xs font-semibold">Resume backtest ({progress.total - progress.done} left)</button>}
        {note && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="backtest-note">{note}</p>}
        {blocked && !running && <p className="mt-2 text-xs" data-testid="backtest-blocked">A stock scan is running. The backtest can start once it finishes or is stopped.</p>}
        {prepError && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(var(--destructive))' }} data-testid="pit-error">{prepError}</p>}
      </section>

      {rows.length === 0 ? (
        <p className="px-5 py-8 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">
          {running ? 'Valuations will appear here as the historical scan progresses.' : 'Choose a past date and market coverage to start the backtest.'}
        </p>
      ) : (
        <div className="px-5 py-4 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Historical scan results</h3>
              <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">{at.length} company valuations · {PRIMARY_HORIZON}-year stock and S&amp;P 500 returns</p>
            </div>
            {!running && <div className="flex gap-2">
              <button type="button" onClick={copy} className="backtest-utility-button rounded-md border px-3 py-1.5 text-xs font-semibold">{copied ? 'Copied' : 'Copy results'}</button>
              <button type="button" onClick={() => downloadExport(rows)} className="backtest-utility-button rounded-md border px-3 py-1.5 text-xs font-semibold" title="Download every saved valuation with its inputs, forecasts, checks, and reason codes">Download JSON</button>
            </div>}
          </div>
          <section className="backtest-scorecard mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3 sm:p-4" aria-label="Scan performance summary" data-testid="scan-performance">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold">Call performance vs S&amp;P 500</h4>
                <p className="mt-0.5 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Equal-weight total returns from next-session entry; unfinished horizons are excluded.</p>
              </div>
              <div className="flex gap-1" role="group" aria-label="Performance holding period">
                {HORIZONS.map((h) => <button key={h} type="button" onClick={() => setScoreHorizon(h)}
                  aria-pressed={scoreHorizon === h}
                  className={`rounded border px-2.5 py-1 text-[11px] font-semibold ${scoreHorizon === h ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' : 'border-[hsl(var(--card-border))]'}`}>
                  {h} yr
                </button>)}
              </div>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {(['Buy', 'No call'] as ScanCohort[]).map((cohort) => <ScanPerformanceCard
                key={cohort} cohort={cohort} stats={scanPerformance[cohort]} horizon={scoreHorizon} percent={percent} intervalLabel={intervalLabel}
              />)}
            </div>
            <p className="mt-3 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
              The 95% interval is a cross-sectional Wilson interval for the observed share of companies beating the S&amp;P—not a probability of future outperformance. Companies in one scan can move together; this single-date scan cannot establish independent statistical evidence.
            </p>
          </section>
          <section className="mt-3 rounded-lg border border-[hsl(var(--card-border))] p-3 sm:p-4" aria-label="Model index pilot" data-testid="model-index-pilot">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold">Hidden Decimal model index · 3-year pilot</h4>
                <p className="mt-0.5 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
                  Eligible quality-adjusted Buy calls only; one basket per signal date, entered at the next session close. Results use completed stock and S&amp;P total returns before trading costs.
                </p>
              </div>
              <span className="rounded-full border px-2 py-1 text-[10px] font-semibold">{modelIndex.scoredCohorts}/{modelIndex.cohorts} signal dates scored</span>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <IndexPortfolioCard label="Equal-weight index" result={modelIndex.equalWeight} />
              <IndexPortfolioCard label="Confidence-tilted index" result={modelIndex.confidenceTilted} />
            </div>
            <p className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
              Confidence tilts are experimental score weights—not probabilities: High {CONFIDENCE_MULTIPLIER.High.toFixed(2)}×, Medium {CONFIDENCE_MULTIPLIER.Medium.toFixed(2)}×, Medium-low {CONFIDENCE_MULTIPLIER['Medium-low'].toFixed(2)}×, Low {CONFIDENCE_MULTIPLIER.Low.toFixed(2)}×; missing confidence uses 1.00×. Any Buy without a complete 3-year outcome leaves its whole signal-date basket unresolved rather than being silently dropped.
            </p>
            {modelIndexCohorts.length > 0 && <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[620px] text-[10px]" data-testid="model-index-cohorts">
                <thead className="text-left text-[hsl(var(--muted-foreground))]"><tr><th className="py-1 font-normal">Signal date</th><th className="font-normal">Eligible Buys</th><th className="font-normal">Unresolved</th><th className="font-normal">Equal-weight excess</th><th className="font-normal">Confidence-tilted excess</th></tr></thead>
                <tbody>{modelIndexCohorts.map((cohort) => <tr key={cohort.signalDate} className="border-t border-[hsl(var(--card-border))]">
                  <td className="py-1">{cohort.signalDate}</td><td>{cohort.signals}</td><td>{cohort.unresolved}</td>
                  <td>{cohort.equalWeight ? percent(cohort.equalWeight.excessPct) : '—'}</td>
                  <td>{cohort.confidenceTilted ? percent(cohort.confidenceTilted.excessPct) : '—'}</td>
                </tr>)}</tbody>
              </table>
            </div>}
            {modelIndex.signals === 0 && <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">No eligible Buy calls in this saved scan.</p>}
            {modelIndex.unresolved > 0 && <p className="mt-2 text-[10px] text-[hsl(var(--muted-foreground))]">{modelIndex.unresolved} eligible Buy outcome(s) are unfinished, missing, or incomplete.</p>}
            <p className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
              These summary values are the mean returns of scored signal-date baskets, not a compounded index-value series. A single date is one cohort, not evidence of a continuously rebalanced index or market-beating performance.
            </p>
          </section>
          {showPit && <PitSurvivorship report={pit} rows={at} horizon={PRIMARY_HORIZON} />}
          <div className="mt-3 overflow-x-auto">
            <table className="backtest-results-table w-full min-w-[1120px] text-left" data-testid="backtest-table">
              <thead className="text-[11px] text-[hsl(var(--muted-foreground))]"><tr>
                <th className="px-2 py-1 font-normal">Company</th><th className="px-2 py-1 font-normal">Signal date</th><th className="px-2 py-1 font-normal">Entry date</th><th className="px-2 py-1 font-normal">Industry</th>
                <th className="px-2 py-1 text-right font-normal">Signal price</th><th className="px-2 py-1 text-right font-normal">Entry price</th><th className="px-2 py-1 text-right font-normal">Value</th>
                <th className="px-2 py-1 font-normal">Valuation</th><th className="px-2 py-1 font-normal">Overall call</th>
                <th className="px-2 py-1 text-right font-normal">Stock / yr</th><th className="px-2 py-1 text-right font-normal">S&amp;P / yr</th>
                <th className="px-2 py-1 text-right font-normal">Vs S&amp;P</th><th />
              </tr></thead>
              <tbody>{at.map((row) => {
                const excess = yearlyExcess(row.outcome);
                const industry = rowIndustry(row);
                return <tr key={`${row.symbol}@${row.asOf}`} className="border-t border-[hsl(var(--card-border))] text-right transition-colors">
                  <td className="px-2 py-1 text-left font-sans font-semibold">{row.symbol}{row.error && <div className="text-[9px] font-normal text-[hsl(var(--destructive))]">{row.error}</div>}</td>
                  <td className="px-2 py-1 text-left">{row.asOf}</td><td className="px-2 py-1 text-left">{row.predictionSnapshot?.entryDate ?? '—'}</td>
                  <td className="px-2 py-1 text-left font-sans">{industry ? FORMULAS[industry].name : '—'}</td>
                  <td className="px-2 py-1">{money(row.priceThen)}</td><td className="px-2 py-1">{money(row.predictionSnapshot?.entryPrice)}</td><td className="px-2 py-1">{money(row.base)}</td>
                  <td className="px-2 py-1 text-left font-sans">{simpleCall(row.base, row.priceThen)}</td><td className="px-2 py-1 text-left font-sans">{bucketFor(row, 'v2')}</td>
                  <td className="px-2 py-1">{row.outcome?.annualizedPct != null ? `${row.outcome.annualizedPct.toFixed(1)}%` : '—'}</td>
                  <td className="px-2 py-1">{row.outcome?.benchmarkAnnualizedPct != null ? `${row.outcome.benchmarkAnnualizedPct.toFixed(1)}%` : '—'}</td>
                  <td className="px-2 py-1 font-semibold">{points(excess)}</td>
                  <td className="px-2 py-1 text-left" data-report-exclude><button type="button" onClick={() => onOpen(row.symbol, row.asOf)} disabled={running} className="text-[hsl(var(--accent))] disabled:opacity-40">Open</button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function IndexPortfolioCard({ label, result }: {
  label: string;
  result: { totalReturnPct: number | null; benchmarkReturnPct: number | null; excessPct: number | null };
}) {
  return <article className="rounded-md border border-[hsl(var(--card-border))] p-3">
    <h5 className="text-xs font-semibold">{label}</h5>
    {result.totalReturnPct == null
      ? <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">No fully resolved three-year signal-date baskets yet.</p>
      : <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Basket total return</dt><dd className="font-semibold">{result.totalReturnPct >= 0 ? '+' : ''}{result.totalReturnPct.toFixed(1)}%</dd></div>
        <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">S&amp;P 500</dt><dd className="font-semibold">{result.benchmarkReturnPct == null ? '—' : `${result.benchmarkReturnPct >= 0 ? '+' : ''}${result.benchmarkReturnPct.toFixed(1)}%`}</dd></div>
        <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Excess</dt><dd className="font-semibold">{result.excessPct == null ? '—' : `${result.excessPct >= 0 ? '+' : ''}${result.excessPct.toFixed(1)} pts`}</dd></div>
      </dl>}
  </article>;
}

function ScanPerformanceCard({
  cohort, stats, horizon, percent, intervalLabel,
}: {
  cohort: ScanCohort;
  stats: CohortPerformance;
  horizon: number;
  percent: (value: number | null | undefined) => string;
  intervalLabel: (interval: [number, number] | null) => string;
}) {
  const noCall = cohort === 'No call';
  return <article className={`scan-performance-card rounded-md border border-[hsl(var(--card-border))] p-3 ${noCall ? 'scan-performance-no-call' : 'scan-performance-buy'}`} data-testid={`scan-performance-${noCall ? 'no-call' : 'buy'}`}>
    <div className="flex items-baseline justify-between gap-2">
      <h5 className="text-xs font-semibold">{noCall ? 'No-call diagnostic cohort' : 'Buy calls'}</h5>
      <span className="text-[10px] text-[hsl(var(--muted-foreground))]">{stats.n} of {stats.groupSize} complete · {horizon}-year</span>
    </div>
    {stats.n === 0 ? <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">No complete {horizon}-year return observations in this group.</p> : <>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Equal-weight stock total return</dt><dd className="mt-0.5 font-semibold">{percent(stats.avgTotalReturnPct)}</dd></div>
                <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Matched S&amp;P 500 total return</dt><dd className="mt-0.5 font-semibold">{percent(stats.avgBenchmarkReturnPct)}</dd></div>
        <div><dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Average excess return</dt><dd className={`mt-0.5 font-semibold ${stats.avgExcessPct != null && stats.avgExcessPct >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{percent(stats.avgExcessPct)}</dd></div>
        <div>
          <dt className="text-[10px] text-[hsl(var(--muted-foreground))]">Stocks beating S&amp;P (95% interval)</dt>
          <dd className="mt-0.5 font-semibold">
            {stats.beatCount}/{stats.n} · {ratePercent(stats.beatRatePct)} <span className="font-normal text-[hsl(var(--muted-foreground))]">({intervalLabel(stats.beatRateCi95Pct)})</span>
          </dd>
        </div>
      </dl>
      {stats.incomplete > 0 && <p className="mt-2 text-[10px] text-[hsl(var(--muted-foreground))]">{stats.incomplete} unfinished or incomplete outcomes excluded.</p>}
    </>}
    {noCall && <p className="mt-2 text-[10px] text-[hsl(var(--muted-foreground))]">Diagnostic only; this group is not an investable strategy. Hold calls are kept separate.</p>}
  </article>;
}
