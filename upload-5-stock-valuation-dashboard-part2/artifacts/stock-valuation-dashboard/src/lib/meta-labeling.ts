import type { MetaLabelEntry } from '@workspace/api-client-react';

export const META_LABELING_MIN_TRAIN = 40;
export const META_LABELING_MIN_HOLDOUT = 20;

type LabeledRow = { row: MetaLabelEntry; x: number[]; y: 0 | 1 };
export type MetaLabelResult =
  | { status: 'insufficient'; buyCalls: number; resolved: number; missingFeatures: number; manual: number; pending: number; unresolved: number; reason: string }
  | {
      status: 'evaluated'; buyCalls: number; resolved: number; missingFeatures: number; manual: number; pending: number; unresolved: number;
      modelVersion: string; holdoutStart: string; trainN: number; holdoutN: number; holdoutCohorts: number;
      baselineMeanExcess: number; selectedMeanExcess: number; lift: number; baselineWinRate: number;
      selectedWinRate: number; selectedN: number; coveragePct: number;
    };

function features(row: MetaLabelEntry): number[] | null {
  if (row.price == null || row.price <= 0 || row.value == null || row.expectedReturnPct == null) return null;
  const confidence: Record<string, number> = { Low: 0, 'Medium-low': 1, Medium: 2, High: 3 };
  const grade: Record<string, number> = { D: 0, C: 1, B: 2, A: 3 };
  const c = row.confidence == null ? undefined : confidence[row.confidence];
  const g = row.dataGrade == null ? undefined : grade[row.dataGrade];
  if (c == null || g == null) return null;
  return [
    Math.max(-100, Math.min(500, (row.value / row.price - 1) * 100)),
    Math.max(-100, Math.min(500, row.expectedReturnPct)),
    c,
    g,
  ];
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function fitLogistic(rows: LabeledRow[]) {
  const width = rows[0].x.length;
  const centers = Array.from({ length: width }, (_, j) => mean(rows.map((row) => row.x[j])));
  const scales = centers.map((center, j) => {
    const variance = mean(rows.map((row) => (row.x[j] - center) ** 2));
    return variance > 1e-12 ? Math.sqrt(variance) : 1;
  });
  const vector = (x: number[]) => [1, ...x.map((value, j) => (value - centers[j]) / scales[j])];
  const beta = Array(width + 1).fill(0) as number[];
  const rate = 0.04, penalty = 0.2;
  for (let step = 0; step < 800; step += 1) {
    const gradient = Array(width + 1).fill(0) as number[];
    for (const row of rows) {
      const v = vector(row.x), error = sigmoid(beta.reduce((sum, weight, i) => sum + weight * v[i], 0)) - row.y;
      for (let j = 0; j < beta.length; j += 1) gradient[j] += error * v[j] / rows.length;
    }
    for (let j = 0; j < beta.length; j += 1) {
      beta[j] -= rate * (gradient[j] + (j === 0 ? 0 : penalty * beta[j]));
    }
  }
  return (x: number[]) => sigmoid(beta.reduce((sum, weight, i) => sum + weight * vector(x)[i], 0));
}

/** One fixed chronological holdout; training labels must finish before validation begins. No tuning on holdout. */
export function evaluateMetaLabeler(entries: MetaLabelEntry[], modelVersion: string): MetaLabelResult {
  const buys = entries.filter((row) => row.band === 'large' && row.callLabel === 'Buy' && row.modelVersion === modelVersion);
  const resolvedRows = buys.filter((row) => (row.outcomeStatus === 'scored' || row.outcomeStatus === 'manual')
    && row.outcomeExcessPct != null && row.outcomeExitDate != null);
  const pending = buys.filter((row) => row.outcomeStatus === 'pending').length;
  const unresolved = buys.filter((row) => row.outcomeStatus === 'unresolved').length;
  const manual = resolvedRows.filter((row) => row.outcomeStatus === 'manual').length;
  const prepared = resolvedRows.flatMap((row) => {
    const x = features(row);
    return x ? [{ row, x, y: row.outcomeExcessPct! > 0 ? 1 as const : 0 as const }] : [];
  });
  const missingFeatures = resolvedRows.length - prepared.length;
  const dates = [...new Set(prepared.map(({ row }) => row.cohort))].sort();
  const insufficient = (reason: string): MetaLabelResult => ({
    status: 'insufficient', buyCalls: buys.length, resolved: resolvedRows.length, missingFeatures, manual, pending, unresolved, reason,
  });
  if (dates.length < 4) return insufficient('Need at least four matured monthly cohorts for an out-of-time test.');
  const holdoutStart = dates[Math.floor(dates.length * 0.75)];
  const holdoutDate = `${holdoutStart}-01`;
  const train = prepared.filter(({ row }) => row.cohort < holdoutStart && row.outcomeExitDate! < holdoutDate);
  const holdout = prepared.filter(({ row }) => row.cohort >= holdoutStart);
  const trainWins = train.filter((row) => row.y === 1).length;
  const testWins = holdout.filter((row) => row.y === 1).length;
  const holdoutCohorts = new Set(holdout.map(({ row }) => row.cohort)).size;
  if (train.length < META_LABELING_MIN_TRAIN || holdout.length < META_LABELING_MIN_HOLDOUT
    || trainWins < 10 || train.length - trainWins < 10 || holdoutWinsTooSmall(testWins, holdout.length) || holdoutCohorts < 2) {
    return insufficient(`Purged split has ${train.length} training and ${holdout.length} holdout Buy outcomes across ${holdoutCohorts} holdout months. It needs ${META_LABELING_MIN_TRAIN} training, ${META_LABELING_MIN_HOLDOUT} holdout, both outcomes represented, and at least 2 holdout months.`);
  }
  const score = fitLogistic(train);
  const ranked = holdout.map((row) => ({ row, score: score(row.x) })).sort((a, b) => b.score - a.score);
  const selected = ranked.slice(0, Math.ceil(ranked.length / 2)).map(({ row }) => row);
  const baselineMeanExcess = mean(holdout.map(({ row }) => row.outcomeExcessPct!));
  const selectedMeanExcess = mean(selected.map(({ row }) => row.outcomeExcessPct!));
  const baselineWinRate = testWins / holdout.length;
  const selectedWinRate = selected.filter(({ y }) => y === 1).length / selected.length;
  return {
    status: 'evaluated', buyCalls: buys.length, resolved: resolvedRows.length, missingFeatures, manual, pending, unresolved, modelVersion, holdoutStart,
    trainN: train.length, holdoutN: holdout.length, holdoutCohorts, baselineMeanExcess, selectedMeanExcess,
    lift: selectedMeanExcess - baselineMeanExcess, baselineWinRate, selectedWinRate, selectedN: selected.length,
    coveragePct: selected.length / holdout.length * 100,
  };
}

function holdoutWinsTooSmall(wins: number, total: number) {
  return wins < 5 || total - wins < 5;
}
