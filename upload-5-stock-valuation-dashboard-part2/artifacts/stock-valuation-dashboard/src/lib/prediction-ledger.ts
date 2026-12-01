import type { PredictionSnapshot } from '@/components/backtest-panel';

const KEY = 'evl-backtest-prediction-snapshots-v1';

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const nullableString = (value: unknown) => value === null || typeof value === 'string';
const nullableNumber = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

function isPredictionSnapshot(value: unknown): value is PredictionSnapshot {
  if (!record(value) || !record(value.financialInputs) || !Array.isArray(value.sources)) return false;
  const requiredStrings = ['id', 'modelVersion', 'recordedAt', 'signalDate', 'informationCutoffExclusive', 'valuationCall', 'qualityAdjustedCall'];
  if (!requiredStrings.every((key) => typeof value[key] === 'string' && value[key].length > 0)) return false;
  if (!nullableString(value.signalPriceDate) || !nullableString(value.entryDate) || !nullableString(value.dataRetrievedAt)) return false;
  if (!nullableNumber(value.signalPrice) || !nullableNumber(value.entryPrice) || !nullableNumber(value.valuePerShare)) return false;
  const inputs = value.financialInputs;
  if (!['revenueB', 'sharesB', 'cashB', 'debtB'].every((key) => nullableNumber(inputs[key]))) return false;
  return value.sources.every((source) => record(source)
    && typeof source.field === 'string'
    && typeof source.periodEnd === 'string'
    && typeof source.filed === 'string'
    && typeof source.form === 'string'
    && (source.provider === undefined || typeof source.provider === 'string'));
}

export function parsePredictionSnapshotExport(text: string): { snapshots: PredictionSnapshot[]; error: string | null } {
  if (text.length > 10_000_000) return { snapshots: [], error: 'The snapshot file is larger than the 10 MB import limit.' };
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { snapshots: [], error: 'The selected file is not valid JSON.' }; }
  if (!record(value) || value.format !== 'hidden-decimal-prediction-ledger' || value.version !== 1 || !Array.isArray(value.snapshots)) {
    return { snapshots: [], error: 'This is not a supported Hidden Decimal snapshot export.' };
  }
  if (value.snapshots.length > 10_000) return { snapshots: [], error: 'The snapshot file contains more than 10,000 records.' };
  if (!value.snapshots.every(isPredictionSnapshot)) return { snapshots: [], error: 'At least one snapshot is incomplete or has invalid fields. Nothing was imported.' };
  return { snapshots: value.snapshots, error: null };
}

export function mergePredictionSnapshots(existing: PredictionSnapshot[], incoming: PredictionSnapshot[]) {
  const known = new Set(existing.map((snapshot) => snapshot.id));
  const added = incoming.filter((snapshot) => !known.has(snapshot.id));
  return { snapshots: [...existing, ...added], imported: added.length, skipped: incoming.length - added.length };
}

export function loadPredictionSnapshots(): PredictionSnapshot[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value as PredictionSnapshot[] : [];
  } catch {
    return [];
  }
}

/** Imports validated records without replacing existing IDs. The export format is portable across browsers. */
export function importPredictionSnapshots(text: string): { imported: number; skipped: number; error: string | null } {
  const parsed = parsePredictionSnapshotExport(text);
  if (parsed.error) return { imported: 0, skipped: 0, error: parsed.error };
  try {
    const merged = mergePredictionSnapshots(loadPredictionSnapshots(), parsed.snapshots);
    localStorage.setItem(KEY, JSON.stringify(merged.snapshots));
    return { imported: merged.imported, skipped: merged.skipped, error: null };
  } catch {
    return { imported: 0, skipped: 0, error: 'The browser could not save these snapshots. Existing records were left unchanged.' };
  }
}

/** Append only: an existing prediction is never replaced by a rerun. */
export function savePredictionSnapshot(snapshot: PredictionSnapshot): boolean {
  try {
    const existing = loadPredictionSnapshots();
    if (existing.some((item) => item.id === snapshot.id)) return true;
    localStorage.setItem(KEY, JSON.stringify([...existing, snapshot]));
    return true;
  } catch {
    return false;
  }
}

export function downloadPredictionSnapshots(): void {
  const snapshots = loadPredictionSnapshots();
  const blob = new Blob([JSON.stringify({ format: 'hidden-decimal-prediction-ledger', version: 1, snapshots }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `hidden-decimal-predictions-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
