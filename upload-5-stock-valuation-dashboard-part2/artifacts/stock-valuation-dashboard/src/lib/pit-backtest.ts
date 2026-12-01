// R21: point-in-time backtest universe (SEC data only). The server lists the companies in the band as of each start
// date, including those no longer listed; those still listed are valued, those gone are counted and classified from
// their filings. This module turns that into backtest jobs and a survivorship report: how many companies the free
// price data cannot see, why they left, and how much the bankruptcies among them could change the Buys' result at
// worst.

import { bucketFor, yearlyExcess, type BacktestJob, type BacktestRow } from '@/components/backtest-panel';

export type Departure = { kind: 'acquired' | 'bankruptcy' | 'other'; date: string | null; evidence: string };
export type PitMember = {
  cik: string; name: string; floatB: number; floatEnd: string; ticker: string | null; exchange: string | null; status: 'listed' | 'gone';
  /** Gone: why, from its filings after the date. */
  departure?: Departure;
  /** Listed: a bankruptcy filing after the date (within 5 years). */
  bankruptcy?: Departure;
  indexUnavailable?: boolean;
};
export type PitUniverse = { date: string; band: string; label: string; count: number; sampleSize: number; stoppedBefore?: { cik: string; name: string; reason?: string }[]; members: PitMember[]; method: string };
export type PitReport = { band: string; perDate: number; universes: PitUniverse[]; fullUniverse?: boolean };

/** Plain-language names for why a company is no longer listed. */
export const DEPARTURE_LABEL: Record<Departure['kind'], string> = { acquired: 'acquired or merged', bankruptcy: 'bankruptcy', other: 'other' };

const key = (symbol: string, date: string) => `${symbol}@${date}`;

/** One valuation per listed company in each date's sample. Pure. */
export function jobsFromPit(report: PitReport): BacktestJob[] {
  return report.universes.flatMap((u) => u.members.filter((m) => m.status === 'listed' && m.ticker).map((m) => ({ symbol: m.ticker!, date: u.date })));
}

/** Whether a set of backtest rows is exactly the run this report produced (every row one of its jobs). Pure. */
export function rowsMatchReport(report: PitReport | null | undefined, rows: Pick<BacktestRow, 'symbol' | 'asOf'>[]): report is PitReport {
  if (!report || !rows.length) return false;
  const jobs = new Set(jobsFromPit(report).map((j) => key(j.symbol, j.date)));
  return rows.every((r) => jobs.has(key(r.symbol, r.asOf)));
}

const addYears = (d: string, y: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCFullYear(t.getUTCFullYear() + y); return t.toISOString().slice(0, 10); };

export type SurvivorshipRow = { date: string; band: string; universe: number; sample: number; valued: number; notValued: number; acquired: number; bankruptcy: number; other: number; stoppedBefore: number };

/** Per start date: the universe, the sample, how many were valued, how many listed companies were not valued (no price
 *  on the date, a data error, or not run yet), and the companies no longer listed by reason. Pure. */
export function survivorshipRows(report: PitReport, rows: Pick<BacktestRow, 'symbol' | 'asOf' | 'error' | 'base'>[]): SurvivorshipRow[] {
  const valuedKeys = new Set(rows.filter((r) => !r.error && r.base != null && Number.isFinite(r.base)).map((r) => key(r.symbol, r.asOf)));
  return report.universes.map((u) => {
    const listed = u.members.filter((m) => m.status === 'listed' && m.ticker);
    const gone = u.members.filter((m) => m.status === 'gone');
    const valued = listed.filter((m) => valuedKeys.has(key(m.ticker!, u.date))).length;
    const count = (k: Departure['kind']) => gone.filter((m) => m.departure?.kind === k).length;
    return { date: u.date, band: u.label, universe: u.count, sample: u.members.length, valued, notValued: listed.length - valued,
      acquired: count('acquired'), bankruptcy: count('bankruptcy'), other: count('other'), stoppedBefore: u.stoppedBefore?.length ?? 0 };
  });
}

