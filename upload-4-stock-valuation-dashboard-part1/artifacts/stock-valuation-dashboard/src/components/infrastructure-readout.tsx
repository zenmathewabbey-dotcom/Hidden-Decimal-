import type { DataQuality } from '@/lib/data-quality';

type InfrastructureReadoutProps = {
  ticker: string;
  price: number;
  revenueB: number;
  sharesB: number;
  cashB: number;
  debtB: number;
  profile: {
    backlogB: number | null;
    nonRecourseDebtB: number | null;
    leaseLiabilityB: number | null;
    operatingCashFlowB: number | null;
    capexB: number | null;
    freeCashFlowB: number | null;
    operatingMarginHistory: Array<{ fy: number; end: string; value: number }>;
  };
  dataQuality: DataQuality;
  call: { action: string; why: string };
  dcf: { perShare: number; reliability: { checks: Array<{ label: string; pass: boolean }> } } | null;
  market: {
    currentEvRevenue: number;
    revenueMultipleBase: number;
    revenueMultipleWeighted: number;
    revenueMultipleBear: number;
    revenueMultipleBull: number;
  };
};

const fmt = (n: number, digits = 1) => Number.isFinite(n)
  ? n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  : '—';
const usd = (n: number) => Number.isFinite(n) ? `$${fmt(n, 2)}` : '—';
const billions = (n: number | null) => n != null && Number.isFinite(n) ? `$${fmt(n, 2)}B` : 'Not available';

export function infrastructureMetrics(input: Pick<InfrastructureReadoutProps, 'revenueB' | 'cashB' | 'debtB' | 'profile'>) {
  return {
    backlogCoverage: input.profile.backlogB != null && input.revenueB > 0
      ? input.profile.backlogB / input.revenueB
      : null,
    debtToRevenue: input.revenueB > 0 ? input.debtB / input.revenueB : null,
    netDebtB: input.debtB - input.cashB,
    marginRange: input.profile.operatingMarginHistory.length
      ? {
        low: Math.min(...input.profile.operatingMarginHistory.map((row) => row.value)),
        high: Math.max(...input.profile.operatingMarginHistory.map((row) => row.value)),
      }
      : null,
  };
}

export default function InfrastructureReadout(props: InfrastructureReadoutProps) {
  const metrics = infrastructureMetrics(props);
  const checks = props.dcf?.reliability.checks ?? [];
  const checksPassed = checks.filter((check) => check.pass).length;
  const values = [
    ['Revenue (TTM)', billions(props.revenueB)],
    ['Debt less cash', billions(metrics.netDebtB)],
    ['Debt / TTM revenue', metrics.debtToRevenue == null ? 'Not available' : `${fmt(metrics.debtToRevenue, 2)}×`],
    ['Non-recourse debt', billions(props.profile.nonRecourseDebtB)],
    ['Operating lease liabilities', billions(props.profile.leaseLiabilityB)],
    ['Reported operating cash flow', billions(props.profile.operatingCashFlowB)],
    ['Reported capital spending', billions(props.profile.capexB)],
    ['Reported free cash flow', billions(props.profile.freeCashFlowB)],
    ['Remaining performance obligations', billions(props.profile.backlogB)],
    ['Backlog / TTM revenue', metrics.backlogCoverage == null ? 'Not available' : `${fmt(metrics.backlogCoverage, 1)}×`],
  ] as const;

  return (
    <section className="metric-card mt-5 overflow-hidden" data-testid="panel-infrastructure-readout" aria-labelledby="infrastructure-readout-title">
      <header className="surface-grid border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="section-label">Infrastructure underwriting</div>
        <h2 id="infrastructure-readout-title" className="mt-2 text-xl font-semibold tracking-[-0.03em]">
          Contract demand is not yet cash-flow value
        </h2>
        <p className="mt-2 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
          Filing-based indicators for {props.ticker}. Backlog is contracted revenue, not a delivery schedule or profit forecast.
          It does not establish how much capacity, financing or maintenance spending is needed to fulfill those contracts.
        </p>
      </header>
      <div className="grid gap-5 p-5 sm:p-7">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {values.map(([label, value]) => (
            <div key={label} className="rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5">
              <div className="section-label">{label}</div>
              <div className="mt-1 font-data text-sm font-semibold">{value}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-[hsl(var(--card-border))] p-4">
            <div className="section-label">Intrinsic cash-flow result</div>
            <div className="mt-1 text-lg font-semibold">
              {props.dcf && Number.isFinite(props.dcf.perShare) ? usd(props.dcf.perShare) : 'Not supported'}
              <span className="ml-2 text-xs font-normal text-[hsl(var(--muted-foreground))]">per share · not a price target when negative</span>
            </div>
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              {checks.length ? `${checksPassed} of ${checks.length} DCF integrity checks pass.` : 'DCF integrity checks are unavailable.'}
              {' '}The official call remains <strong>{props.call.action}</strong>: {props.call.why}
            </p>
          </div>
          <div className="rounded-lg border border-[hsl(var(--card-border))] p-4">
            <div className="section-label">Market-multiple reference · separate from intrinsic value</div>
            <div className="mt-2 grid grid-cols-2 gap-2 font-data text-xs sm:grid-cols-4">
              <div><div className="text-[hsl(var(--muted-foreground))]">Current EV / revenue</div><div className="mt-1 text-sm font-semibold">{fmt(props.market.currentEvRevenue, 2)}×</div></div>
              <div><div className="text-[hsl(var(--muted-foreground))]">Base reference</div><div className="mt-1 text-sm font-semibold">{usd(props.market.revenueMultipleBase)}</div></div>
              <div><div className="text-[hsl(var(--muted-foreground))]">Weighted range</div><div className="mt-1 text-sm font-semibold">{usd(props.market.revenueMultipleBear)}–{usd(props.market.revenueMultipleBull)}</div></div>
              <div><div className="text-[hsl(var(--muted-foreground))]">Weighted reference</div><div className="mt-1 text-sm font-semibold">{usd(props.market.revenueMultipleWeighted)}</div></div>
            </div>
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              This comparison assumes market revenue multiples persist. It is not cash-flow-backed and does not turn a no-call into a Buy, Hold or Sell.
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-[hsl(38_80%_50%/.35)] bg-[hsl(38_80%_50%/.06)] px-4 py-3 text-xs leading-5">
          <strong>What a supported infrastructure call still needs:</strong> contract delivery timing, capacity online and under construction,
          utilization and power costs, growth versus maintenance capex, funding terms, customer concentration, equipment life, and dilution.
          Missing disclosures stay unfilled; the model will not treat backlog or a peer multiple as proof of value.
          <span className="ml-1 text-[hsl(var(--muted-foreground))]">Data grade {props.dataQuality.grade} · price {usd(props.price)} · {fmt(props.sharesB, 3)}B shares.</span>
        </div>
      </div>
    </section>
  );
}
