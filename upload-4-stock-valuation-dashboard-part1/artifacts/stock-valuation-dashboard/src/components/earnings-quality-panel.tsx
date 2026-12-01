import { EQ_THRESHOLDS, type EarningsQuality } from '@/lib/earnings-quality';

// R20: earnings-quality checks (Berman and Knight, Financial Intelligence). Shown and recorded; they never change the
// value or the call.

const f0 = (v: number | null) => (v == null || !Number.isFinite(v) ? '—' : Math.round(v).toLocaleString('en-US'));
const pct = (v: number | null) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);

export default function EarningsQualityPanel({ q }: { q: EarningsQuality }) {
  const rows = q.rows;
  return (
    <div className="px-5 py-4 text-sm sm:px-7" data-testid="earnings-quality">
      <p className="text-xs leading-5 text-[hsl(var(--muted-foreground))]">
        Reported profit rests on judgment calls: when a sale counts, how long assets last, when bills are paid. These checks look where those calls can flatter profit. They are shown and recorded with every forward-test call, but they do not change the value or the call.
      </p>
      <div className="mt-3 space-y-1.5">
        {q.checks.map((c) => (
          <div key={c.key} className="flex gap-2 text-xs leading-5">
            <span className="w-14 shrink-0 font-semibold" style={{ color: c.status === 'flag' ? 'hsl(38 80% 36%)' : c.status === 'ok' ? 'hsl(145 47% 34%)' : 'hsl(var(--muted-foreground))' }}>
              {c.status === 'flag' ? 'Flag' : c.status === 'ok' ? 'OK' : 'n/a'}
            </span>
            <span><span className="font-semibold">{c.label}.</span> {c.detail}</span>
          </div>
        ))}
      </div>
      {rows.some((r) => r.dso != null || r.cashConversion != null) && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[480px] font-data text-[11px] tabular-nums">
            <thead className="text-[hsl(var(--muted-foreground))]">
              <tr className="text-right"><th className="py-1 text-left font-normal">Fiscal year</th>{rows.map((r) => <th key={r.fy} className="font-normal">FY{r.fy}</th>)}</tr>
            </thead>
            <tbody>
              {([['Days sales outstanding', (r) => f0(r.dso)], ['Days in inventory', (r) => f0(r.dio)], ['Days payable outstanding', (r) => f0(r.dpo)],
                ['Cash conversion cycle (days)', (r) => f0(r.ccc)], ['Operating cash flow ÷ net income', (r) => pct(r.cashConversion)]] as [string, (r: (typeof rows)[number]) => string][]).map(([label, cell]) => (
                <tr key={label} className="border-t border-[hsl(var(--card-border))] text-right"><td className="py-1 pr-3 text-left font-sans">{label}</td>{rows.map((r) => <td key={r.fy}>{cell(r)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
        Thresholds, fixed before any result: cash flow below {EQ_THRESHOLDS.cashConversionMin * 100}% of net income over three years; receivables, inventory or payables, measured in days of the sales or cost of sales they support, up more than {EQ_THRESHOLDS.daysRisePct}% in a year (when the balance is at least {EQ_THRESHOLDS.materialPctRevenue}% of revenue); depreciation as a share of average property in service down more than {EQ_THRESHOLDS.depreciationRateDropPct}% against the two years before (when property is at least {EQ_THRESHOLDS.ppeMaterialPctRevenue}% of revenue). Days use 365-day years. A flag is a question for the annual report, not a verdict.
      </p>
    </div>
  );
}
