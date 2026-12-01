import { useState } from 'react';
import type { ConsensusPath, ManualForecast } from '@/lib/forecasts';

// R17: the next three years, the way an analyst sets them: your own forecast (from guidance or research), else analyst
// consensus revenue, else the company's record. Shows what the model uses next to what consensus says.

const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const parse = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

type Props = {
  symbol: string;
  consensus: ConsensusPath;
  manual: ManualForecast | null;
  label: string;
  detail: string;
  /** What the cash-flow model uses for years 1–3: growth and operating margin, %. */
  modelRows: { year: number; growthPct: number; marginPct: number }[];
  /** End of the latest annual report: year 1 is the fiscal year after it. A forecast cannot be saved without it. */
  anchorEnd: string | null;
  stale?: boolean;
  onSave: (f: ManualForecast | null) => void;
};

export default function NearTermPanel({ symbol, consensus, manual, label, detail, modelRows, anchorEnd, stale = false, onSave }: Props) {
  const init = (xs: (number | null)[] | undefined) => [0, 1, 2].map((i) => (xs?.[i] == null ? '' : String(xs[i])));
  const [growth, setGrowth] = useState<string[]>(init(manual?.growthPct));
  const [margin, setMargin] = useState<string[]>(init(manual?.marginPct));
  const [note, setNote] = useState(manual?.note ?? '');
  const rows = consensus.rows;
  const g = growth.map(parse), m = margin.map(parse);
  const valid = !!anchorEnd && g[0] != null && note.trim().length >= 3 && g.every((x, i) => x == null || (x > -100 && (i === 0 || g[i - 1] != null))) && m.every((x) => x == null || x <= 100);
  const copyConsensus = () => {
    setGrowth([0, 1, 2].map((i) => (rows[i] ? String(Math.round(rows[i].growthPct * 10) / 10) : '')));
    setMargin([0, 1, 2].map((i) => (rows[i]?.ebitMarginPct != null ? String(Math.round(rows[i].ebitMarginPct! * 10) / 10) : '')));
    setNote('Consensus revenue and EBIT margins (EBIT may be an adjusted, non-GAAP figure)');
  };
  return (
    <div className="px-5 py-5 sm:px-7" data-testid="near-term-panel">
      <p className="text-sm leading-6">
        <span className="font-semibold">Years 1–3 use: {label}.</span> {detail}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]">
            <tr className="text-right"><th className="py-1.5 text-left font-normal">Year</th><th className="font-normal">Consensus revenue</th><th className="font-normal">Consensus growth</th><th className="font-normal">Consensus EBIT margin</th><th className="font-normal">Analysts</th><th className="font-normal">Model growth</th><th className="font-normal">Model margin</th></tr>
          </thead>
          <tbody>
            {[0, 1, 2].map((i) => (
              <tr key={i} className="border-t border-[hsl(var(--card-border))] text-right">
                <td className="py-1.5 text-left">{i + 1}{rows[i] ? ` (FY ${rows[i].fiscalYearEnd.slice(0, 4)})` : ''}</td>
                <td>{rows[i] ? `$${fmt(rows[i].revenueB, 2)}bn` : '—'}</td><td>{rows[i] ? `${fmt(rows[i].growthPct)}%` : '—'}</td>
                <td>{rows[i]?.ebitMarginPct != null ? `${fmt(rows[i].ebitMarginPct)}%` : '—'}</td><td>{rows[i]?.analysts ?? '—'}</td>
                <td className="font-semibold">{modelRows[i] ? `${fmt(modelRows[i].growthPct)}%` : '—'}</td><td className="font-semibold">{modelRows[i] ? `${fmt(modelRows[i].marginPct)}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!consensus.usable && <p className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]">Consensus: {consensus.reason}</p>}
      <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Consensus margins are shown for comparison only: they are often adjusted (non-GAAP) figures, while the model works from reported operating income. Fiscal-year growth is applied to trailing twelve-month revenue, an approximation when the fiscal year is part-way through.</p>

      <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3" data-report-exclude>
        <div className="section-label">Your forecast for {symbol}</div>
        <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">From management guidance or your own research. It replaces consensus for this company on this page and in scans, and its source is recorded with every forward-test call.{anchorEnd ? ` Year 1 is the fiscal year after the annual report ending ${anchorEnd}; when the company reports a newer year, the forecast stops being used until you update it.` : ''}</p>
        {stale && <p className="mt-1 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="near-term-stale">Your saved forecast is out of date and is not being used. Update it for the new fiscal years, or clear it.</p>}
        <div className="mt-2 grid grid-cols-3 gap-3 sm:grid-cols-6">
          {[0, 1, 2].map((i) => (
            <label key={`g${i}`} className="block"><span className="field-label">Growth Y{i + 1} %</span>
              <input className="field-input" inputMode="decimal" value={growth[i]} onChange={(e) => setGrowth((p) => p.map((v, j) => (j === i ? e.target.value : v)))} aria-label={`Revenue growth year ${i + 1}`} /></label>
          ))}
          {[0, 1, 2].map((i) => (
            <label key={`m${i}`} className="block"><span className="field-label">Margin Y{i + 1} %</span>
              <input className="field-input" inputMode="decimal" placeholder="model" value={margin[i]} onChange={(e) => setMargin((p) => p.map((v, j) => (j === i ? e.target.value : v)))} aria-label={`Operating margin year ${i + 1}`} /></label>
          ))}
        </div>
        <label className="mt-2 block"><span className="field-label">Source</span>
          <input className="field-input" placeholder="e.g. FY27 guidance, Q3 call: revenue +8–10%" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Forecast source" /></label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={!valid} onClick={() => anchorEnd && onSave({ growthPct: g, marginPct: m, note: note.trim(), savedAt: new Date().toISOString(), anchorEnd })}
            className="h-9 rounded-[7px] bg-[hsl(var(--primary))] px-3 text-sm font-semibold text-[hsl(var(--primary-foreground))] disabled:opacity-50" data-testid="near-term-save">Use my forecast</button>
          {manual && <button type="button" onClick={() => { setGrowth(['', '', '']); setMargin(['', '', '']); setNote(''); onSave(null); }} className="h-9 rounded-[7px] border border-[hsl(var(--card-border))] px-3 text-sm font-semibold">Clear my forecast</button>}
          {rows.length > 0 && <button type="button" onClick={copyConsensus} className="h-9 rounded-[7px] border border-[hsl(var(--card-border))] px-3 text-sm font-semibold">Start from consensus</button>}
        </div>
        {!valid && <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">{anchorEnd ? 'Year 1 growth and a source are required; later years must follow earlier ones.' : 'A forecast needs the company’s latest annual report, which is not available.'}</p>}
      </div>
    </div>
  );
}
