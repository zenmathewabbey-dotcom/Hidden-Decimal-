import { useEffect, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { customFetch } from '@workspace/api-client-react';
import type { TrackedStock } from '@/lib/tracked-stocks-storage';

type PortfolioHistory = {
  holdings: string[];
  benchmark: 'SPY';
  from: string;
  through: string;
  points: { date: string; portfolioPct: number; benchmarkPct: number }[];
};

export default function TrackedPerformanceChart({ stocks, active, refreshKey }: { stocks: TrackedStock[]; active: boolean; refreshKey: string | null }) {
  const [history, setHistory] = useState<PortfolioHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !stocks.length || !refreshKey) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHistory(null);
    const holdings = stocks.map(({ ticker, addedAt }) => ({ symbol: ticker, addedAt }));
    void customFetch<PortfolioHistory>(`/api/market/tracked-portfolio-performance?holdings=${encodeURIComponent(JSON.stringify(holdings))}`)
      .then((result) => { if (!cancelled) setHistory(result); })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Portfolio performance history is unavailable.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [active, stocks, refreshKey]);

  if (!stocks.length) return null;
  const chartPoints = history?.points.map((point) => ({
    ...point,
    timestamp: new Date(`${point.date}T00:00:00`).getTime(),
  })) ?? [];
  return (
    <section className="mt-4 rounded-xl border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-4 shadow-sm sm:p-5" data-testid="tracked-performance-chart">
      <div>
        <h2 className="text-base font-semibold">Portfolio vs. S&amp;P 500</h2>
        <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
          Daily cumulative return for your tracked portfolio compared with SPY.
        </p>
      </div>
      {loading || !refreshKey ? <div className="flex h-64 items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">Loading portfolio history…</div>
        : error ? <div className="flex h-24 items-center text-sm text-[hsl(var(--muted-foreground))]" role="status">{error}</div>
          : history && history.points.length >= 2 ? (
            <div className="mt-3 h-64 w-full" data-testid="tracked-performance-plot">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartPoints} margin={{ top: 8, right: 20, bottom: 4, left: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--card-border))" />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={(value: number) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    tickCount={7}
                    minTickGap={32}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis tickFormatter={(value: number) => `${value.toFixed(0)}%`} tick={{ fontSize: 11 }} width={48} domain={['auto', 'auto']} />
                  <Tooltip labelFormatter={(value) => new Date(Number(value)).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })} formatter={(value) => [`${Number(value).toFixed(2)}%`, 'Return']} />
                  <Legend />
                  <Line type="monotone" dataKey="portfolioPct" name="Tracked portfolio" stroke="#1F74AD" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
                  <Line type="monotone" dataKey="benchmarkPct" name="S&P 500 (SPY)" stroke="#E98E2E" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <div className="flex h-24 items-center text-sm text-[hsl(var(--muted-foreground))]">Only one available trading-day close is in the tracked period so far. The chart will extend as later closes become available.</div>}
      <p className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
        {history ? `Daily close data through ${new Date(`${history.through}T00:00:00`).toLocaleDateString()}. ` : ''}
        Equal-weighted and rebalanced daily. The short baseline before tracking begins is uninvested; each stock joins on its tracked date. Adjusted prices include dividends and splits. This is a model portfolio, not dollar-weighted, and excludes fees and taxes; the summary above is price-only.
      </p>
    </section>
  );
}
