// R17: the near-term forecast (years 1–3). An analyst's own forecast wins; otherwise analyst consensus revenue when a
// source is configured and at least two analysts cover the company; otherwise the model's history-based path.
// Consensus margins are shown but not used by default: consensus EBIT is often an adjusted (non-GAAP) figure that
// would not match the reported operating margins the rest of the model uses. They can be copied into your forecast.

import type { NearTerm } from '@/lib/valuation-engine';

export type EstimateYear = {
  fiscalYearEnd: string; revenueB: number | null; revenueLowB: number | null; revenueHighB: number | null;
  ebitB: number | null; ebitdaB: number | null; netIncomeB: number | null; eps: number | null;
  analystsRevenue: number | null; analystsEps: number | null;
};
export type EstimatesResult =
  | { available: true; source: string; retrievedAt: string; years: EstimateYear[]; fieldsSeen?: string[] }
  | { available: false; reason: string };

export type ConsensusRow = {
  fiscalYearEnd: string; revenueB: number; revenueLowB: number | null; revenueHighB: number | null;
  growthPct: number; ebitMarginPct: number | null; eps: number | null; analysts: number | null;
};
export type ConsensusPath = { usable: true; rows: ConsensusRow[]; source: string; retrievedAt: string } | { usable: false; reason: string; rows: ConsensusRow[] };

/** Fewest analysts behind each year's revenue estimate before it is used. A year with fewer, or with no count
 *  reported, ends the path (and if it is the first year, consensus is not used at all). */
export const MIN_ANALYSTS = 2;
const DAY = 86400000;
const gapDays = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;
const annualStep = (d: number) => d >= 300 && d <= 430;

/** Consensus revenue growth, anchored to the same current trailing revenue used by the DCF when available. Pure. */
export function consensusPath(
  est: EstimatesResult | null | undefined,
  revenueHistory: { fy: number; end: string; value: number }[] | null | undefined,
  currentRevenueB?: number | null,
): ConsensusPath {
  if (!est) return { usable: false, reason: 'No consensus loaded.', rows: [] };
  if (!est.available) return { usable: false, reason: est.reason, rows: [] };
  const last = revenueHistory?.at(-1);
  if (!last || !(last.value > 0)) return { usable: false, reason: 'No reported annual revenue to start the consensus path from.', rows: [] };
  const rows: ConsensusRow[] = [];
  let prevEnd = last.end;
  let prevRev = currentRevenueB != null && Number.isFinite(currentRevenueB) && currentRevenueB > 0
    ? currentRevenueB
    : last.value;
  for (const y of est.years) {
    if (rows.length === 3) break;
    if (!(y.revenueB != null && y.revenueB > 0) || gapDays(last.end, y.fiscalYearEnd) < 200) continue;
    if (!annualStep(gapDays(prevEnd, y.fiscalYearEnd))) break; // years must follow one another without a gap
    if (rows.length > 0 && !(y.analystsRevenue != null && y.analystsRevenue >= MIN_ANALYSTS)) break; // thin later years end the path
    rows.push({ fiscalYearEnd: y.fiscalYearEnd, revenueB: y.revenueB, revenueLowB: y.revenueLowB, revenueHighB: y.revenueHighB,
      growthPct: (y.revenueB / prevRev - 1) * 100,
      ebitMarginPct: y.ebitB != null ? (y.ebitB / y.revenueB) * 100 : null, eps: y.eps, analysts: y.analystsRevenue });
    prevEnd = y.fiscalYearEnd; prevRev = y.revenueB;
  }
  if (!rows.length) return { usable: false, reason: 'Consensus has no fiscal year directly after the latest annual report.', rows };
  if (rows[0].analysts == null) return { usable: false, reason: `The number of analysts behind next year's revenue is not reported; consensus needs at least ${MIN_ANALYSTS}.`, rows };
  if (rows[0].analysts < MIN_ANALYSTS) return { usable: false, reason: `Only ${rows[0].analysts} analyst covers next year's revenue; consensus needs at least ${MIN_ANALYSTS}.`, rows };
  if (rows.some((r) => r.growthPct > 200 || r.growthPct < -80)) return { usable: false, reason: 'Consensus implies revenue growth outside −80% to +200%; treated as a data error.', rows };
  return { usable: true, rows, source: est.source, retrievedAt: est.retrievedAt };
}

