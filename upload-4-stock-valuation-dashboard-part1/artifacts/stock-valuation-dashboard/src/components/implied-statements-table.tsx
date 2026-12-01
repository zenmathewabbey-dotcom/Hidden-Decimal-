import type { ActualYear, ImpliedStatements, StatementYear } from '@/lib/implied-statements';

// R17: read-only income statement, cash flow and balance sheet implied by the cash-flow forecast.
// R18: reported years (A) beside forecast years (E), with explicit drivers, the way an analyst's model is laid out.

const f1 = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—');
const f2 = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const neg = (v: number | null | undefined) => (v == null ? null : -v);
const pctOf = (v: number | null | undefined, rev: number) => (v != null && Number.isFinite(v) && rev > 0 ? (v / rev) * 100 : null);

type Line = { label: string; a?: (y: ActualYear) => string; e: (y: StatementYear) => string; strong?: boolean };

export default function ImpliedStatementsTable({ s, consensusEps }: { s: ImpliedStatements; consensusEps?: (number | null)[] }) {
  const ys = s.years;
  const as = s.actuals;
  const head = (y: StatementYear) => (s.lastFiscalYear != null ? `FY${s.lastFiscalYear + y.year}E` : `Y${y.year}`);
  const hasConsensus = !!consensusEps?.some((e) => e != null && Number.isFinite(e));
  const section = (label: string) => (
    <tr><td colSpan={as.length + ys.length + 1} className="pt-3 text-left font-sans text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">{label}</td></tr>
  );
  const row = ({ label, a, e, strong }: Line) => (
    <tr key={label} className={`border-t border-[hsl(var(--card-border))] text-right ${strong ? 'font-semibold' : ''}`}>
      <td className="py-1 pr-3 text-left font-sans">{label}</td>
      {as.map((y) => <td key={`a${y.fy}`} className="bg-[hsl(var(--secondary)/.45)]">{a ? a(y) : ''}</td>)}
      {ys.map((y) => <td key={y.year}>{e(y)}</td>)}
    </tr>
  );
  return (
    <div data-testid="implied-statements">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]">
            <tr className="text-right">
              <th className="py-1.5 text-left font-normal">$bn, fiscal year</th>
              {as.map((y) => <th key={`a${y.fy}`} className="bg-[hsl(var(--secondary)/.45)] font-normal">FY{y.fy}A</th>)}
              {ys.map((y) => <th key={y.year} className="font-normal">{head(y)}</th>)}
            </tr>
          </thead>
          <tbody>
            {section('Income statement')}
            {row({ label: 'Revenue', a: (y) => f1(y.revenue), e: (y) => f1(y.revenue) })}
            {row({ label: 'Growth %', a: (y) => f1(y.growthPct), e: (y) => f1(y.growthPct) })}
            {row({ label: 'Operating profit (EBIT)', a: (y) => f1(y.ebit), e: (y) => f1(y.ebit) })}
            {row({ label: 'Operating margin %', a: (y) => f1(y.marginPct), e: (y) => f1(y.marginPct) })}
            {row({ label: 'Interest on opening debt', e: (y) => f1(-y.interest) })}
            {row({ label: 'Interest earned on opening cash', e: (y) => f1(y.interestIncome) })}
            {row({ label: 'Tax', e: (y) => f1(-y.tax) })}
            {row({ label: 'Net income', e: (y) => f1(y.netIncome), strong: true })}
            {row({ label: 'Earnings per share ($)', e: (y) => f2(y.eps) })}
            {hasConsensus && row({ label: 'Consensus EPS ($)', e: (y) => (consensusEps?.[y.year - 1] != null ? f2(consensusEps[y.year - 1] as number) : '—') })}
            {section('Cash flow')}
            {row({ label: 'Operating profit after tax (NOPAT)', a: (y) => f1(y.nopat), e: (y) => f1(y.nopat) })}
            {row({ label: '+ Depreciation and amortization', a: (y) => f1(y.depreciation), e: (y) => f1(y.depreciation) })}
            {row({ label: '− Capital spending and acquisitions', a: (y) => f1(neg(y.capex)), e: (y) => f1(-y.capex) })}
            {row({ label: '− Increase in working capital', a: (y) => f1(neg(y.workingCapitalChange)), e: (y) => f1(-y.workingCapitalChange) })}
            {row({ label: 'Free cash flow to the firm', a: (y) => f1(y.fcff), e: (y) => f1(y.fcff), strong: true })}
            {row({ label: 'Money raised', e: (y) => f1(y.raised) })}
            {section('Drivers, % of revenue')}
            {row({ label: 'Depreciation and amortization', a: (y) => f1(pctOf(y.depreciation, y.revenue)), e: (y) => f1(pctOf(y.depreciation, y.revenue)) })}
            {row({ label: 'Capital spending and acquisitions', a: (y) => f1(pctOf(y.capex, y.revenue)), e: (y) => f1(pctOf(y.capex, y.revenue)) })}
            {row({ label: 'Working capital (year end)', a: (y) => f1(pctOf(y.workingCapital, y.revenue)), e: (y) => f1(pctOf(y.workingCapital, y.revenue)) })}
            {section('Balance sheet (year end)')}
            {row({ label: 'Working capital', a: (y) => f1(y.workingCapital), e: (y) => f1(y.workingCapital) })}
            {row({ label: 'Invested capital', e: (y) => f1(y.investedCapital) })}
            {row({ label: 'Cash', e: (y) => f1(y.cash) })}
            {row({ label: 'Debt', e: (y) => f1(y.debt) })}
            {row({ label: 'Net assets', e: (y) => f1(y.netAssets), strong: true })}
            {section('Returns')}
            {row({ label: `Return on invested capital % (cost of capital ${f1(s.waccPct)}%)`, e: (y) => f1(y.roicPct) })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
        Shaded columns are reported (A); the rest are the forecast (E). Built from the same forecast as the value, so nothing here changes it. {s.checkError < 1e-6 ? 'Free cash flow, invested capital and cash all reconcile.' : `Reconciliation difference: ${s.checkError.toExponential(1)}.`}
      </p>
      {s.notes.map((n) => <p key={n} className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">{n}</p>)}
    </div>
  );
}
