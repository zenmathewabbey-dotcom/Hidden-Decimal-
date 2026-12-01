import { useState } from 'react';
import type { MonteCarloResult } from '@/lib/valuation-engine';

// Version 5.16: the range of outcomes from the Monte Carlo run of the cash-flow model. One series (value per share),
// so no legend: bars in the accent colour, the share price as an ink line, the 10th/50th/90th percentiles as ticks.
// Text stays in text colours; each bar has a hover tooltip, and a screen-reader table carries every bin.

const money = (v: number) => (Number.isFinite(v) ? `$${v.toLocaleString('en-US', { minimumFractionDigits: v >= 100 ? 0 : 2, maximumFractionDigits: v >= 100 ? 0 : 2 })}` : '—');
const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;

const W = 720, H = 180, PAD_L = 8, PAD_R = 8, TOP = 26, AXIS = 150;

export default function MonteCarloPanel({ result, price, pointValue }: { result: MonteCarloResult; price: number; pointValue: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const { bins } = result;
  if (!bins.length || !result.valid) return null;
  const lo = bins[0].lo, hi = bins[bins.length - 1].hi;
  const maxCount = Math.max(...bins.map((b) => b.count));
  const slot = (W - PAD_L - PAD_R) / bins.length;
  const barW = Math.min(24, slot - 2);
  const x = (v: number) => PAD_L + ((v - lo) / (hi - lo)) * (W - PAD_L - PAD_R);
  const y = (c: number) => AXIS - (c / maxCount) * (AXIS - TOP);
  const bar = (i: number) => {
    const b = bins[i];
    const cx = PAD_L + slot * i + slot / 2;
    const top = y(b.count), left = cx - barW / 2, r = Math.min(4, (AXIS - top) / 2, barW / 2);
    // Rounded data-end (top), square at the baseline.
    return `M${left},${AXIS} L${left},${top + r} Q${left},${top} ${left + r},${top} L${left + barW - r},${top} Q${left + barW},${top} ${left + barW},${top + r} L${left + barW},${AXIS} Z`;
  };
  const priceIn = price > lo && price < hi;
  const ticks: [string, number][] = [['10th', result.p10], ['50th', result.p50], ['90th', result.p90]];
  const share = (c: number) => c / result.valid;
  const above = result.probAbovePrice;

  return (
    <div className="px-5 py-5 sm:px-7" data-testid="monte-carlo">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Bear (10th percentile)', money(result.p10)],
          ['Median', money(result.p50)],
          ['Bull (90th percentile)', money(result.p90)],
          ['Runs above price (not a probability)', above == null ? '—' : above < 0.005 ? 'under 1%' : above > 0.995 ? 'over 99%' : pct(above)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-[hsl(var(--card-border))] px-3 py-2.5">
            <div className="text-[11px] text-[hsl(var(--muted-foreground))]">{label}</div>
            <div className="mt-0.5 font-data text-lg font-semibold">{value}</div>
          </div>
        ))}
      </div>

      <div className="relative mt-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Distribution of value per share over ${result.valid.toLocaleString()} runs: 10th percentile ${money(result.p10)}, median ${money(result.p50)}, 90th percentile ${money(result.p90)}; share price ${money(price)}.`}>
          <line x1={PAD_L} x2={W - PAD_R} y1={AXIS} y2={AXIS} stroke="hsl(var(--card-border))" strokeWidth={1} />
          {bins.map((b, i) => (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <path d={bar(i)} fill="hsl(var(--accent))" opacity={hover === null || hover === i ? 0.85 : 0.45} />
              {/* Hit target: the whole column, taller than the bar. */}
              <rect x={PAD_L + slot * i} y={TOP - 10} width={slot} height={AXIS - TOP + 10} fill="transparent" />
            </g>
          ))}
          {ticks.map(([label, v]) => Number.isFinite(v) && (
            <g key={label}>
              <line x1={x(v)} x2={x(v)} y1={AXIS} y2={AXIS + 6} stroke="hsl(var(--muted-foreground))" strokeWidth={1} />
              <text x={x(v)} y={AXIS + 18} textAnchor="middle" fontSize={11} fill="hsl(var(--muted-foreground))">{label} {money(v)}</text>
            </g>
          ))}
          {priceIn ? (
            <g>
              <line x1={x(price)} x2={x(price)} y1={TOP - 14} y2={AXIS} stroke="hsl(var(--foreground))" strokeWidth={1.5} />
              <text x={x(price)} y={TOP - 18} textAnchor={x(price) > W - 90 ? 'end' : 'middle'} fontSize={11} fill="hsl(var(--foreground))" fontWeight={600}>Price {money(price)}</text>
            </g>
          ) : price > 0 ? (
            <text x={price >= hi ? W - PAD_R : PAD_L} y={TOP - 14} textAnchor={price >= hi ? 'end' : 'start'} fontSize={11} fill="hsl(var(--foreground))" fontWeight={600}>
              {price >= hi ? `Price ${money(price)} →` : `← Price ${money(price)}`}
            </text>
          ) : null}
        </svg>
        {hover !== null && (
          <div className="pointer-events-none absolute -translate-x-1/2 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] px-2.5 py-1.5 text-xs shadow-sm"
            style={{ left: `${((PAD_L + slot * hover + slot / 2) / W) * 100}%`, top: 0 }} data-testid="monte-carlo-tooltip">
            <div className="font-semibold">{money(bins[hover].lo)} to {money(bins[hover].hi)}</div>
            <div className="text-[hsl(var(--muted-foreground))]">{pct(share(bins[hover].count), 1)} of runs</div>
          </div>
        )}
        <table className="sr-only">
          <caption>Value per share across {result.valid} runs</caption>
          <thead><tr><th>From</th><th>To</th><th>Share of runs</th></tr></thead>
          <tbody>{bins.map((b, i) => <tr key={i}><td>{money(b.lo)}</td><td>{money(b.hi)}</td><td>{pct(share(b.count), 1)}</td></tr>)}</tbody>
        </table>
      </div>

      {result.p50 <= 0 && (
        <p className="mt-3 text-xs font-semibold leading-5" data-testid="monte-carlo-unsupported">
          {result.p90 <= 0 ? 'In at least nine runs out of ten' : 'In most runs'} the forecast does not support a positive value. Figures below zero are not prices; they show how far the forecast is from supporting one.
        </p>
      )}
      <p className="mt-3 text-xs leading-5">{result.rejected ?? 0} of {result.runs} runs rejected by model checks. Correlated scenario assumptions are illustrative; the percentiles are conditional on valid runs.</p>
      <p className="mt-3 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
        {result.valid.toLocaleString()} simulated runs of the cash-flow model with inputs drawn at random around the values used (one standard deviation):
        starting growth ±{result.spreads.growthSdPts.toFixed(1)} pts, target margin ±{result.spreads.marginSdPts.toFixed(1)} pts,
        sales-to-capital ±{Math.round((Math.exp(result.spreads.s2cLogSd) - 1) * 100)}%, long-run return ±{result.spreads.rocSdPts.toFixed(1)} pts,
        long-run growth ±{result.spreads.stableGrowthSdPts.toFixed(1)} pt{result.exitMultipleVaried ? `, cost of capital ±${result.spreads.waccSdPts.toFixed(1)} pt and exit multiple ±${Math.round((Math.exp(result.spreads.exitMultipleLogSd ?? 0.25) - 1) * 100)}%` : ` and cost of capital ±${result.spreads.waccSdPts.toFixed(1)} pt`}, with spreads from the company&apos;s own record where it has one.
        The single-point estimate is {money(pointValue)}. The displayed share above price is a share of simulated runs, not a calibrated real-world probability or investment odds. The input distributions and ranges are exploratory and have not been calibrated against forecast errors; this chart does not validate the estimate, and the value and the call do not change.
      </p>
    </div>
  );
}
