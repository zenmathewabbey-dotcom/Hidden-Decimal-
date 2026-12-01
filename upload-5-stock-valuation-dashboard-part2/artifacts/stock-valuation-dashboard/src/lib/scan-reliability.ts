import type { ScanBand, ScanRow } from '@/components/scanner-panel';

const KEY = 'hidden-decimal-scan-attempts-v1';
export type ScanAttemptStatus = 'running' | 'completed' | 'interrupted' | 'failed';
export type ScanAttempt = {
  id: string;
  ownerTabId?: string;
  band: ScanBand;
  status: ScanAttemptStatus;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  universeCount: number | null;
  rowsProcessed: number;
  retryAttempts: number;
  providerFailures: number;
  valuationNoCalls: number;
  note: string | null;
};
const getTabId = () => {
  try {
    const key = 'hidden-decimal-scan-tab-v1';
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
    return id;
  } catch { return 'session-storage-unavailable'; }
};

const read = (): ScanAttempt[] => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((row): row is ScanAttempt =>
      !!row && typeof row.id === 'string' && typeof row.band === 'string' && typeof row.status === 'string'
      && typeof row.startedAt === 'string') : [];
  } catch { return []; }
};
const write = (rows: ScanAttempt[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows.slice(-2000)));
    window.dispatchEvent(new Event('hidden-decimal-scan-attempts-changed'));
  } catch { /* telemetry must not interrupt valuation scans */ }
};

export function beginScanAttempt(band: ScanBand): string {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  write([...read(), {
    id, ownerTabId: getTabId(), band, status: 'running', startedAt: now, updatedAt: now, finishedAt: null,
    universeCount: null, rowsProcessed: 0, retryAttempts: 0, providerFailures: 0,
    valuationNoCalls: 0, note: null,
  }]);
  return id;
}

export function updateScanAttempt(id: string, patch: Partial<Omit<ScanAttempt, 'id' | 'startedAt'>>) {
  const rows = read();
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return;
  rows[index] = { ...rows[index], ...patch, updatedAt: new Date().toISOString() };
  write(rows);
}

export function recordScanProgress(input: {
  id: string;
  band: ScanBand;
  running: boolean;
  finishedAt: string | null;
  note: string | null;
  universeCount: number | null;
  rowsProcessed: number;
  retryAttempts: number;
  baseRetryAttempts?: number;
  baseNoCalls?: number;
  rows: ScanRow[];
}) {
  const current = read().find((row) => row.id === input.id);
  if (!current) return;
  const status: ScanAttemptStatus = input.finishedAt ? 'completed' : input.running ? 'running' : 'interrupted';
  updateScanAttempt(input.id, {
    band: input.band,
    status,
    finishedAt: input.finishedAt ?? (status === 'running' ? null : new Date().toISOString()),
    universeCount: input.universeCount,
    rowsProcessed: input.rowsProcessed,
    retryAttempts: input.retryAttempts + Math.max(0, input.rows.reduce((sum, row) => sum + (row.retryAttempts ?? 0), 0) - (input.baseRetryAttempts ?? 0)),
    providerFailures: input.rows.filter((row) => !!row.error).length,
    valuationNoCalls: Math.max(0, input.rows.filter((row) => !row.error && (row.overallCall ?? row.call) === 'No call').length - (input.baseNoCalls ?? 0)),
    note: input.note,
  });
}

export function failScanAttempt(id: string, note: string) {
  updateScanAttempt(id, { status: 'failed', finishedAt: new Date().toISOString(), note });
}

export function recoverInterruptedScanAttempts() {
  const rows = read();
  let changed = false;
  const now = new Date().toISOString();
  const currentTabId = getTabId();
  const recovered = rows.map((row) => {
    const stale = Date.now() - Date.parse(row.updatedAt) > 15 * 60 * 1000;
    if (row.status !== 'running' || (row.ownerTabId !== currentTabId && !stale)) return row;
    changed = true;
    return { ...row, status: 'interrupted' as const, finishedAt: now, updatedAt: now, note: 'App closed or reloaded before the scan finished.' };
  });
  if (changed) write(recovered);
  return recovered;
}

export function loadScanAttempts() {
  return read();
}

export function summarizeScanAttempts(attempts = read(), now = Date.now()) {
  const cutoff = now - 90 * 24 * 60 * 60 * 1000;
  const recent = attempts.filter((row) => Date.parse(row.startedAt) >= cutoff);
  const terminal = recent.filter((row) => row.status !== 'running');
  const completed = recent.filter((row) => row.status === 'completed').length;
  const processed = recent.reduce((sum, row) => sum + row.rowsProcessed, 0);
  const failures = recent.reduce((sum, row) => sum + row.providerFailures, 0);
  return {
    runs90d: recent.length,
    completed90d: completed,
    interrupted90d: recent.filter((row) => row.status === 'interrupted').length,
    failed90d: recent.filter((row) => row.status === 'failed').length,
    running90d: recent.filter((row) => row.status === 'running').length,
    completionRate90d: terminal.length ? completed / terminal.length : null,
    processedRows90d: processed,
    providerFailures90d: failures,
    providerFailureRate90d: processed ? failures / processed : null,
    retries90d: recent.reduce((sum, row) => sum + row.retryAttempts, 0),
    noCalls90d: recent.reduce((sum, row) => sum + row.valuationNoCalls, 0),
    latestAt: recent.reduce<string | null>((latest, row) => !latest || row.startedAt > latest ? row.startedAt : latest, null),
    attempts,
  };
}
