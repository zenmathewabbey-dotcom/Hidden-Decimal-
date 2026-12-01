import { useCallback, useEffect, useRef, useState } from 'react';
import { customFetch, getMacroValuationInputs } from '@workspace/api-client-react';
import { ArrowUpRight, RefreshCw, X } from 'lucide-react';
import type { TrackedStock } from '@/lib/tracked-stocks-storage';
import { matchedAverageReturns } from '@/lib/tracked-returns';
import { fetchWithNetworkRetry } from '@/lib/network-retry';
import { requiresInvestmentReview, revalueTrackedStock, type FreshCompanyQuote, type MacroValuationInputs } from '@/lib/tracked-macro-revaluation';
import TrackedPerformanceChart from '@/components/tracked-performance-chart';
export type { TrackedStock } from '@/lib/tracked-stocks-storage';

type LatestQuote = { price: number | null; asOf: string | null; error: string | null; quote: FreshCompanyQuote | null };
type BenchmarkQuote = { symbol: string; price: number; asOf: string | null };
type QuoteTask = { key: string; run: () => Promise<LatestQuote> };

type Props = {
  stocks: TrackedStock[];
  onRemove: (ticker: string) => void;
  onOpen: (ticker: string) => void;
  onOpenEconomic?: () => void;
  active: boolean;
};

