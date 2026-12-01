import { useMemo, useState } from 'react';
import { Check, Save } from 'lucide-react';
import {
  appendResearchSnapshot, latestSnapshotPair, loadResearchSnapshots, persistResearchSnapshots,
  snapshotDelta, type ResearchSnapshot,
} from '@/lib/research-history';
import { directionalExpectation, type ForecastBasis } from '@/lib/directional-expectation';

type CurrentResearch = Omit<ResearchSnapshot, 'id' | 'symbol' | 'savedAt'>;
type Props = {
  symbol: string;
  current: CurrentResearch;
  impliedGrowthPct: number | null;
  impliedMarginPct: number | null;
  forecastBasis: ForecastBasis;
};

const metrics = [
  { key: 'price', label: 'Market price', format: (v: number) => `$${v.toFixed(2)}`, delta: (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}` },
  { key: 'revenueB', label: 'Revenue (USD bn)', format: (v: number) => `$${v.toFixed(1)}bn`, delta: (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(1)}bn` },
  { key: 'reportedMarginPct', label: 'Reported operating margin', format: (v: number) => `${v.toFixed(1)}%`, delta: (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} pp` },
  { key: 'forecastGrowthPct', label: 'Model starting revenue growth', format: (v: number) => `${v.toFixed(1)}%`, delta: (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} pp` },
  { key: 'forecastMarginPct', label: 'Model final-year operating margin', format: (v: number) => `${v.toFixed(1)}%`, delta: (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} pp` },
  { key: 'modelValue', label: 'Model value per share', format: (v: number) => `$${v.toFixed(2)}`, delta: (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}` },
] as const;

