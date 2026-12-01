import type { Dispatch, SetStateAction } from 'react';
import { readMix, type SegmentReport } from '@/lib/assumptions';

export type SegmentEdit = Record<string, { growthPct?: string; marginTargetPct?: string }>;
export type SegmentResultRow = { key: string; name: string; revenueB: number; growthPct: number; marginNowPct: number; marginTargetPct: number; operatingValueB: number; reportedGrowthPct: number | null; reportedMarginPct: number | null };

type Props = {
  unavailableReason?: string;
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  report: SegmentReport | null;
  rows: SegmentResultRow[];
  corporateMarginPct: number;
  corporateValueB: number;
  operatingValueB: number;
  perShare: number;
  consolidatedPerShare: number;
  consolidatedRevenueB: number;
  edits: SegmentEdit;
  setEdits: Dispatch<SetStateAction<SegmentEdit>>;
  companyGrowthPct?: number;
  horizonYears?: number;
};

function ProductMix({ report, growth, years, consolidatedRevenueB }: { report: SegmentReport; growth: number; years: number; consolidatedRevenueB: number }) {
  const p = report.products;
  if (!p || (!p.lines.length && !p.marginGroups.length)) return null;
  const mix = readMix(p, growth, years);
  const total = p.lines.reduce((a, x) => a + x.revenueB, 0);
  const reconcilesToCompany = consolidatedRevenueB > 0 && Math.abs(total / consolidatedRevenueB - 1) <= 0.02;
  return (
    <div className="border-t border-[hsl(var(--card-border))] px-5 py-3 sm:px-7" data-testid="product-mix">
      <div className="section-label">Revenue by product or service</div>
      {p.lines.length > 0 && (
        <table className="mt-2 w-full max-w-2xl font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1 text-left font-normal">Line</th><th className="font-normal">Revenue $bn</th><th className="font-normal">{reconcilesToCompany ? 'Share of company' : 'Share of listed lines'}</th><th className="font-normal">Growth</th></tr></thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.member} className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 text-left font-sans font-semibold">{l.name}</td><td>{fmt(l.revenueB, 2)}</td><td>{fmt((l.revenueB / total) * 100, 1)}%</td><td>{l.growthPct === null ? '—' : `${fmt(l.growthPct)}%`}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {p.lines.length > 0 && <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Listed-line subtotal: ${fmt(total, 2)}bn. {reconcilesToCompany ? 'It reconciles to reported company revenue.' : 'This disclosure is partial or overlapping; line shares are not shares of total company revenue.'}</p>}
      {p.marginGroups.length >= 2 && (
        <p className="mt-2 text-xs leading-5">
          Gross margin by line: {p.marginGroups.map((g) => `${g.name} ${fmt(g.grossMarginPct)}%${g.growthPct !== null ? ` (growing ${fmt(g.growthPct)}%)` : ''}`).join(' · ')}.
          {mix && Math.abs(mix.deltaPts) >= 0.3 && <> If each line keeps its margin and its growth lead fades over {mix.years} years, the mix moves company gross margin from {fmt(mix.grossNow)}% to about {fmt(mix.grossLater)}% ({mix.deltaPts > 0 ? '+' : ''}{fmt(mix.deltaPts)} pts); the proposed target margin includes this.</>}
        </p>
      )}
      {p.notes.map((n, i) => <p key={i} className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">{n}</p>)}
    </div>
  );
}

const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v: number, d = 2) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${fmt(Math.abs(v), d)}` : '—');

export default function SegmentsPanel({ unavailableReason, status, report, rows, corporateMarginPct, corporateValueB, operatingValueB, perShare, consolidatedPerShare, consolidatedRevenueB, edits, setEdits, companyGrowthPct = 0, horizonYears = 5 }: Props) {
  if (status === 'idle') return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Look up a ticker to value each reported business segment separately.</div>;
  if (status === 'loading') return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Reading segments from the latest annual report…</div>;
  if (status === 'unavailable' || !report) return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Segment data needs the app server. It is not available in this preview.</div>;
  if (rows.length < 2) {
    return (
      <div>
        <div className="px-5 py-4 text-sm leading-6 text-[hsl(var(--muted-foreground))] sm:px-7">
          {unavailableReason ?? report.notes[0] ?? 'This company reports a single segment, so the consolidated cash-flow model already covers it.'}
        </div>
        <ProductMix report={report} growth={companyGrowthPct} years={horizonYears} consolidatedRevenueB={consolidatedRevenueB} />
      </div>
    );
  }
  const total = rows.reduce((a, r) => a + r.revenueB, 0);
  const allPositive = operatingValueB > 0 && rows.every((r) => r.operatingValueB > 0);
  const gap = consolidatedRevenueB > 0 ? total / consolidatedRevenueB - 1 : 0;
  const set = (key: string, field: 'growthPct' | 'marginTargetPct', value: string) => setEdits((prev) => ({ ...prev, [key]: { ...prev[key], [field]: value } }));

  return (
    <div>
      <div className="grid gap-px border-b border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-3">
        {[
          ['Sum of the parts', money(perShare), consolidatedPerShare > 0 && Number.isFinite(perShare) ? `${perShare >= consolidatedPerShare ? '+' : ''}${fmt((perShare / consolidatedPerShare - 1) * 100)}% vs consolidated` : ''],
          ['Consolidated cash-flow value', money(consolidatedPerShare), 'Section 07, base case'],
          ['Segments reported', String(rows.length), report.source ? `${report.source.form} for period ending ${report.source.periodEnd}` : ''],
        ].map(([label, value, sub]) => (
          <div key={label} className="bg-[hsl(var(--card))] px-5 py-4 sm:px-6">
            <div className="section-label">{label}</div>
            <div className="mt-2 font-data text-2xl font-semibold tracking-[-0.05em]">{value}</div>
            <div className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{sub}</div>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto px-5 py-3 sm:px-7">
        <table className="w-full min-w-[760px] font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]">
            <tr className="text-right">
              <th className="py-1.5 text-left font-normal">Segment</th><th className="font-normal">Revenue $bn</th><th className="font-normal">Share</th><th className="font-normal">Reported growth</th><th className="font-normal">Reported margin</th>
              <th className="font-normal">Your growth</th><th className="font-normal">Your target margin</th><th className="font-normal">Value $bn</th><th className="font-normal">Value share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-[hsl(var(--card-border))] text-right align-middle">
                <td className="py-1.5 text-left font-sans font-semibold">{r.name}</td>
                <td>{fmt(r.revenueB)}</td><td>{fmt((r.revenueB / total) * 100, 0)}%</td>
                <td>{r.reportedGrowthPct === null ? '—' : `${fmt(r.reportedGrowthPct)}%`}</td>
                <td>{r.reportedMarginPct === null ? 'company-wide' : `${fmt(r.reportedMarginPct)}%`}</td>
                <td className="pl-2"><input id={`seg-g-${r.key}`} aria-label={`${r.name} growth`} className="field-input h-7 py-0 text-right" style={{ width: '5.5rem' }} type="number" step="any" value={edits[r.key]?.growthPct ?? String(Math.round(r.growthPct * 10) / 10)} onChange={(e) => set(r.key, 'growthPct', e.target.value)} /></td>
                <td className="pl-2"><input id={`seg-m-${r.key}`} aria-label={`${r.name} target margin`} className="field-input h-7 py-0 text-right" style={{ width: '5.5rem' }} type="number" step="any" value={edits[r.key]?.marginTargetPct ?? String(Math.round(r.marginTargetPct * 10) / 10)} onChange={(e) => set(r.key, 'marginTargetPct', e.target.value)} /></td>
                <td className="font-semibold">{fmt(r.operatingValueB)}</td>
                <td>{allPositive ? `${fmt((r.operatingValueB / operatingValueB) * 100, 0)}%` : '—'}</td>
              </tr>
            ))}
            {Math.abs(corporateValueB) > 0.001 && (
              <tr className="border-t border-[hsl(var(--card-border))] text-right text-[hsl(var(--muted-foreground))]">
                <td className="py-1.5 text-left font-sans">Corporate costs and eliminations</td><td colSpan={3} /><td>{fmt(corporateMarginPct)}% of revenue</td><td colSpan={2} /><td>{fmt(corporateValueB)}</td><td />
              </tr>
            )}
            <tr className="border-t-2 border-[hsl(var(--card-border))] text-right font-semibold">
              <td className="py-1.5 text-left font-sans">Operating value</td><td>{fmt(total)}</td><td colSpan={5} /><td>{fmt(operatingValueB)}</td><td />
            </tr>
          </tbody>
        </table>
      </div>
      <ul className="space-y-1 border-t border-[hsl(var(--card-border))] px-5 py-3 text-xs leading-5 text-[hsl(var(--muted-foreground))] sm:px-7">
        <li>This is a diagnostic valuation, not a component of the headline decision value. Corporate overhead is discounted without charging segment reinvestment again. Each segment uses its own growth and margin path, with the cost of capital, tax rate, capital efficiency, years to target and long-run assumptions from the cash-flow valuation. Starting growth is each segment's reported growth, shifted equally so the revenue-weighted average matches the company's starting growth; the target margin is the reported margin for profitable companies, or the company-wide target for a loss-making one. Edit any of them.</li>
        {Math.abs(gap) > 0.05 && <li>Segment revenue (${fmt(total)}bn) differs from total revenue (${fmt(consolidatedRevenueB)}bn) by {fmt(Math.abs(gap) * 100, 0)}%, usually from eliminations or a different period, so the sum of the parts must be reconciled before use.</li>}
        {report.notes.map((n, i) => <li key={i}>{n}</li>)}
        {report.source && <li><a href={report.source.url} target="_blank" rel="noreferrer" className="text-[hsl(var(--accent))]">Source: {report.source.form} filed {report.source.filed} ↗</a></li>}
      </ul>
      <ProductMix report={report} growth={companyGrowthPct} years={horizonYears} consolidatedRevenueB={consolidatedRevenueB} />
    </div>
  );
}