const money = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const percent = (value: number) =>
  `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

async function settleTasks(
  tasks: QuoteTask[],
  onSettled: (key: string, result: PromiseSettledResult<LatestQuote>) => void,
  concurrency = 2,
) {
  const results: PromiseSettledResult<LatestQuote>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await tasks[index].run() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
      onSettled(tasks[index].key, results[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

export default function TrackedStocksPanel({ stocks, onRemove, onOpen, onOpenEconomic, active }: Props) {
  const [quotes, setQuotes] = useState<Record<string, LatestQuote>>({});
  const [macroContexts, setMacroContexts] = useState<Record<string, MacroValuationInputs | null>>({});
  const [macroRefreshing, setMacroRefreshing] = useState(false);
  const [macroError, setMacroError] = useState<string | null>(null);
  const [macroCheckedAt, setMacroCheckedAt] = useState<string | null>(null);
  const macroRefreshingRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const refreshingRef = useRef(false);
  const returnRows = stocks.map((stock) => {
    const latest = quotes[stock.ticker];
    const adjustedEntry = quotes[`ENTRY:${stock.ticker}`]?.price;
    const change = latest?.price != null && adjustedEntry != null && adjustedEntry > 0 ? (latest.price / adjustedEntry - 1) * 100 : null;
    const benchmarkStart = stock.benchmarkEntryPrice ?? quotes[`SPY-ENTRY:${stock.ticker}`]?.price;
    const benchmarkChange = benchmarkStart != null && benchmarkStart > 0 && quotes.SPY?.price != null
      ? (quotes.SPY.price / benchmarkStart - 1) * 100
      : null;
    return { stock, latest, change, benchmarkChange };
  });
  const summary = matchedAverageReturns(returnRows.map(({ change, benchmarkChange }) => ({
    trackedPct: change,
    benchmarkPct: benchmarkChange,
  })));

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    if (!stocks.length) {
      setQuotes({});
      setUpdatedAt(new Date().toISOString());
      return;
    }
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const tasks: QuoteTask[] = [{
        key: 'SPY',
        run: () => fetchWithNetworkRetry(() => customFetch<BenchmarkQuote>('/api/market/benchmark-price', { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
          .then((quote) => ({ price: quote.price, asOf: quote.asOf, error: null, quote: null })),
      }];
      for (const stock of stocks) {
        const entryDate = stock.addedAt.slice(0, 10);
        tasks.push({
          key: `ENTRY:${stock.ticker}`,
          run: () => fetchWithNetworkRetry(() => customFetch<BenchmarkQuote>(
            `/api/market/adjusted-entry-price?symbol=${encodeURIComponent(stock.ticker)}&price=${encodeURIComponent(stock.entryPrice)}&asOf=${encodeURIComponent(entryDate)}`,
            { cache: 'no-store', signal: AbortSignal.timeout(30_000) },
          )).then((quote) => ({ price: quote.price, asOf: quote.asOf, error: null, quote: null })),
        });
        tasks.push({
          key: stock.ticker,
          run: () => fetchWithNetworkRetry(() => customFetch<FreshCompanyQuote>(`/api/quote?symbol=${encodeURIComponent(stock.ticker)}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
            .then((quote) => {
              if (quote.symbol !== stock.ticker) throw new Error(`The quote service returned ${quote.symbol} for ${stock.ticker}.`);
              return { price: quote.price, asOf: quote.priceSource?.asOf ?? null, error: null, quote };
            }),
        });
        if (stock.benchmarkEntryPrice == null) {
          const timestamp = Date.parse(stock.addedAt);
          if (!Number.isFinite(timestamp)) {
            tasks.push({
              key: `SPY-ENTRY:${stock.ticker}`,
              run: async () => ({ price: null, asOf: null, error: 'Entry date is invalid; S&P 500 comparison is unavailable.', quote: null }),
            });
          } else {
            const date = new Date(timestamp).toISOString().slice(0, 10);
            tasks.push({
              key: `SPY-ENTRY:${stock.ticker}`,
              run: () => fetchWithNetworkRetry(() => customFetch<BenchmarkQuote>(`/api/market/benchmark-price?asOf=${date}`, { signal: AbortSignal.timeout(30_000) }))
                .then((quote) => ({ price: quote.price, asOf: quote.asOf, error: null, quote: null })),
            });
          }
        }
      }
      await settleTasks(tasks, (key, result) => {
        setQuotes((previous) => ({
          ...previous,
          [key]: result.status === 'fulfilled'
            ? result.value
            : { ...previous[key], quote: previous[key]?.quote ?? null, error: result.reason instanceof Error ? result.reason.message : 'Quote unavailable' },
        }));
      });
      setUpdatedAt(new Date().toISOString());
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [stocks]);

  const refreshMacroContexts = useCallback(async () => {
    if (!stocks.length || macroRefreshingRef.current) return;
    macroRefreshingRef.current = true;
    setMacroRefreshing(true);
    setMacroError(null);
    try {
      const macroInputs = await fetchWithNetworkRetry(
        () => getMacroValuationInputs({ signal: AbortSignal.timeout(30_000) }),
      );
      const contexts = Object.fromEntries(stocks.map((stock) => [stock.ticker, macroInputs]));
      setMacroContexts(contexts);
      setMacroCheckedAt(new Date().toISOString());
    } catch (error) {
      setMacroContexts(Object.fromEntries(stocks.map((stock) => [stock.ticker, null])));
      setMacroError(error instanceof Error ? error.message : 'Current Treasury and equity risk-premium inputs are unavailable.');
    } finally {
      macroRefreshingRef.current = false;
      setMacroRefreshing(false);
    }
  }, [stocks]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 5 * 60 * 1000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [active, refresh]);

  useEffect(() => {
    if (!active) return;
    void refreshMacroContexts();
    const interval = window.setInterval(() => { void refreshMacroContexts(); }, 6 * 60 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [active, refreshMacroContexts]);

  const macroComparisons = stocks.map((stock) => {
    const latest = quotes[stock.ticker];
    return revalueTrackedStock(
      stock,
      macroContexts[stock.ticker],
      latest?.error ? null : latest?.price,
      latest?.error ? null : latest?.quote,
      latest?.error ?? null,
    );
  });
  const macroAlerts = macroComparisons.filter(requiresInvestmentReview);
  const macroUnavailableCount = stocks.filter((stock) => Object.hasOwn(macroContexts, stock.ticker)
    && (!macroContexts[stock.ticker]?.riskFree || !macroContexts[stock.ticker]?.erp)).length;
  const companyUnavailableCount = macroComparisons.filter((comparison) => comparison.status === 'company-data-missing').length;
  const missingMacroBaselines = stocks.filter((stock) => stock.valuationSnapshot?.modelKind === 'special'
    ? !stock.valuationSnapshot.specialInputs
    : !stock.valuationSnapshot?.dcfInputs);

  return (
    <div className="flex flex-col px-5 py-5 sm:px-7" data-testid="tracked-stocks">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="eyebrow">Your list</div>
          <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em]">Tracked stocks</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">
            Entry price stays fixed for your return calculation. Latest prices refresh when this tab opens, when you return to the app, and every 5 minutes while it stays open.
          </p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={refreshing} className="flex h-9 items-center gap-2 rounded-md border border-[hsl(var(--card-border))] px-3 text-sm font-semibold disabled:opacity-50" data-testid="button-refresh-tracked">
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh prices
        </button>
      </div>
      {updatedAt && <p className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]">Last checked {new Date(updatedAt).toLocaleString()}</p>}
      {stocks.length > 0 && (
        <section className="order-last mt-4 rounded-xl border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-4 text-[hsl(var(--card-foreground))] shadow-sm sm:p-5" data-testid="tracked-macro-monitor">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="eyebrow">Portfolio monitoring</div>
              <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em]">Tracked investment review</h2>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                Compare each saved valuation with current company and market data. A changed signal prompts a review; it never changes your forecast or makes a hold or sell decision.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              {onOpenEconomic && <button type="button" onClick={onOpenEconomic} className="flex h-8 items-center gap-1 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] px-2.5 text-xs font-semibold hover:bg-[hsl(var(--muted))]" data-testid="button-open-economic-conditions">Economic Conditions <ArrowUpRight size={12} /></button>}
              <button type="button" onClick={() => void refreshMacroContexts()} disabled={macroRefreshing} className="flex h-8 items-center gap-1.5 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] px-2.5 text-xs font-semibold hover:bg-[hsl(var(--muted))] disabled:opacity-50" data-testid="button-refresh-macro-review">
                <RefreshCw size={12} className={macroRefreshing ? 'animate-spin' : ''} /> Check macro inputs
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-3" data-testid="tracked-review-guide">
            <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] p-3">
              <h3 className="text-xs font-semibold">Company data and prices</h3>
              <p className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Prices refresh on entry, when you return to the app, and every 5 minutes while this view is open. Missing or backup filing inputs are identified in the review.</p>
            </div>
            <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] p-3">
              <h3 className="text-xs font-semibold">Treasury and risk premium</h3>
              <p className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Shared valuation rates refresh every six hours. Economic release context is shown separately.</p>
            </div>
            <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] p-3">
              <h3 className="text-xs font-semibold">Your saved forecast</h3>
              <p className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Saved assumptions stay unchanged. Review the full research before deciding whether to update them.</p>
            </div>
          </div>

          {(macroRefreshing || macroError) && (
            <p className="mt-3 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]" role={macroError ? 'alert' : undefined} data-testid="macro-review-status">
              {macroRefreshing ? 'Loading shared Treasury and equity risk-premium inputs…' : `Could not retrieve current macro inputs: ${macroError} No conclusion is available for this check.`}
            </p>
          )}
          {!macroRefreshing && !macroError && macroCheckedAt && (
            <p className="mt-3 text-[11px] text-[hsl(var(--muted-foreground))]" data-testid="macro-review-checked">
              Macro inputs last checked {new Date(macroCheckedAt).toLocaleTimeString()}.
            </p>
          )}

          {macroAlerts.length ? (
            <div className="mt-4">
              <h3 className="text-sm font-semibold">Signals that changed</h3>
              <ul className="mt-2 grid gap-3">
                {macroAlerts.map((comparison) => (
                  <li key={comparison.stock.ticker} className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background))] p-3 sm:p-4" data-testid={`macro-review-${comparison.stock.ticker}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{comparison.stock.ticker}</span>
                          <span className="rounded-full border border-[hsl(var(--card-border))] px-2 py-0.5 text-[10px] font-medium text-[hsl(var(--muted-foreground))]">
                            {comparison.beforeSignal} → {comparison.afterSignal}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{comparison.macroDrivers.join('; ')}</p>
                      </div>
                      <button type="button" onClick={() => onOpen(comparison.stock.ticker)} className="rounded-md bg-[hsl(var(--primary))] px-3 py-1.5 text-xs font-semibold text-[hsl(var(--primary-foreground))]" data-testid={`review-macro-${comparison.stock.ticker}`}>Open full research</button>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-[hsl(var(--card-border))] pt-3 text-xs sm:grid-cols-4">
                      <div><dt className="text-[hsl(var(--muted-foreground))]">Saved value</dt><dd className="mt-0.5 font-data font-semibold tabular-nums">{money(comparison.beforeValue)}</dd></div>
                      <div><dt className="text-[hsl(var(--muted-foreground))]">Updated value</dt><dd className="mt-0.5 font-data font-semibold tabular-nums">{money(comparison.afterValue)}</dd></div>
                      <div><dt className="text-[hsl(var(--muted-foreground))]">Change</dt><dd className="mt-0.5 font-data font-semibold tabular-nums">{comparison.changePct == null ? '—' : percent(comparison.changePct)}</dd></div>
                      <div><dt className="text-[hsl(var(--muted-foreground))]">Next step</dt><dd className="mt-0.5">{comparison.afterSignal === 'Overvalued' ? 'Review the holding thesis' : 'Review updated valuation'}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-4 rounded-md bg-[hsl(var(--muted))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]" data-testid={macroUnavailableCount > 0 || companyUnavailableCount > 0 ? 'macro-review-unavailable' : undefined}>
              {macroUnavailableCount > 0 || companyUnavailableCount > 0
                ? `Current macro inputs or complete company data are missing; no conclusion is available for ${Math.max(macroUnavailableCount, companyUnavailableCount)} tracked stock${Math.max(macroUnavailableCount, companyUnavailableCount) === 1 ? '' : 's'}.`
                : !macroRefreshing && !macroError ? 'No value-only signal changes against the latest available company data.' : 'Review status will appear after the first check.'}
            </p>
          )}

          <div className="mt-5 border-t border-[hsl(var(--card-border))] pt-4">
            <h3 className="text-sm font-semibold">Per-stock comparison</h3>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Saved valuation versus the latest available company data and macro inputs.</p>
            <div className="mt-3 overflow-x-auto rounded-lg border border-[hsl(var(--card-border))]">
              <table className="w-full min-w-[760px] text-xs" data-testid="macro-revaluation-table">
                <thead className="bg-[hsl(var(--muted))] text-left text-[hsl(var(--muted-foreground))]"><tr><th className="px-3 py-2 font-medium">Ticker</th><th className="px-3 py-2 font-medium">Saved value</th><th className="px-3 py-2 font-medium">Updated value</th><th className="px-3 py-2 font-medium">Change</th><th className="px-3 py-2 font-medium">Value-only signal</th><th className="px-3 py-2 font-medium">What changed</th></tr></thead>
                <tbody>{macroComparisons.map((comparison) => (
                  <tr key={comparison.stock.ticker} className="border-t border-[hsl(var(--card-border))] align-top">
                    <td className="px-3 py-2 font-semibold">{comparison.stock.ticker}</td>
                    <td className="px-3 py-2 font-data tabular-nums">{money(comparison.beforeValue)}</td>
                    <td className="px-3 py-2 font-data tabular-nums">{money(comparison.afterValue)}</td>
                    <td className="px-3 py-2 font-data tabular-nums">{comparison.changePct == null ? '—' : percent(comparison.changePct)}</td>
                    <td className="px-3 py-2">{macroError || comparison.status === 'macro-missing' ? 'Macro inputs unavailable' : comparison.status === 'company-data-missing' ? `Review unavailable: ${comparison.companyIssues.join('; ')}` : comparison.status === 'ready' ? `${comparison.savedSignal ?? 'Baseline unavailable'} → ${comparison.afterSignal}` : comparison.status === 'inputs-missing' && comparison.stock.valuationSnapshot?.modelKind === 'special' ? 'Open full research to save specialist assumptions' : comparison.status === 'inputs-missing' ? 'Saved model inputs unavailable' : comparison.status === 'calculation-failed' ? 'Recalculation unavailable' : macroRefreshing ? 'Checking shared macro inputs' : 'Review not completed'}</td>
                    <td className="max-w-sm px-3 py-2 text-[hsl(var(--muted-foreground))]">{[...comparison.companyDrivers, ...(comparison.companyDataAsOf ? [`filings through ${comparison.companyDataAsOf}`] : []), ...comparison.macroDrivers, ...(comparison.status === 'ready' ? comparison.companyIssues : [])].join('; ') || (comparison.status === 'ready' ? 'No material input changes' : '—')}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          {missingMacroBaselines.length > 0 && (
            <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] p-3 text-xs">
              <p className="font-semibold">Some tracked stocks need a saved model snapshot before recalculation.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {missingMacroBaselines.map((stock) => <button key={stock.ticker} type="button" onClick={() => onOpen(stock.ticker)} className="rounded-md border border-[hsl(var(--card-border))] px-2.5 py-1.5 font-semibold hover:bg-[hsl(var(--muted))]" data-testid={`refresh-macro-baseline-${stock.ticker}`}>Open {stock.ticker} to save model</button>)}
              </div>
            </div>
          )}
        </section>
      )}
      {stocks.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="tracked-return-summary">
          <section className="rounded-lg border border-[hsl(var(--card-border))] bg-white/70 px-4 py-3">
            <div className="text-xs text-[hsl(var(--muted-foreground))]">Tracked stocks · average price return</div>
            <div className="mt-1 font-data text-2xl font-semibold tabular-nums" data-testid="tracked-average-return"
              style={{ color: summary.trackedPct == null ? undefined : summary.trackedPct >= 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>
              {summary.trackedPct == null ? (refreshing ? 'Loading…' : '—') : percent(summary.trackedPct)}
            </div>
            <div className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
              Equal-weighted · {summary.matchedCount} of {stocks.length} matched
            </div>
          </section>
          <section className="rounded-lg border border-[hsl(var(--card-border))] bg-white/70 px-4 py-3">
            <div className="text-xs text-[hsl(var(--muted-foreground))]">S&amp;P 500 proxy (SPY) · same dates</div>
            <div className="mt-1 font-data text-2xl font-semibold tabular-nums" data-testid="tracked-benchmark-return"
              style={{ color: summary.benchmarkPct == null ? undefined : summary.benchmarkPct >= 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>
              {summary.benchmarkPct == null ? (refreshing ? 'Loading…' : '—') : percent(summary.benchmarkPct)}
            </div>
            <div className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
              Equal-weighted over the matched stock holding periods
            </div>
          </section>
        </div>
      )}
      <TrackedPerformanceChart stocks={stocks} active={active} refreshKey={updatedAt} />
      {!stocks.length ? (
        <div className="mt-5 rounded-lg border border-dashed border-[hsl(var(--card-border))] px-5 py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
          Your list is empty. Add a stock from the Scanner results to start tracking its price performance.
        </div>
      ) : (
        <>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[720px] font-data text-xs tabular-nums" data-testid="tracked-stocks-table">
              <thead className="text-[hsl(var(--muted-foreground))]">
                <tr className="text-right">
                  <th className="py-2 text-left font-normal">Stock</th>
                  <th className="font-normal">Added</th>
                  <th className="font-normal">Entry price</th>
                  <th className="font-normal">Latest price</th>
                  <th className="font-normal">Stock since added</th>
                  <th className="font-normal">S&amp;P 500 since added</th>
                  <th className="font-normal">Price as of</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {returnRows.map(({ stock, latest, change, benchmarkChange }) => {
                  return (
                    <tr key={stock.ticker} className="border-t border-[hsl(var(--card-border))] text-right">
                      <td className="py-2 text-left"><span className="font-sans font-semibold">{stock.ticker}</span><span className="ml-2 font-sans text-[hsl(var(--muted-foreground))]">{stock.name}</span>{latest?.error && <div className="font-sans text-[10px] text-[hsl(var(--destructive))]">{latest.error}</div>}</td>
                      <td>{new Date(stock.addedAt).toLocaleDateString()}</td>
                      <td title="Original quote when this stock was added">{money(stock.entryPrice)}</td>
                      <td>{money(latest?.price)}</td>
                      <td title="Price return; entry basis adjusted for later stock splits, excludes dividends" className="font-semibold" style={{ color: change == null ? undefined : change >= 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{change == null ? '—' : percent(change)}</td>
                      <td className="font-semibold" style={{ color: benchmarkChange == null ? undefined : benchmarkChange >= 0 ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }}>{benchmarkChange == null ? '—' : percent(benchmarkChange)}</td>
                      <td>{latest?.asOf ? new Date(latest.asOf).toLocaleString() : '—'}</td>
                      <td className="pl-2"><button type="button" aria-label={`Remove ${stock.ticker}`} title="Remove from tracked stocks" onClick={() => onRemove(stock.ticker)} className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--destructive))]" data-testid={`remove-tracked-${stock.ticker}`}><X size={14} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">The list is saved in this browser. Per-stock and summary returns are price-only, with entry prices adjusted for later stock splits; they exclude dividends, taxes, and fees. The chart uses adjusted closes and includes reinvested dividends and splits. Both summaries are equal-weighted averages of matched stock/benchmark pairs, not dollar-weighted portfolio returns because position sizes are not tracked. Older entries use the nearest prior trading-day close for SPY.</p>
        </>
      )}
    </div>
  );
}
