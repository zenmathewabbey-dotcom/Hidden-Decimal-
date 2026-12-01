// Backtest export: every saved backtest row in one JSON file, so a run can be reviewed outside the browser
// (scripts/diagnose-backtest.mjs reads it). Pure apart from the download helper.

import type { BacktestRow } from '@/components/backtest-panel';

/** Model version in force; see PREREGISTRATION.md (notes of 16 Oct 2026). */
export const MODEL_RULE_VERSION = 'v5.23 (25 Oct 2026)';
/** Start dates on or after this are the hold-out test: never used to change the model. */
export const HOLDOUT_FROM = '2020-10-11';
/** Development start dates for test-and-fix rounds: one a year, 2015 to 2019, all before the hold-out. */
export const DEVELOPMENT_DATES = { first: '2015-10-15', count: 5 } as const;

export type BacktestExport = {
  format: 'evl-backtest-export';
  formatVersion: 1;
  exportedAt: string;
  modelRule: string;
  holdoutFrom: string;
  counts: { rows: number; development: number; holdout: number; tickers: number; dates: number };
  rows: BacktestRow[];
};

export function buildExport(rows: BacktestRow[], exportedAt: string = new Date().toISOString()): BacktestExport {
  const holdout = rows.filter((r) => r.asOf >= HOLDOUT_FROM).length;
  return {
    format: 'evl-backtest-export',
    formatVersion: 1,
    exportedAt,
    modelRule: MODEL_RULE_VERSION,
    holdoutFrom: HOLDOUT_FROM,
    counts: {
      rows: rows.length,
      development: rows.length - holdout,
      holdout,
      tickers: new Set(rows.map((r) => r.symbol)).size,
      dates: new Set(rows.map((r) => r.asOf)).size,
    },
    rows,
  };
}

export const exportFileName = (exportedAt: string) => `evl-backtest-${exportedAt.slice(0, 10)}.json`;

/** Saves the export as a file in the browser. */
export function downloadExport(rows: BacktestRow[]) {
  const data = buildExport(rows);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(data.exportedAt);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
