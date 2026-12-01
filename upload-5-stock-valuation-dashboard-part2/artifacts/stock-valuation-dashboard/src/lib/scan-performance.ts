import { bucketFor, type BacktestRow } from '@/components/backtest-panel';

export type ScanCohort = 'Buy' | 'No call';
export type CohortPerformance = {
  groupSize: number;
  n: number;
  incomplete: number;
  avgTotalReturnPct: number | null;
  avgBenchmarkReturnPct: number | null;
  avgExcessPct: number | null;
  beatCount: number;
  beatRatePct: number | null;
  beatRateCi95Pct: [number, number] | null;
};

/** Wilson score interval for the observed cross-sectional share of stocks beating the benchmark. */
export function wilsonInterval(successes: number, trials: number, z = 1.959963984540054): [number, number] | null {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) || trials <= 0 || successes < 0 || successes > trials) return null;
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const half = z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials) / denominator;
  return [Math.max(0, center - half) * 100, Math.min(1, center + half) * 100];
}

/** Descriptive equal-weight scan results. Incomplete horizons are excluded, never treated as zero returns. */
export function scanCohortPerformance(rows: BacktestRow[], horizon: number, cohort: ScanCohort): CohortPerformance {
  const group = rows.filter((row) => bucketFor(row, 'v2') === cohort);
  const outcomes = group.map((row) => row.outcomes?.[String(horizon)] ?? (horizon === 3 ? row.outcome : null));
  const complete = outcomes.filter((outcome) =>
    outcome != null
    && outcome.complete !== false
    && Number.isFinite(outcome.returnPct)
    && Number.isFinite(outcome.benchmarkReturnPct));
  const stockReturns = complete.map((outcome) => outcome!.returnPct);
  const benchmarkReturns = complete.map((outcome) => outcome!.benchmarkReturnPct);
  const excessReturns = complete.map((outcome) => outcome!.returnPct - outcome!.benchmarkReturnPct);
  const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const beatCount = excessReturns.filter((value) => value > 0).length;
  return {
    groupSize: group.length,
    n: complete.length,
    incomplete: group.length - complete.length,
    avgTotalReturnPct: mean(stockReturns),
    avgBenchmarkReturnPct: mean(benchmarkReturns),
    avgExcessPct: mean(excessReturns),
    beatCount,
    beatRatePct: complete.length ? beatCount / complete.length * 100 : null,
    beatRateCi95Pct: wilsonInterval(beatCount, complete.length),
  };
}
