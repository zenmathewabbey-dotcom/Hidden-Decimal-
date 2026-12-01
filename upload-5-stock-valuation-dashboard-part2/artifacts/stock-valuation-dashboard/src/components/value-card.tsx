import { FORMULAS, type Industry } from '@/lib/industry-formula';
import type { Mark } from '@/lib/scorecard';
import type { Call } from '@/components/at-a-glance';

// The whole valuation on one card: the industry, its formula, the few inputs behind it, the value and the call.
// Version 5.15: the page shows everything at once, so the card no longer hides the formula behind a button, and it
// carries the one statement of the call (with its reason) that the sections below no longer repeat.

const money = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const CALL_COLOR: Record<Call['tone'], string> = { good: 'hsl(145 47% 34%)', mid: 'hsl(38 80% 36%)', bad: 'hsl(var(--destructive))', none: 'hsl(var(--muted-foreground))' };
export const MARK_LABEL: Record<Mark, string> = { green: 'Favorable in sample', amber: 'Mixed in sample', red: 'Unfavorable in sample', na: 'Insufficient sample' };
export const MARK_COLOR: Record<Mark, string> = { green: 'hsl(145 47% 34%)', amber: 'hsl(38 80% 36%)', red: 'hsl(var(--destructive))', na: 'hsl(var(--muted-foreground))' };

type Props = {
  symbol: string; name: string; asOf: string | null; industry: Industry | null; value: number | null; price: number | null; call: Call;
  valueRange?: { low: number; high: number } | null;
  /** Version 5.20: shown instead of a formula name when the company cannot be classified yet. */
  unclassifiedLabel?: string | null;
  inputs: { label: string; value: string }[]; warnings: string[]; trust: Mark;
  /** R18: 12-month price target and expected total return; relative = the call is rated against a coverage universe. */
  target?: { target: number; expectedReturnPct: number } | null;
  relative?: boolean;
};

export default function ValueCard({ symbol, name, asOf, industry, value, price, call, valueRange = null, inputs, warnings, trust, unclassifiedLabel = null, target = null, relative = false }: Props) {
  const f = industry ? FORMULAS[industry] : null;
  const ratio = value != null && price != null && value > 0 && price > 0 ? price / value : null;
  return (
    <div className="p-5 sm:p-7" data-testid="value-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs text-[hsl(var(--muted-foreground))]">{symbol}{asOf ? ` · as of ${asOf}` : ''}</div>
          <div className="text-xl font-semibold tracking-[-0.01em]">{name}</div>
          <div className="mt-1 text-sm"><span className="font-semibold">{f ? f.name : unclassifiedLabel ?? 'Industry not covered'}</span>{f && <span className="text-[hsl(var(--muted-foreground))]"> · valued on {f.drives.toLowerCase()}</span>}</div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold" style={{ color: CALL_COLOR[call.tone] }} data-testid="value-call">{call.valueView ? 'VALUE VIEW' : call.action.toUpperCase()}</div>
          {call.lean && <div className="mt-0.5 text-xs font-semibold" style={{ color: CALL_COLOR[call.tone] }}>{call.lean}</div>}
          <div className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {ratio != null ? `Price is ${Math.round(ratio * 100)}% of ${call.valueView ? 'indicative value' : 'value'}`
              : call.lean === 'valuation unsupported' ? 'No supported price target'
                : call.lean === 'inputs missing' ? 'Model inputs missing'
                  : call.lean === 'cash-flow value unsupported' ? 'Cash-flow value unsupported'
                    : 'No supported value from these inputs'}
          </div>
        </div>
      </div>

      {call.why && <p className="mt-3 text-sm leading-6" data-testid="value-call-why">{call.why}</p>}

      <div className={`mt-4 grid grid-cols-2 gap-3 text-center ${target ? 'sm:grid-cols-3 lg:grid-cols-6' : 'sm:grid-cols-4'}`}>
        {([['Price', money(price)], ['Model value', money(value)],
          ...(target ? [['12-month target', money(target.target)], ['Expected return', `${target.expectedReturnPct >= 0 ? '+' : ''}${target.expectedReturnPct.toFixed(1)}%`]] : []),
          ...(call.valueView
            ? [['Conservative case', money(valueRange?.low)], ['Strong case', money(valueRange?.high)]]
            : [['Buy below', money(call.buyBelow)], [relative ? 'Sell above' : 'Strong-case value', money(call.sellAbove)]]) ] as [string, string][]).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-[hsl(var(--card-border))] px-2 py-3"><div className="text-[11px] text-[hsl(var(--muted-foreground))]">{k}</div><div data-testid={k === 'Model value' ? 'headline-model-value' : undefined} className="mt-0.5 font-data text-lg font-semibold">{v}</div></div>
        ))}
      </div>

      {f && (
        <div className="mt-4 grid gap-4 md:grid-cols-[1.2fr_1fr]">
          <div>
            <div className="section-label">Formula</div>
            <p className="mt-1 text-sm leading-6">{f.formula}</p>
            <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">This is the strong-case value, not the automatic Sell trigger. A Sell can occur above 1.5× this value when data is verified, or above it when business results are deteriorating.</p>
            <p className="mt-1 text-xs"><span className="text-[hsl(var(--muted-foreground))]">Exploratory historical result: </span><span className="font-semibold" style={{ color: MARK_COLOR[trust] }}>{MARK_LABEL[trust]}</span><span className="text-[hsl(var(--muted-foreground))]"> (does not establish predictive skill or independent validation)</span></p>
          </div>
          <div>
            <div className="section-label">Inputs</div>
            <table className="mt-1 w-full text-sm"><tbody>
              {inputs.map((x) => <tr key={x.label} className="border-t border-[hsl(var(--card-border))]"><td className="py-1 pr-3 text-[hsl(var(--muted-foreground))]">{x.label}</td><td className="py-1 text-right font-data">{x.value}</td></tr>)}
            </tbody></table>
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="mt-4 rounded-lg border px-3 py-2 text-xs leading-5" style={{ borderColor: 'hsl(38 80% 50%)', color: 'hsl(38 80% 30%)' }} data-testid="value-warnings">
          {warnings.map((w) => <div key={w}>{w}</div>)}
        </div>
      )}

      <p className="mt-4 text-[11px] text-[hsl(var(--muted-foreground))]">Model estimate from available data. The full workings follow below; review the assumptions before acting.</p>
    </div>
  );
}
