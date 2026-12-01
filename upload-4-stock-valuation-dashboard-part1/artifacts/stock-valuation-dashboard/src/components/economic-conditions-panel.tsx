import { useGetEconomicConditions, getGetEconomicConditionsQueryKey } from '@workspace/api-client-react';
import { Activity, ArrowDownRight, ArrowUpRight, ExternalLink, RefreshCw } from 'lucide-react';

const dateLabel = (value: string | null | undefined) => {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
};

const numberLabel = (value: number | null | undefined) => (
  value == null || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: 3 })
);

const changeLabel = (value: number | null, unit: string) => {
  if (value == null || !Number.isFinite(value)) return 'Change unavailable';
  const amount = `${value > 0 ? '+' : ''}${numberLabel(value)}`;
  const changeUnit = unit.includes('%') || unit === 'percentage points' ? 'pp' : unit;
  return changeUnit ? `${amount} ${changeUnit}` : amount;
};

const indicatorGuides: Record<string, { measures: string; stockImpact: string }> = {
  PAYEMS: {
    measures: 'How many jobs employers added or lost outside farming.',
    stockImpact: 'More jobs can support household spending and company sales; very strong hiring can also keep inflation and interest rates higher.',
  },
  UNRATE: {
    measures: 'The share of people in the labor force who are looking for work but do not have a job.',
    stockImpact: 'A rising rate can point to weaker demand and sales. A very low rate can support spending but sometimes add wage and inflation pressure.',
  },
  DFF: {
    measures: 'The overnight interest rate banks actually charge one another.',
    stockImpact: 'Higher rates can make loans more expensive and reduce what investors are willing to pay for future profits.',
  },
  DGS10: {
    measures: 'The U.S. government bond rate for borrowing over about 10 years.',
    stockImpact: 'Higher yields can make future company profits worth less today, though yields can also rise when growth expectations improve.',
  },
  DGS2: {
    measures: 'The U.S. government bond rate for borrowing over about 2 years.',
    stockImpact: 'It reflects near-term rate expectations; higher rates can raise borrowing costs and put pressure on stock valuations.',
  },
  ICSA: {
    measures: 'The number of people filing for unemployment benefits for the first time each week.',
    stockImpact: 'A sustained rise can be an early sign that jobs and spending may weaken; one weekly move alone can be noisy.',
  },
  BAMLH0A0HYM2: {
    measures: 'The extra interest riskier companies pay to borrow, compared with U.S. government bonds.',
    stockImpact: 'A wider spread means credit is more costly or investors see more risk, which can pressure heavily indebted companies.',
  },
  DFII10: {
    measures: 'The estimated inflation-adjusted yield on a 10-year U.S. Treasury bond.',
    stockImpact: 'Higher real yields can make long-term expected profits less valuable today, especially for companies priced on distant growth.',
  },
  CPIAUCSL: {
    measures: 'How prices for a broad basket of household goods and services change over a year.',
    stockImpact: 'Faster price growth can squeeze customers or company margins and keep rates higher; slower inflation can help, depending on demand.',
  },
  PCEPILFE: {
    measures: 'Yearly price growth excluding food and energy, which often move sharply month to month.',
    stockImpact: 'Persistent core inflation can keep interest rates higher and weigh on valuation multiples; it is one input, not a stock signal.',
  },
  GDPC1: {
    measures: 'How much the U.S. economy produces, adjusted for inflation, compared with a year earlier.',
    stockImpact: 'Stronger growth can support company sales and profits, while unexpectedly hot growth may also keep interest rates elevated.',
  },
  RSAFS: {
    measures: 'How much retailers sell compared with the same month a year earlier; this measure is not adjusted for inflation.',
    stockImpact: 'Growing sales can support consumer-company revenue, but some growth may simply reflect higher prices rather than more items sold.',
  },
  'DGS10-DGS2': {
    measures: 'The 10-year Treasury yield minus the 2-year yield—the gap between longer- and shorter-term borrowing rates.',
    stockImpact: 'A negative gap can signal concern about future growth, but it is not a reliable timing tool or a prediction by itself.',
  },
};