/** anchorEnd: the end of the latest annual report when the forecast was saved. Year 1 is the fiscal year after it, so
 *  once the company reports a newer year the forecast is out of date and is no longer used. */
export type ManualForecast = { growthPct: (number | null)[]; marginPct: (number | null)[]; note: string; savedAt: string; anchorEnd?: string };

/** Contiguous leading values (years 1..k) of a list, stopping at the first blank. Pure. */
const leading = (xs: (number | null)[]) => {
  const out: number[] = [];
  for (const x of xs.slice(0, 3)) { if (x == null || !Number.isFinite(x)) break; out.push(x); }
  return out;
};

/** The near-term path the model uses, and where it came from. Past-date valuations never get one, and a saved forecast
 *  is used only while the company's latest annual report is the one it was made after. Pure. */
export function nearTermFor(manual: ManualForecast | null, consensus: ConsensusPath, asOf: string | null, latestAnnualEnd: string | null = null): { nearTerm: NearTerm | null; label: string; detail: string; stale?: boolean } {
  if (asOf) return { nearTerm: null, label: 'History', detail: 'Past-date valuation: forecasts use filings available then, never later estimates.' };
  const stale = !!manual && !(manual.anchorEnd && latestAnnualEnd && manual.anchorEnd === latestAnnualEnd);
  const staleNote = stale && manual
    ? `Your saved forecast is out of date (made after the annual report ending ${manual.anchorEnd ?? 'unknown'}; the latest is ${latestAnnualEnd ?? 'unknown'}), so it is not used. `
    : '';
  const mg = manual && !stale ? leading(manual.growthPct) : [];
  if (manual && !stale && mg.length) {
    const mm = manual.marginPct.slice(0, mg.length).map((m) => (m == null || !Number.isFinite(m) ? null : m / 100));
    return { nearTerm: { growth: mg.map((g) => g / 100), margin: mm, source: 'manual' }, label: 'Your forecast', stale: false,
      detail: `Your forecast for years 1–${mg.length}${manual.note ? ` (${manual.note})` : ''}, saved ${manual.savedAt.slice(0, 10)}.` };
  }
  if (consensus.usable) {
    return { nearTerm: { growth: consensus.rows.map((r) => r.growthPct / 100), margin: consensus.rows.map(() => null), source: 'consensus' }, label: 'Consensus', stale,
      detail: `${staleNote}Analyst consensus revenue for ${consensus.rows.map((r) => r.fiscalYearEnd.slice(0, 4)).join(', ')}${consensus.rows[0].analysts != null ? ` (${consensus.rows[0].analysts} analysts for the first year)` : ''}; year-one growth is measured from current trailing revenue when available, and margins follow the model's own path.` };
  }
  return { nearTerm: null, label: 'History', stale, detail: `${staleNote}Growth from the company's own record. ${consensus.reason}` };
}

const KEY = 'evl-forecasts-v1';
export function loadForecast(symbol: string | null): ManualForecast | null {
  if (!symbol) return null;
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, ManualForecast>;
    const f = all[symbol.toUpperCase()];
    return f && Array.isArray(f.growthPct) && Array.isArray(f.marginPct) ? f : null;
  } catch { return null; }
}
export function saveForecast(symbol: string, f: ManualForecast | null) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, ManualForecast>;
    if (f) all[symbol.toUpperCase()] = f; else delete all[symbol.toUpperCase()];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage blocked: the forecast applies only while the page is open */ }
}
