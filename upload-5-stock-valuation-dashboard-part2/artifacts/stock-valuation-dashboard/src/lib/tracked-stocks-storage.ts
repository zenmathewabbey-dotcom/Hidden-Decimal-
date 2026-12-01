import type { DcfBaseInputs, DcfForm, DcfOverrides } from '@/lib/valuation-engine';
import type { SpecialForm, SpecialKind } from '@/lib/special-models';

export type TrackedDcfInputs = { base: DcfBaseInputs; form: DcfForm; overrides: DcfOverrides };

export type TrackedStock = {
  ticker: string;
  name: string;
  addedAt: string;
  entryPrice: number;
  benchmarkEntryPrice?: number | null;
  valuationSnapshot?: {
    capturedAt: string;
    valuePerShare: number | null;
    call: string | null;
    riskFreePct: number | null;
    riskFreeAsOf: string | null;
    erpPct: number | null;
    erpAsOf: string | null;
    costEquityPct: number | null;
    beta?: number | null;
    valueSignal?: string | null;
    overallCall?: string | null;
    modelKind?: 'operating-dcf' | 'special' | 'legacy';
    dcfInputs?: TrackedDcfInputs | null;
    specialInputs?: {
      kind: SpecialKind;
      form: SpecialForm;
      base: { price: number; sharesB: number; cashB: number; debtB: number };
    } | null;
  };
};

export const TRACKED_STOCKS_KEY = 'evl-tracked-stocks-v1';
export const TRACKED_STOCKS_BACKUP_KEY = 'evl-tracked-stocks-backup-v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function parseTrackedStocks(raw: string | null): TrackedStock[] | null {
  if (raw == null) return null;
  try {
    const saved = JSON.parse(raw) as unknown;
    if (!Array.isArray(saved)) return null;
    const valid = saved.every((stock) => stock
      && typeof stock.ticker === 'string'
      && typeof stock.name === 'string'
      && Number.isFinite(stock.entryPrice)
      && stock.entryPrice > 0
      && typeof stock.addedAt === 'string'
      && (stock.benchmarkEntryPrice == null || (Number.isFinite(stock.benchmarkEntryPrice) && stock.benchmarkEntryPrice > 0))
      && (stock.valuationSnapshot == null || (
        typeof stock.valuationSnapshot.capturedAt === 'string'
        && (stock.valuationSnapshot.valuePerShare == null || Number.isFinite(stock.valuationSnapshot.valuePerShare))
        && (stock.valuationSnapshot.riskFreePct == null || Number.isFinite(stock.valuationSnapshot.riskFreePct))
        && (stock.valuationSnapshot.erpPct == null || Number.isFinite(stock.valuationSnapshot.erpPct))
        && (stock.valuationSnapshot.costEquityPct == null || Number.isFinite(stock.valuationSnapshot.costEquityPct))
        && (stock.valuationSnapshot.specialInputs == null || (
          ['equity', 'reit', 'pipeline', 'resource'].includes(stock.valuationSnapshot.specialInputs.kind)
          && typeof stock.valuationSnapshot.specialInputs.form?.[stock.valuationSnapshot.specialInputs.kind] === 'object'
          && ['price', 'sharesB', 'cashB', 'debtB'].every((key) => Number.isFinite(stock.valuationSnapshot!.specialInputs!.base[key as 'price' | 'sharesB' | 'cashB' | 'debtB']))
        ))
      )));
    return valid ? saved as TrackedStock[] : null;
  } catch {
    return null;
  }
}

export function loadTrackedStocks(storage: StorageLike = localStorage): TrackedStock[] {
  try {
    return parseTrackedStocks(storage.getItem(TRACKED_STOCKS_KEY))
      ?? parseTrackedStocks(storage.getItem(TRACKED_STOCKS_BACKUP_KEY))
      ?? [];
  } catch {
    return [];
  }
}

export function saveTrackedStocks(stocks: TrackedStock[], storage: StorageLike = localStorage): void {
  try {
    const existing = storage.getItem(TRACKED_STOCKS_KEY);
    // Don't replace an unparseable saved list with an empty state; leave it intact for recovery.
    if (!stocks.length && existing != null && parseTrackedStocks(existing) == null) return;
    const serialized = JSON.stringify(stocks);
    const existingStocks = parseTrackedStocks(existing);
    if (existingStocks) {
      try { storage.setItem(TRACKED_STOCKS_BACKUP_KEY, JSON.stringify(existingStocks)); } catch { /* Primary storage remains the source of truth. */ }
    } else {
      try { storage.setItem(TRACKED_STOCKS_BACKUP_KEY, serialized); } catch { /* Try to save the primary copy anyway. */ }
    }
    storage.setItem(TRACKED_STOCKS_KEY, serialized);
    try { storage.setItem(TRACKED_STOCKS_BACKUP_KEY, serialized); } catch { /* The updated primary copy is still saved. */ }
  } catch {
    // Keep in-memory tracking usable if browser storage is unavailable.
  }
}
