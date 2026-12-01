export type MatchedReturns = {
  trackedPct: number | null;
  benchmarkPct: number | null;
  matchedCount: number;
};

/**
 * Compare the tracked list and its S&P proxy over the same stock/date windows.
 * With no share counts or position sizes, the only honest aggregate is an
 * equal-weighted average, not a dollar-weighted portfolio return.
 */
export function matchedAverageReturns(
  observations: { trackedPct: number | null; benchmarkPct: number | null }[],
): MatchedReturns {
  const matched = observations.filter((row) =>
    row.trackedPct != null
    && Number.isFinite(row.trackedPct)
    && row.benchmarkPct != null
    && Number.isFinite(row.benchmarkPct));
  if (!matched.length) return { trackedPct: null, benchmarkPct: null, matchedCount: 0 };
  return {
    trackedPct: matched.reduce((sum, row) => sum + row.trackedPct!, 0) / matched.length,
    benchmarkPct: matched.reduce((sum, row) => sum + row.benchmarkPct!, 0) / matched.length,
    matchedCount: matched.length,
  };
}
