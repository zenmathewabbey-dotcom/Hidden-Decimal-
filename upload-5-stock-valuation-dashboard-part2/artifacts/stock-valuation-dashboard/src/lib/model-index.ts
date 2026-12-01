import type { BacktestRow } from '@/components/backtest-panel';

export type IndexPortfolio = {
  totalReturnPct: number;
  benchmarkReturnPct: number;
  excessPct: number;
  holdings: number;
};

export type ModelIndexCohort = {
  signalDate: string;
  signals: number;
  unresolved: number;
  equalWeight: IndexPortfolio | null;
  confidenceTilted: IndexPortfolio | null;
};

export const CONFIDENCE_MULTIPLIER: Record<string, number> = {
  High: 1.25,
  Medium: 1,
  'Medium-low': 0.75,
  Low: 0.5,
};

function portfolio(rows: BacktestRow[], horizonYears: number, confidenceTilt: boolean): IndexPortfolio | null {
  if (!rows.length) return null;
  const returns = rows.map((row) => {
    const outcome = row.outcomes?.[String(horizonYears)];
    if (!outcome || outcome.complete === false || !Number.isFinite(outcome.returnPct) || !Number.isFinite(outcome.benchmarkReturnPct)) return null;
    return {
      stock: outcome.returnPct,
      benchmark: outcome.benchmarkReturnPct,
      weight: confidenceTilt ? CONFIDENCE_MULTIPLIER[row.confidence ?? ''] ?? 1 : 1,
    };
  });
  if (returns.some((value) => value == null)) return null;
  const scored = returns as { stock: number; benchmark: number; weight: number }[];
  const weightTotal = scored.reduce((sum, value) => sum + value.weight, 0);
  const totalReturnPct = scored.reduce((sum, value) => sum + (value.weight / weightTotal) * value.stock, 0);
  const benchmarkReturnPct = scored.reduce((sum, value) => sum + (value.weight / weightTotal) * value.benchmark, 0);
  return { totalReturnPct, benchmarkReturnPct, excessPct: totalReturnPct - benchmarkReturnPct, holdings: rows.length };
}

/**
 * Builds one 3-year Buy basket per signal date. A date is only scored when every eligible Buy has a complete
 * point-in-time outcome; missing or delisted outcomes are surfaced as unresolved, never silently dropped.
 */
export function buildModelIndex(rows: BacktestRow[], horizonYears = 3): ModelIndexCohort[] {
  const byDate = new Map<string, BacktestRow[]>();
  for (const row of rows) {
    if (row.call2 !== 'Buy' || row.eligibleBuy !== true) continue;
    const cohort = byDate.get(row.asOf) ?? [];
    cohort.push(row);
    byDate.set(row.asOf, cohort);
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([signalDate, signals]) => {
    const unresolved = signals.filter((row) => {
      const outcome = row.outcomes?.[String(horizonYears)];
      return !outcome || outcome.complete === false || !Number.isFinite(outcome.returnPct) || !Number.isFinite(outcome.benchmarkReturnPct);
    }).length;
    const scorable = unresolved === 0;
    return {
      signalDate, signals: signals.length, unresolved,
      equalWeight: scorable ? portfolio(signals, horizonYears, false) : null,
      confidenceTilted: scorable ? portfolio(signals, horizonYears, true) : null,
    };
  });
}

export function summarizeModelIndex(cohorts: ModelIndexCohort[]) {
  const scored = cohorts.filter((cohort) => cohort.equalWeight && cohort.confidenceTilted);
  const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  return {
    cohorts: cohorts.length,
    scoredCohorts: scored.length,
    signals: cohorts.reduce((sum, cohort) => sum + cohort.signals, 0),
    unresolved: cohorts.reduce((sum, cohort) => sum + cohort.unresolved, 0),
    equalWeight: {
      totalReturnPct: mean(scored.map((cohort) => cohort.equalWeight!.totalReturnPct)),
      benchmarkReturnPct: mean(scored.map((cohort) => cohort.equalWeight!.benchmarkReturnPct)),
      excessPct: mean(scored.map((cohort) => cohort.equalWeight!.excessPct)),
    },
    confidenceTilted: {
      totalReturnPct: mean(scored.map((cohort) => cohort.confidenceTilted!.totalReturnPct)),
      benchmarkReturnPct: mean(scored.map((cohort) => cohort.confidenceTilted!.benchmarkReturnPct)),
      excessPct: mean(scored.map((cohort) => cohort.confidenceTilted!.excessPct)),
    },
  };
}