function HistoryLine({ observations, label }: { observations: { date: string; value: number }[]; label: string }) {
  const points = observations.filter((item) => Number.isFinite(item.value)).slice(-24);
  if (points.length < 2) {
    return <div className="flex h-12 items-center text-[11px] text-[hsl(var(--muted-foreground))]" data-testid={`indicator-history-${label}`}>Not enough observations to chart history</div>;
  }
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || 1;
  const coordinates = values.map((value, index) => `${(index / (values.length - 1)) * 100},${38 - ((value - min) / spread) * 30}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <div className="mt-3" data-testid={`indicator-history-${label}`}>
      <svg viewBox="0 0 100 44" preserveAspectRatio="none" role="img" aria-label={`${label} history from ${dateLabel(first.date)} to ${dateLabel(last.date)}`} className="h-12 w-full overflow-visible">
        <line x1="0" y1="39" x2="100" y2="39" stroke="hsl(var(--border))" strokeWidth="0.7" />
        <polyline points={coordinates} fill="none" stroke="hsl(var(--accent))" strokeWidth="1.7" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx="100" cy={38 - ((last.value - min) / spread) * 30} r="1.5" fill="hsl(var(--accent))" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-0.5 flex justify-between font-data text-[9px] text-[hsl(var(--muted-foreground))]">
        <span>{dateLabel(first.date)}</span><span>{dateLabel(last.date)}</span>
      </div>
    </div>
  );
}

export default function EconomicConditionsPanel({ active = true }: { active?: boolean }) {
  const { data, isLoading, isError, error, refetch, isFetching } = useGetEconomicConditions({
    query: { queryKey: getGetEconomicConditionsQueryKey(), enabled: active, staleTime: 15 * 60 * 1000 },
  });
  const hasData = Boolean(data);
  const indicators = data?.indicators ?? [];
  const notices = [...(data?.tariffNotices ?? [])].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const partial = Boolean(data && (data.warnings.length > 0 || indicators.some((item) => item.latestValue == null || !item.latestDate || !item.sourceUrl) || (indicators.length === 0 && notices.length === 0)));
  const errorMessage = (error as { data?: { error?: string }; message?: string } | null)?.data?.error
    ?? (error as { message?: string } | null)?.message
    ?? 'The economic conditions feed could not be loaded.';

  return (
    <section className="min-w-0" data-testid="economic-conditions-panel" aria-labelledby="economic-conditions-heading">
      <header className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Macro context · source-auditable</p>
            <h2 id="economic-conditions-heading" className="mt-1 font-display text-xl tracking-tight">Economic conditions</h2>
            <p className="mt-1 max-w-3xl text-sm leading-5 text-[hsl(var(--muted-foreground))]">
              Growth, labor, inflation, rates, and credit indicators with source dates and historical context. These observations are not company forecasts.
            </p>
          </div>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} data-testid="button-refresh-economic-conditions"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-[hsl(var(--input))] bg-[hsl(var(--card))] px-3 text-xs font-semibold text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--secondary))] disabled:cursor-wait disabled:opacity-60"
            aria-label="Refresh economic conditions">
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
            {isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]" data-testid="economic-conditions-meta">
          <span className="inline-flex items-center gap-1.5"><Activity size={12} /> {indicators.length} indicators</span>
          <span>{notices.length} tariff notices</span>
          {data?.updatedAt && <span>Feed updated {dateLabel(data.updatedAt)}</span>}
        </div>
      </header>

      {isLoading && !hasData && (
        <div className="grid gap-3 p-5 sm:grid-cols-2 sm:px-7" aria-label="Loading economic conditions" data-testid="economic-conditions-loading">
          {[0, 1, 2, 3].map((item) => <div key={item} className="metric-card min-h-36 p-4">
            <div className="skeleton h-3 w-2/5" /><div className="skeleton mt-4 h-7 w-1/2" />
            <div className="skeleton mt-3 h-3 w-4/5" /><div className="skeleton mt-5 h-8 w-full" />
          </div>)}
        </div>
      )}

      {isError && !hasData && (
        <div className="m-5 rounded-lg border border-[hsl(var(--destructive)/0.35)] bg-[hsl(var(--destructive)/0.05)] p-4 sm:mx-7" role="alert" data-testid="economic-conditions-error">
          <div className="text-sm font-semibold">Economic data is unavailable</div>
          <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{errorMessage}</p>
          <button type="button" onClick={() => void refetch()} data-testid="button-retry-economic-conditions"
            className="mt-3 h-8 rounded-[6px] bg-[hsl(var(--primary))] px-3 text-xs font-semibold text-[hsl(var(--primary-foreground))]">
            Try again
          </button>
        </div>
      )}

      {partial && (
        <div className="mx-5 mt-4 rounded-md border border-[hsl(38 70% 66%)] bg-[hsl(42 80% 94%)] px-3 py-2.5 text-xs leading-5 text-[hsl(30 55% 27%)] sm:mx-7" role="status" data-testid="economic-conditions-partial">
          <span className="font-semibold">Partial coverage.</span>{' '}
          {data?.warnings.length
            ? data.warnings.join(' ')
            : 'Some series or source details are missing; values are shown only where returned.'}
        </div>
      )}

      {hasData && indicators.length === 0 && notices.length === 0 && (
        <div className="mx-5 my-4 rounded-lg border border-dashed border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/0.35)] px-4 py-7 text-center sm:mx-7" data-testid="economic-conditions-empty">
          <p className="text-sm font-semibold">No economic observations are available</p>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">The feed returned no indicators or tariff notices. Refresh to check for an update.</p>
        </div>
      )}

      {indicators.length > 0 && (
        <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7" data-testid="economic-indicators">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="section-label">Indicator register</h3>
            <span className="text-[10px] text-[hsl(var(--muted-foreground))]">Latest reported value · change · available-history percentile</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {indicators.map((indicator) => {
              const rising = indicator.change != null && indicator.change > 0;
              const falling = indicator.change != null && indicator.change < 0;
              return (
                <article key={indicator.id} className="metric-card min-w-0 p-3.5 sm:p-4" data-testid={`economic-indicator-${indicator.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="truncate text-sm font-semibold" title={indicator.label}>{indicator.label}</h4>
                      <p className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{indicator.latestDate ? dateLabel(indicator.latestDate) : 'Latest date unavailable'}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-data text-lg font-medium tabular-nums" data-testid={`economic-value-${indicator.id}`}>
                        {numberLabel(indicator.latestValue)}<span className="ml-1 text-[10px] text-[hsl(var(--muted-foreground))]">{indicator.unit}</span>
                      </div>
                      <div className={`inline-flex items-center gap-1 font-data text-[10px] tabular-nums ${rising ? 'text-[hsl(148 55% 28%)]' : falling ? 'text-[hsl(0 62% 38%)]' : 'text-[hsl(var(--muted-foreground))]'}`}
                        data-testid={`economic-change-${indicator.id}`}>
                        {rising ? <ArrowUpRight size={12} /> : falling ? <ArrowDownRight size={12} /> : null}
                        {changeLabel(indicator.change, indicator.unit)}
                      </div>
                    </div>
                  </div>
                  {indicatorGuides[indicator.id] && (
                    <div className="mt-3 rounded-md bg-[hsl(var(--secondary)/0.45)] px-3 py-2.5 text-[11px] leading-[1.55] text-[hsl(var(--muted-foreground))]" data-testid={`economic-guide-${indicator.id}`}>
                      <p><span className="font-semibold text-[hsl(var(--foreground))]">What it measures:</span> {indicatorGuides[indicator.id].measures}</p>
                      <p className="mt-1"><span className="font-semibold text-[hsl(var(--foreground))]">Why stocks care:</span> {indicatorGuides[indicator.id].stockImpact}</p>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-[hsl(var(--card-border))] pt-2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
                    <span>Previous: {numberLabel(indicator.previousValue)} {indicator.unit}</span>
                    <span>{indicator.previousDate ? dateLabel(indicator.previousDate) : 'Previous date unavailable'}</span>
                    <span>{indicator.historicalPercentile == null ? 'Historical percentile unavailable' : `Available-history percentile: ${numberLabel(indicator.historicalPercentile)}th`}</span>
                  </div>
                  <HistoryLine observations={indicator.observations} label={indicator.id} />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[hsl(var(--card-border))] pt-2 text-[10px]">
                    <span className="text-[hsl(var(--muted-foreground))]">Source: {indicator.sourceName || 'Not provided'}</span>
                    {indicator.sourceUrl && <a href={indicator.sourceUrl} target="_blank" rel="noreferrer" data-testid={`link-economic-source-${indicator.id}`}
                      className="inline-flex items-center gap-1 font-semibold text-[hsl(var(--accent))] hover:underline">
                      View source <ExternalLink size={11} />
                    </a>}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {notices.length > 0 && (
        <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7" data-testid="economic-tariff-notices">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h3 className="section-label">Recent tariff notices</h3>
            <span className="text-[10px] text-[hsl(var(--muted-foreground))]">Published notices · newest first</span>
          </div>
          <div className="divide-y divide-[hsl(var(--card-border))]">
            {notices.map((notice, index) => (
              <article key={`${notice.url}-${notice.publishedAt}-${index}`} className="py-3 first:pt-0 last:pb-0" data-testid={`tariff-notice-${index}`}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
                  <time dateTime={notice.publishedAt}>{dateLabel(notice.publishedAt)}</time>
                  <span aria-hidden="true">·</span><span>{notice.agency || 'Agency not provided'}</span>
                </div>
                <a href={notice.url} target="_blank" rel="noreferrer" data-testid={`link-tariff-notice-${index}`}
                  className="mt-1 inline-flex items-start gap-1 text-sm font-semibold leading-5 text-[hsl(var(--foreground))] hover:text-[hsl(var(--accent))]">
                  {notice.title}<ExternalLink size={13} className="mt-1 shrink-0 text-[hsl(var(--accent))]" />
                </a>
                {notice.abstract && <p className="mt-1 max-w-4xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">{notice.abstract}</p>}
              </article>
            ))}
          </div>
        </div>
      )}

      <footer className="px-5 py-4 sm:px-7">
        <p className="text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="economic-release-lag-note">
          Economic releases are published on their own schedules and may describe conditions from weeks or months earlier. Percentiles use the available FRED observations for each series; some histories are shorter than five years.
        </p>
        <p className="mt-2 border-l-2 border-[hsl(var(--accent)/0.55)] pl-3 text-xs font-semibold leading-5" data-testid="economic-conditions-disclaimer">
          Context only. This report does not automatically alter stock valuations, forecasts, or investment calls.
        </p>
      </footer>
    </section>
  );
}