export default function ResearchChangePanel({ symbol, current, impliedGrowthPct, impliedMarginPct, forecastBasis }: Props) {
  const [history, setHistory] = useState(loadResearchSnapshots);
  const [message, setMessage] = useState('');
  const pair = useMemo(() => latestSnapshotPair(history, symbol), [history, symbol]);

  function save() {
    const snapshot: ResearchSnapshot = {
      ...current, symbol: symbol.toUpperCase(), id: crypto.randomUUID(), savedAt: new Date().toISOString(),
    };
    const next = appendResearchSnapshot(history, snapshot);
    if (!persistResearchSnapshots(next)) {
      setMessage('This browser could not save the snapshot. Existing records were not changed.');
      return;
    }
    setHistory(next);
    setMessage('Saved a research snapshot in this browser.');
  }

  const growthGap = impliedGrowthPct != null && current.forecastGrowthPct != null
    ? impliedGrowthPct - current.forecastGrowthPct : null;
  const marginGap = impliedMarginPct != null && current.forecastMarginPct != null
    ? impliedMarginPct - current.forecastMarginPct : null;
  const direction = directionalExpectation(impliedGrowthPct, current.forecastGrowthPct, forecastBasis);
  const primary = growthGap == null && marginGap == null ? 'The expectation gap cannot be calculated from the available inputs.'
    : Math.abs(growthGap ?? 0) >= Math.abs(marginGap ?? 0)
      ? `The largest modeled gap is revenue growth: the market-implied rate is ${growthGap! >= 0 ? 'above' : 'below'} the model's starting rate by ${Math.abs(growthGap!).toFixed(1)} percentage points.`
      : `The largest modeled gap is operating margin: the market-implied endpoint is ${marginGap! >= 0 ? 'above' : 'below'} the model's endpoint by ${Math.abs(marginGap!).toFixed(1)} percentage points.`;

  return <div className="grid gap-4 lg:grid-cols-2" data-testid="research-change-panel">
    <section className="px-5 py-5 sm:px-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="section-label">Change log</div><h2 className="mt-2 text-lg font-semibold">What changed since the last saved snapshot?</h2></div>
        <button type="button" onClick={save} className="inline-flex items-center gap-2 rounded-md border border-[hsl(var(--card-border))] px-3 py-2 text-xs font-semibold hover:bg-[hsl(var(--muted)/.45)]">
          {message.startsWith('Saved') ? <Check size={14} /> : <Save size={14} />} Save this research
        </button>
      </div>
      {pair.current && pair.previous ? <>
        <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">
          Saved {new Date(pair.previous.savedAt).toLocaleDateString()} → {new Date(pair.current.savedAt).toLocaleDateString()}
          {' · '}financial periods {pair.previous.reportedPeriodEnd ?? 'not available'} → {pair.current.reportedPeriodEnd ?? 'not available'}
          {' · '}manually saved, not necessarily quarter-over-quarter.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[440px] text-left text-xs">
            <thead><tr className="border-b border-[hsl(var(--card-border))] text-[hsl(var(--muted-foreground))]"><th className="py-2 pr-3">Metric</th><th className="py-2 pr-3">Previous</th><th className="py-2 pr-3">Current</th><th className="py-2">Change</th></tr></thead>
            <tbody>{metrics.map((m) => {
              const prev = pair.previous![m.key];
              const now = pair.current![m.key];
              const delta = snapshotDelta(now, prev);
              return <tr key={m.key} className="border-b border-[hsl(var(--card-border))]/60">
                <th className="py-2 pr-3 font-medium">{m.label}</th>
                <td className="py-2 pr-3 font-data">{prev == null ? '—' : m.format(prev)}</td>
                <td className="py-2 pr-3 font-data">{now == null ? '—' : m.format(now)}</td>
                <td className="py-2 font-data">{delta == null ? '—' : m.delta(delta)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </> : <p className="mt-3 text-sm leading-6 text-[hsl(var(--muted-foreground))]">{pair.current ? 'One snapshot is saved. Save another report later to compare changes; no prior quarter is inferred.' : 'No saved baseline yet. Save this report to start a dated comparison.'}</p>}
      <p className="mt-3 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{message || 'Snapshots are stored in this browser only. Analyst EPS revisions and CapEx guidance are not included unless separately sourced.'}</p>
    </section>
    <section className="border-t border-[hsl(var(--card-border))] px-5 py-5 sm:px-7 lg:border-l lg:border-t-0">
      <div className="section-label">Expectation gap</div><h2 className="mt-2 text-lg font-semibold">Market-implied vs. model forecast</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-md border border-[hsl(var(--card-border))] p-3"><div className="text-xs text-[hsl(var(--muted-foreground))]">Revenue growth · market-implied / model starting</div><div className="mt-1 font-data text-sm">{impliedGrowthPct == null ? 'Not available' : `${impliedGrowthPct.toFixed(1)}%`} / {current.forecastGrowthPct == null ? 'Not available' : `${current.forecastGrowthPct.toFixed(1)}%`}</div></div>
        <div className="rounded-md border border-[hsl(var(--card-border))] p-3"><div className="text-xs text-[hsl(var(--muted-foreground))]">Operating margin · market-implied / model final year</div><div className="mt-1 font-data text-sm">{impliedMarginPct == null ? 'Not available' : `${impliedMarginPct.toFixed(1)}%`} / {current.forecastMarginPct == null ? 'Not available' : `${current.forecastMarginPct.toFixed(1)}%`}</div></div>
      </div>
      <div className="mt-3 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--muted)/.22)] p-3" data-testid="directional-expectation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="section-label">Directional read · not a Buy/Hold/Sell call</div>
          {direction.direction !== 'unavailable' && <div className="font-data text-xs">
            {direction.marketGrowthPct!.toFixed(1)}% market-implied vs. {direction.forecastGrowthPct!.toFixed(1)}% forecast
          </div>}
        </div>
        <div className="mt-1 text-sm font-semibold">{direction.title}</div>
        <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{direction.detail}</p>
      </div>
      <p className="mt-3 text-sm leading-6">{primary}</p>
      <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">Reverse-valuation estimates depend on this model’s required return, forecast path and exit assumptions; they are not a direct observation of investor expectations. This directional read is conditional on the selected forecast and is not calibrated to predict returns.</p>
    </section>
  </div>;
}
