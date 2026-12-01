import type { FieldRow } from '@/lib/comps';

// R16: the "football field" summary used in institutional valuation work: each method's range of value per share on
// one axis, with today's price as a vertical line. Display only; the cash-flow model alone sets the value and the call.

const money = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');

/** Axis bounds: from zero (or the lowest value, if higher) to a little past the highest value or the price, but never
 *  beyond four times the price, so one extreme peer range cannot flatten the rest. Pure. */
export function fieldDomain(rows: FieldRow[], price: number): [number, number] {
  const values = rows.flatMap((r) => [r.low, r.high]).filter(Number.isFinite);
  if (Number.isFinite(price) && price > 0) values.push(price);
  if (!values.length) return [0, 1];
  const lo = Math.max(0, Math.min(...values) * 0.9);
  let hi = Math.max(...values) * 1.05;
  if (Number.isFinite(price) && price > 0) hi = Math.min(hi, price * 4);
  return hi > lo ? [lo, hi] : [lo, lo + 1];
}

export default function FootballField({ rows, price, notes }: { rows: FieldRow[]; price: number; notes: string[] }) {
  if (!rows.length) {
    return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7" data-testid="football-field-empty">No method has a complete range for this company yet.</div>;
  }
  const [lo, hi] = fieldDomain(rows, price);
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%`;
  const showPrice = Number.isFinite(price) && price > 0;
  return (
    <div className="px-5 py-5 sm:px-7" data-testid="football-field">
      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.key} className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-center">
            <div className="min-w-0">
              <div className="text-sm font-semibold">{r.label}</div>
              <div className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">{r.detail}</div>
            </div>
            <div>
              <div className="relative h-6 rounded bg-[hsl(var(--muted)/.5)]" aria-hidden="true">
                <div className="absolute top-1 bottom-1 rounded" style={{ left: at(r.low), width: `calc(${at(r.high)} - ${at(r.low)})`, background: r.key === 'dcf' ? 'hsl(var(--accent)/.55)' : 'hsl(var(--foreground)/.22)' }} />
                <div className="absolute top-0 bottom-0 w-0.5" style={{ left: at(r.mid), background: 'hsl(var(--foreground))' }} />
                {showPrice && <div className="absolute -top-1 -bottom-1 w-px" style={{ left: at(price), background: 'hsl(var(--destructive))' }} />}
              </div>
              <div className="mt-1 flex justify-between font-data text-[10px] tabular-nums text-[hsl(var(--muted-foreground))]">
                <span>{money(r.low)}</span><span className="text-[hsl(var(--foreground))]">{money(r.mid)}</span><span>{money(r.high)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
        {showPrice ? <>Red line: today&apos;s price, {money(price)}. </> : null}Dark tick: the middle of each range. Peer multiples show what the market pays for similar companies; they are a cross-check on the cash-flow value, not an input to it.
      </p>
      {notes.map((n) => <p key={n} className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">{n}</p>)}
    </div>
  );
}
