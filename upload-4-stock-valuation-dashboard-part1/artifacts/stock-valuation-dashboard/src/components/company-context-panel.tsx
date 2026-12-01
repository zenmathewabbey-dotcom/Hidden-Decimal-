import { classifyCompanyPhase, type CompanyContextProfile } from '@/lib/company-context';

const fmtPct = (value: number | null | undefined, digits = 1) =>
  value == null || !Number.isFinite(value) ? 'Unavailable' : `${value.toFixed(digits)}%`;
const fmtMoney = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? 'Unavailable' : `$${value.toFixed(2)}bn`;

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-md border border-[hsl(var(--card-border))] p-3">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{label}</div>
      <div className="mt-1 font-data text-sm font-semibold tabular-nums">{value}</div>
      {detail && <div className="mt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{detail}</div>}
    </div>
  );
}

export default function CompanyContextPanel({
  profile,
  preRevenue = false,
  valuationMethod,
}: {
  profile: CompanyContextProfile | null | undefined;
  preRevenue?: boolean;
  valuationMethod: string;
}) {
  const phase = classifyCompanyPhase(profile, preRevenue);
  const latestMargin = profile?.operatingMarginHistory.at(-1);
  const latestRevenue = profile?.revenueHistory.at(-1);
  const fcfAfterStockComp = profile?.freeCashFlowAfterStockCompB;
  const providers = [...(profile?.revenueHistory ?? []), ...(profile?.operatingMarginHistory ?? [])]
    .flatMap((year) => year.sources ?? [])
    .map((source) => source.provider);
  const sourceNote = providers.includes('yahoo')
    ? 'Yahoo fallback data is present in the annual history.'
    : providers.includes('sec')
      ? 'Annual SEC filing sources are present in the reported history.'
      : 'Period-level source metadata is unavailable here; check the input audit below.';
  const hasProfileData = !!profile && (
    profile.revenueHistory.length > 0 ||
    profile.operatingMarginHistory.length > 0 ||
    profile.operatingCashFlowB != null ||
    profile.freeCashFlowB != null
  );

  return (
    <div className="px-5 py-4 sm:px-7" data-testid="company-context-panel">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.9fr)]">
        <section className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--muted)/.18)] p-4">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Descriptive business phase</div>
          <h3 className="mt-1 text-lg font-semibold">{phase.label}</h3>
          <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{phase.explanation}</p>
          <div className="mt-3 space-y-1 text-[11px] leading-4">
            <div className="flex justify-between gap-3"><span className="text-[hsl(var(--muted-foreground))]">Revenue growth, 3 years</span><span className="font-data font-semibold">{fmtPct(phase.revenueGrowthPct)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[hsl(var(--muted-foreground))]">Operating-margin change, 3 years</span><span className="font-data font-semibold">{phase.marginChangePts == null ? 'Unavailable' : `${phase.marginChangePts > 0 ? '+' : ''}${phase.marginChangePts.toFixed(1)} pts`}</span></div>
            {phase.latestFiscalYear != null && <div className="pt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Latest reported fiscal year: FY{phase.latestFiscalYear}</div>}
          </div>
        </section>

        <section>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <Metric
              label="Profitability"
              value={fmtPct(latestMargin?.value)}
              detail={latestMargin ? `Operating margin · FY${latestMargin.fy}; gross margin ${fmtPct(profile?.grossMarginPct)}` : 'Latest reported operating margin'}
            />
            <Metric
              label="Growth"
              value={fmtPct(profile?.revenueCagr5yPct)}
              detail="Revenue CAGR · five-year history"
            />
            <Metric
              label="Cash generation"
              value={fmtMoney(profile?.operatingCashFlowB)}
              detail={`Operating cash flow${latestRevenue ? ` · latest FY${latestRevenue.fy}` : ''}`}
            />
            <Metric
              label="Cash returned"
              value={fmtPct(profile?.financials?.payoutPct3y, 0)}
              detail={profile?.dividendYears == null ? 'Dividends + buybacks / net income · 3 years' : `${profile.dividendYears} consecutive dividend years in available history`}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px]">
            <span className="text-[hsl(var(--muted-foreground))]">
              Reported free cash flow: <strong className="font-data text-[hsl(var(--foreground))]">{fmtMoney(profile?.freeCashFlowB)}</strong>
              {profile?.fcfPositiveYearsOf5 != null ? ` · positive in ${profile.fcfPositiveYearsOf5} of the last 5 years` : ''}
            </span>
            {fcfAfterStockComp != null && Number.isFinite(fcfAfterStockComp) && (
              <span className="text-[hsl(var(--muted-foreground))]">After stock compensation: <strong className="font-data text-[hsl(var(--foreground))]">{fmtMoney(fcfAfterStockComp)}</strong></span>
            )}
          </div>
          <div className="mt-3 rounded-md border border-[hsl(var(--card-border))] px-3 py-2 text-xs leading-5">
            <span className="font-semibold">Valuation method in use:</span> <span>{valuationMethod}</span>
          </div>
        </section>
      </div>
      <p className="mt-3 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
        {hasProfileData
          ? `${sourceNote} These indicators are not a standalone rating. Phase labels are rule-based, can misread cyclical or acquisition-driven changes, and do not change the valuation or call. Missing figures are not treated as zero.`
          : 'Reported financial history is unavailable for this company. No phase or financial snapshot is inferred; see the source and data-quality details below.'}
      </p>
    </div>
  );
}
