export type ResearchSnapshot = {
  id: string;
  symbol: string;
  savedAt: string;
  reportedPeriodEnd: string | null;
  price: number | null;
  revenueB: number | null;
  reportedMarginPct: number | null;
  forecastGrowthPct: number | null;
  forecastMarginPct: number | null;
  modelValue: number | null;
};

const KEY = 'hidden-decimal-research-snapshots-v1';
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function loadResearchSnapshots(): ResearchSnapshot[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is ResearchSnapshot => !!x && typeof x === 'object'
      && typeof x.id === 'string' && typeof x.symbol === 'string' && typeof x.savedAt === 'string'
      && (x.reportedPeriodEnd === null || typeof x.reportedPeriodEnd === 'string')
      && ['price', 'revenueB', 'reportedMarginPct', 'forecastGrowthPct', 'forecastMarginPct', 'modelValue']
        .every((key) => x[key] === null || finite(x[key])));
  } catch { return []; }
}

export function appendResearchSnapshot(history: ResearchSnapshot[], snapshot: ResearchSnapshot) {
  if (history.some((x) => x.id === snapshot.id)) return history;
  return [...history, snapshot].slice(-2000);
}

export function latestSnapshotPair(history: ResearchSnapshot[], symbol: string) {
  const matching = history.filter((x) => x.symbol === symbol.toUpperCase()).sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  return { previous: matching.at(-2) ?? null, current: matching.at(-1) ?? null };
}

export function snapshotDelta(current: number | null, previous: number | null) {
  return current != null && previous != null ? current - previous : null;
}

export function persistResearchSnapshots(history: ResearchSnapshot[]) {
  try { localStorage.setItem(KEY, JSON.stringify(history)); return true; }
  catch { return false; }
}
