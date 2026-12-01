import { KIND_LABEL, type Proposal, type SpecialKind, type SpecialResult } from '@/lib/special-models';

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const money = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${fmt(Math.abs(v))}` : '—');

type Field = { field: string; label: string; unit: string; hint: string };
const FIELDS: Record<SpecialKind, Field[]> = {
  equity: [
    { field: 'bookPerShare', label: 'Book value per share', unit: '$', hint: 'Common equity ÷ shares' },
    { field: 'roeNowPct', label: 'Return on equity today', unit: '%', hint: 'Net income to common ÷ average common equity' },
    { field: 'roeLongPct', label: 'Long-run return on equity', unit: '%', hint: 'Reached by the end of the forecast, then held' },
    { field: 'years', label: 'Forecast years', unit: 'yrs', hint: 'Years to move from today to the long-run return' },
    { field: 'payoutPct', label: 'Payout (dividends + buybacks)', unit: '%', hint: 'The rest is retained and grows book value' },
    { field: 'costEquityPct', label: 'Cost of equity', unit: '%', hint: 'Return shareholders require' },
    { field: 'stableGrowthPct', label: 'Stable growth', unit: '%', hint: 'Long-run growth after the forecast' },
  ],
  reit: [
    { field: 'affoPerShare', label: 'AFFO per share', unit: '$', hint: 'FFO less recurring capital spending' },
    { field: 'growthPct', label: 'Starting growth per share', unit: '%', hint: 'Fades to stable growth' },
    { field: 'years', label: 'Forecast years', unit: 'yrs', hint: 'Years of fading growth' },
    { field: 'dpsNow', label: 'Dividend per share', unit: '$', hint: 'For the dividend cross-check' },
    { field: 'costEquityPct', label: 'Cost of equity', unit: '%', hint: 'Return shareholders require' },
    { field: 'stableGrowthPct', label: 'Stable growth', unit: '%', hint: 'Long-run growth after the forecast' },
  ],
  pipeline: [
    { field: 'peakSalesB', label: 'Peak sales', unit: '$bn', hint: 'Yearly sales of the lead product(s) at peak' },
    { field: 'probabilityPct', label: 'Probability of success', unit: '%', hint: 'Odds the product reaches market' },
    { field: 'yearsToLaunch', label: 'Years to launch', unit: 'yrs', hint: 'From today to first sales' },
    { field: 'marginPct', label: 'Operating margin at peak', unit: '%', hint: 'After the cost of selling the product' },
    { field: 'yearsAtPeak', label: 'Years at peak sales', unit: 'yrs', hint: 'Before exclusivity ends' },
    { field: 'costEquityPct', label: 'Cost of equity', unit: '%', hint: 'Return shareholders require' },
    { field: 'taxPct', label: 'Tax rate', unit: '%', hint: 'On product profits' },
  ],
  resource: [
    { field: 'annualCashFlowB', label: 'Normalized annual distributable cash flow', unit: '$bn', hint: 'A SEC-based unlevered cash-flow proxy may be prefilled; adjust for a mid-cycle price deck and sustaining capital' },
    { field: 'reserveLifeYears', label: 'Proved reserve life', unit: 'years', hint: 'Use proved reserves ÷ annual production from the latest reserve disclosure' },
    { field: 'annualDeclinePct', label: 'Annual cash-flow decline', unit: '%', hint: 'Use a sourced field/well decline; total-company production changes include drilling and acquisitions, so they are not a decline estimate' },
    { field: 'standardizedMeasureB', label: 'SEC standardized measure (PV-10)', unit: '$bn', hint: 'Filed proved-reserve value; used as a qualified fallback when decline is unavailable' },
    { field: 'costEquityPct', label: 'Discount rate (cost of capital)', unit: '%', hint: 'WACC: the cash flow above is before financing, and net debt is subtracted' },
  ],
};

type Props = {
  kind: SpecialKind;
  label: string;
  proposals: Proposal[];
  values: Record<string, string>;
  overrides: Record<string, string>;
  onChange: (field: string, value: string) => void;
  onReset: () => void;
  result: SpecialResult;
  price: number;
};

export default function SpecialValuationPanel({ kind, label, proposals, values, overrides, onChange, onReset, result, price }: Props) {
  const basis = (f: string) => proposals.find((p) => p.field === f)?.basis;
  const edited = Object.keys(overrides).length > 0;
  const im = result.implied;
  return (
    <div>
      <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 text-sm leading-6 sm:px-7">
        {label} is valued with the <span className="font-semibold">{KIND_LABEL[kind].toLowerCase()}</span>, because {({ equity: 'its debt and deposits are the raw material of the business, so enterprise cash-flow models do not apply. Value = book value + the present value of returns on equity above the cost of equity.', reit: 'depreciation makes its earnings understate the cash its properties produce. Value = AFFO per share grown and discounted at the cost of equity.', pipeline: 'it has no meaningful revenue for a cash-flow model to start from. Value = net cash − spending until launch + risk-weighted product value.', resource: 'proved reserves are finite. The model discounts a through-cycle cash-flow stream over disclosed reserve life and adds net cash; it uses no perpetual-growth terminal value.' } as Record<SpecialKind, string>)[kind]}
      </div>

      <div className="grid gap-px bg-[hsl(var(--card-border))] sm:grid-cols-3">
        {[['Low', result.low], ['Base value', result.base], ['High', result.high]].map(([l, v]) => (
          <div key={l as string} className="bg-[hsl(var(--card))] px-5 py-3 sm:px-7">
            <div className="section-label">{l as string}</div>
            <div className="mt-1 font-data text-2xl font-semibold">{money(v as number)}</div>
            {l === 'Base value' && Number.isFinite(v as number) && price > 0 && <div className="font-data text-[11px] text-[hsl(var(--muted-foreground))]">{(v as number) >= price ? '+' : '−'}{fmt(Math.abs(((v as number) / price - 1) * 100), 0)}% vs price {money(price)}</div>}
          </div>
        ))}
      </div>

      {!result.ok && (
        <div className="border-t border-[hsl(var(--card-border))] px-5 py-3 text-sm font-semibold sm:px-7" style={{ color: 'hsl(38 80% 36%)' }} data-testid="special-missing">
            {result.blocker ?? `Needed for a value: ${result.missing.join(', ')}.${kind === 'pipeline' ? ' Take these from the company\'s product disclosures, trial results and your own research; the filings do not contain them.' : kind === 'resource' ? ' Use sourced reserve/production data and a field- or well-level decline estimate, or a filed SEC standardized measure (PV-10) as a clearly qualified fallback. Company-wide production changes include drilling and acquisitions, so they are not a decline estimate. The cash-flow proxy, when available, is an editable historical estimate—not a commodity-price-normalized forecast.' : ''}`}
        </div>
      )}
      {im && (
        <div className="border-t border-[hsl(var(--card-border))] px-5 py-3 text-sm sm:px-7" data-testid="special-implied">
          <span className="font-semibold">{im.label}: {im.unit === '%' ? `${fmt(im.value, 1)}%` : `$${fmt(im.value)}${im.unit === '$bn' ? 'bn' : ''}`}</span> <span className="text-[hsl(var(--muted-foreground))]">({im.compare})</span>
        </div>
      )}

      <div className="grid gap-5 border-t border-[hsl(var(--card-border))] px-5 py-4 sm:px-7 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          <div className="flex items-center justify-between"><div className="section-label">Inputs</div>{edited && <button type="button" data-report-exclude onClick={onReset} className="text-xs font-semibold text-[hsl(var(--accent))]">Reset to filings</button>}</div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {FIELDS[kind].map((f) => (
              <label key={f.field} className="block">
                <span className="field-label">{f.label} ({f.unit})</span>
                <input className="field-input" inputMode="decimal" value={values[f.field] ?? ''} placeholder={(kind === 'pipeline' || kind === 'resource') && !basis(f.field) ? 'Your estimate' : ''} onChange={(e) => onChange(f.field, e.target.value)} />
                <span className="mt-1 block text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{overrides[f.field] !== undefined ? 'Set by you. ' : ''}{basis(f.field) ?? f.hint}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <div className="section-label">Methods</div>
          <table className="mt-2 w-full font-data text-[11px] tabular-nums">
            <tbody>
              {result.methods.map((m) => (
                <tr key={m.label} className="border-t border-[hsl(var(--card-border))] align-top">
                  <td className="py-1.5 font-sans"><div className="font-semibold">{m.label}</div><div className="text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{m.note}</div></td>
                  <td className="pl-3 text-right">{money(m.value)}</td>
                  <td className="pl-3 text-right">{fmt(m.weight * 100, 0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.rows.length > 0 && (
            <>
              <div className="section-label mt-4">Key figures</div>
              <table className="mt-2 w-full font-data text-[11px] tabular-nums"><tbody>
                {result.rows.map((r) => (<tr key={r.label} className="border-t border-[hsl(var(--card-border))]"><td className="py-1.5 font-sans">{r.label}</td><td className="text-right">{r.value}</td></tr>))}
              </tbody></table>
            </>
          )}
          {Number.isFinite(result.terminalShare) && <p className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{fmt(result.terminalShare * 100, 0)}% of the value comes after the forecast years.</p>}
          {result.notes.length > 0 && <ul className="mt-2 list-disc pl-4 text-[11px] leading-5 text-[hsl(var(--muted-foreground))]">{result.notes.map((t) => <li key={t}>{t}</li>)}</ul>}
        </div>
      </div>
    </div>
  );
}