export type Bound = {
  /** Buys with a finished result, the same ones the scorecard's first test scores. */
  buys: number;
  /** Their result as the scorecard computes it: the average over start dates of each date's average yearly return above the S&P 500. */
  meanExcess: number | null;
  /** Bankruptcies within the holding period without a finished result: companies no longer listed, and listed ones not valued. */
  bankruptInHorizon: number;
  /** Of those, how many are listed companies whose valuation did not finish. */
  listedNotValued: number;
  /** Bankruptcies left out because the S&P 500's result for their start date is not known yet. */
  unknownMarket: number;
  worstExcess: number | null;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const byDateMean = (pairs: { date: string; x: number }[]) => {
  const dates = [...new Set(pairs.map((p) => p.date))];
  return mean(dates.map((d) => mean(pairs.filter((p) => p.date === d).map((p) => p.x))!));
};

/** Worst case for the bankruptcies the backtest cannot price: if every sampled company that filed for bankruptcy within
 *  the holding period had been a Buy and lost everything (−100% a year), what the Buys' result would become. `rows`
 *  are the run's rows at the holding period scored. The Buys are those the scorecard scores (final overall Buy calls
 *  with a finished result), averaged the same way (per start date, then across dates), and each bankruptcy is set
 *  against the S&P 500's yearly return from its own start date. Pure. */
export function worstCaseBound(report: PitReport, rows: BacktestRow[], horizon: number): Bound {
  const members = new Set(jobsFromPit(report).map((j) => key(j.symbol, j.date)));
  const finished = rows.filter((r) => members.has(key(r.symbol, r.asOf)) && r.outcome && r.outcome.complete !== false && yearlyExcess(r.outcome) != null);
  const finishedKeys = new Set(finished.map((r) => key(r.symbol, r.asOf)));
  const buys = finished.filter((r) => bucketFor(r, 'v2') === 'Buy').map((r) => ({ date: r.asOf, x: yearlyExcess(r.outcome)! }));
  const market = new Map<string, number>();
  for (const r of finished) { const m = r.outcome!.benchmarkAnnualizedPct; if (m != null && Number.isFinite(m) && !market.has(r.asOf)) market.set(r.asOf, m); }
  const losses: { date: string; x: number }[] = [];
  let k = 0, listedNotValued = 0, unknownMarket = 0;
  for (const u of report.universes) {
    const end = addYears(u.date, horizon);
    for (const m of u.members) {
      const gone = m.status === 'gone' && m.departure?.kind === 'bankruptcy' && m.departure.date != null && m.departure.date <= end;
      const listed = m.status === 'listed' && m.ticker && m.bankruptcy?.date != null && m.bankruptcy.date <= end && !finishedKeys.has(key(m.ticker, u.date));
      if (!gone && !listed) continue;
      const mk = market.get(u.date);
      if (mk == null) { unknownMarket += 1; continue; }
      k += 1;
      if (listed) listedNotValued += 1;
      losses.push({ date: u.date, x: -100 - mk });
    }
  }
  const meanExcess = byDateMean(buys);
  return { buys: buys.length, meanExcess, bankruptInHorizon: k, listedNotValued, unknownMarket, worstExcess: k === 0 ? meanExcess : byDateMean([...buys, ...losses]) };
}

/** The point-in-time report is stored beside the run's rows, and set only when that run starts. */
const PIT_KEY = 'evl-backtest-pit-v1';
export const loadPit = (): PitReport | null => { try { const s = localStorage.getItem(PIT_KEY); return s ? JSON.parse(s) as PitReport : null; } catch { return null; } };
export const savePit = (r: PitReport | null) => { try { if (r) localStorage.setItem(PIT_KEY, JSON.stringify(r)); else localStorage.removeItem(PIT_KEY); } catch { /* storage full or blocked */ } };
