import { useCallback, useEffect, useMemo, useState } from 'react';
import { getMetaLabelingData } from '@workspace/api-client-react';
import type { MetaLabelEntry } from '@workspace/api-client-react';
import { RefreshCw } from 'lucide-react';
import { evaluateMetaLabeler } from '@/lib/meta-labeling';

type Dataset = { asOf: string; horizonDays: number; benchmark: string; entries: MetaLabelEntry[] };
const pct = (value: number | null | undefined) => value == null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
const rate = (value: number) => `${(value * 100).toFixed(1)}%`;

export default function MetaLabelingPanel({ active }: { active: boolean }) {
  const [data, setData] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelVersion, setModelVersion] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getMetaLabelingData();
      setData(result);
      const versions = [...new Set([...result.entries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).map((entry) => entry.modelVersion))];
      setModelVersion((current) => current && versions.includes(current) ? current : versions[0] ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The forward-test dataset could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (active && !data && !loading && !error) void load(); }, [active, data, loading, error, load]);

  const versions = useMemo(() => [...new Set([...(data?.entries ?? [])].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).map((entry) => entry.modelVersion))], [data]);
  const result = useMemo(() => data && modelVersion ? evaluateMetaLabeler(data.entries, modelVersion) : null, [data, modelVersion]);

  return (
    <section className="mt-4 rounded-lg border border-[hsl(var(--card-border))] bg-white/70 p-4 sm:p-5" data-testid="meta-labeling-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Experimental · not used in calls</p>
          <h2 className="mt-1 text-lg font-semibold">Meta-labeling challenger</h2>
          <p className="mt-1 max-w-3xl text-sm leading-5 text-[hsl(var(--muted-foreground))]">
            Tests whether recorded large-cap Buy calls can be filtered using information known on the call date. It cannot create a direction, fill missing valuation data, or change production calls.
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="flex h-8 items-center gap-1.5 rounded border border-[hsl(var(--card-border))] px-2.5 text-xs font-semibold disabled:opacity-50" data-testid="button-refresh-meta-labeling">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh data
        </button>
      </div>

      {loading && <p className="mt-3 text-sm" role="status">Loading recorded calls and matured outcomes…</p>}
      {error && <p className="mt-3 text-sm text-[hsl(var(--destructive))]" role="alert">{error}</p>}
      {!loading && !error && data && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <span>Forward-test data through {new Date(data.asOf).toLocaleDateString()}</span>
            <span>Target: {data.horizonDays}-day excess return vs {data.benchmark}</span>
            {versions.length > 0 && (
              <label className="flex items-center gap-2">
                Primary model
                <select value={modelVersion} onChange={(event) => setModelVersion(event.target.value)} className="rounded border border-[hsl(var(--card-border))] bg-white px-2 py-1">
                  {versions.map((version) => <option key={version} value={version}>{version}</option>)}
                </select>
              </label>
            )}
          </div>

          {!result ? <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">No large-cap Buy calls are recorded yet. Finish a large-cap scan, record its calls above, and let the 365-day outcomes mature before this challenger can be tested.</p> : (
            <>
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-5">
                <div className="rounded border border-[hsl(var(--card-border))] p-2">Recorded Buy calls <strong className="block text-base">{result.buyCalls}</strong></div>
                <div className="rounded border border-[hsl(var(--card-border))] p-2">Completed, feature-complete <strong className="block text-base">{result.resolved - result.missingFeatures}</strong></div>
                <div className="rounded border border-[hsl(var(--card-border))] p-2">Pending outcomes <strong className="block text-base">{result.pending}</strong></div>
                <div className="rounded border border-[hsl(var(--card-border))] p-2">Unresolved <strong className="block text-base">{result.unresolved}</strong></div>
                <div className="rounded border border-[hsl(var(--card-border))] p-2">Manual resolutions included <strong className="block text-base">{result.manual}</strong></div>
              </div>
              {result.status === 'insufficient' ? (
                <div className="mt-3 rounded-md border border-[hsl(38_70%_66%)] bg-[hsl(42_80%_94%)] p-3 text-sm" data-testid="meta-labeling-readiness">
                  <strong>Challenger not fitted.</strong> {result.reason}
                  {result.missingFeatures > 0 && <span> {result.missingFeatures} scored calls lack required point-in-time features.</span>}
                  <p className="mt-1 text-xs">The model uses completed forward-test outcomes, including manually resolved delistings; unresolved outcomes are excluded. Record monthly calls and let outcomes mature before interpreting this experiment.</p>
                </div>
              ) : (
                <div className="mt-3 rounded-md border border-[hsl(var(--card-border))] p-3" data-testid="meta-labeling-result">
                  <p className="text-sm font-semibold">One purged chronological holdout · starts {result.holdoutStart} · {result.holdoutCohorts} months</p>
                  <p className="mt-1 text-sm">All Buy calls: mean excess {pct(result.baselineMeanExcess)}, positive {rate(result.baselineWinRate)}. Model&apos;s top half: mean excess {pct(result.selectedMeanExcess)}, positive {rate(result.selectedWinRate)}; {result.selectedN}/{result.holdoutN} calls selected.</p>
                  <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Difference in mean excess: {pct(result.lift)}. This is a single exploratory split, before trading costs, with a 12-month label; it is not a calibrated probability or evidence to promote the model.</p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
