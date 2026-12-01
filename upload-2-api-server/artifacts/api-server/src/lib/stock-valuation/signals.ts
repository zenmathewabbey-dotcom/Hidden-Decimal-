// R20: price signals recorded with every call for the forward test's secondary tests. They never change a value or a
// call; they let the test show, a year later, whether Buys that were falling, or had just had bad news, did worse.
// Two measures, following Ernest Chan, Algorithmic Trading (Wiley, 2013):
// - The 12-month total return (ch. 6: cross-sectional momentum ranks stocks on their 12-month return). Value Buys
//   are bets that a price will move back toward value; Chan finds that a momentum filter usually makes buy-low
//   strategies more consistent, and that drops caused by news revert less than drops caused by forced selling
//   (ch. 4, p. 93). His evidence is short-term trading, so here the effect is only measured, never applied.
// - The price reaction to the latest earnings release (ch. 7: post-earnings announcement drift): the return from the
//   close before an 8-K reporting results (Item 2.02) to the close of the first trading day after its filing date, so
//   releases before the open and after the close are both covered, relative to the S&P 500 (SPY). Its size is
//   z = reaction ÷ (standard deviation of daily moves over the 90 trading days before × √trading days in the window),
//   with the daily moves relative to SPY too when SPY is available for the window (both raw otherwise). Chan uses a
//   90-day standard deviation as the yardstick.
// Total returns (adjusted closes). Point in time: only filings made before the valuation date and closes before it.
// Recorded for today's valuations only (scans and the forward test); past-date runs skip the extra price request.

import { bars } from "./history";
import { secJson } from "./sec";

type Bar = { date: string; adjClose: number };
export type EarningsRelease = { filed: string; accession: string };
export type PriceSignals = {
  /** Last close used (the trading day before the valuation date). */
  asOf: string | null;
  return12mPct: number | null;
  earnings: { filed: string; reactionPct: number; marketPct: number | null; excessPct: number; z: number | null; daysAgo: number } | null;
};

const DAY = 86400000;
const days = (a: string, b: string) => (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY;
const shift = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
/** Closes this many days old or more are stale: no signal. */
const STALE_DAYS = 10;
/** Trading days of daily moves behind the standard deviation, and the fewest accepted. */
export const SIGMA_DAYS = 90;
const MIN_SIGMA_DAYS = 40;

type Recent = { form?: string[]; filingDate?: string[]; items?: string[]; accessionNumber?: string[] };

/** The latest 8-K reporting results of operations (Item 2.02) filed before the cutoff date. Pure. */
export function latestEarningsRelease(recent: Recent | null | undefined, cutoff: string): EarningsRelease | null {
  const forms = recent?.form ?? [];
  let best: EarningsRelease | null = null;
  for (let i = 0; i < forms.length; i += 1) {
    if (forms[i] !== "8-K") continue;
    const filed = recent?.filingDate?.[i];
    const items = recent?.items?.[i] ?? "";
    if (!filed || filed >= cutoff || !/(^|,)\s*2\.02\s*(,|$)/.test(items)) continue;
    if (!best || filed > best.filed) best = { filed, accession: recent?.accessionNumber?.[i] ?? "" };
  }
  return best;
}

const clean = (bs: Bar[], cutoff: string) => [...bs].filter((b) => b.date < cutoff && Number.isFinite(b.adjClose) && b.adjClose > 0).sort((a, b) => a.date.localeCompare(b.date));

/** The 12-month total return and the latest earnings reaction, from daily adjusted closes. Pure. */
export function priceSignals(stockBars: Bar[], spyBars: Bar[] | null, release: EarningsRelease | null, cutoff: string): PriceSignals {
  const s = clean(stockBars, cutoff);
  const last = s.at(-1);
  if (!last || days(last.date, cutoff) > STALE_DAYS) return { asOf: last?.date ?? null, return12mPct: null, earnings: null };
  const target = shift(last.date, -365);
  const base = s.filter((b) => b.date <= target).at(-1);
  const return12mPct = base && days(base.date, target) <= 7 ? (last.adjClose / base.adjClose - 1) * 100 : null;

  let earnings: PriceSignals["earnings"] = null;
  if (release) {
    let preIdx = -1;
    for (let i = 0; i < s.length && s[i].date < release.filed; i += 1) preIdx = i;
    const postIdx = s.findIndex((b) => b.date > release.filed);
    if (preIdx >= 0 && postIdx > preIdx && days(s[preIdx].date, release.filed) <= 7 && days(release.filed, s[postIdx].date) <= 7) {
      const pre = s[preIdx], post = s[postIdx];
      const reaction = post.adjClose / pre.adjClose - 1;
      const spyAll = spyBars?.length ? new Map(clean(spyBars, cutoff).map((b) => [b.date, b.adjClose])) : null;
      const m0 = spyAll?.get(pre.date), m1 = spyAll?.get(post.date);
      const market = m0 && m1 ? m1 / m0 - 1 : null;
      const excess = market == null ? reaction : (1 + reaction) / (1 + market) - 1;
      // Daily moves over the 90 trading days before the release: relative to SPY when the reaction is, raw when not.
      const spy = market == null ? null : spyAll;
      const moves: number[] = [];
      for (let i = Math.max(1, preIdx - SIGMA_DAYS + 1); i <= preIdx; i += 1) {
        const r = s[i].adjClose / s[i - 1].adjClose - 1;
        const a = spy?.get(s[i - 1].date), b = spy?.get(s[i].date);
        moves.push(spy ? (a && b ? (1 + r) / (b / a) - 1 : Number.NaN) : r);
      }
      const ok = moves.filter(Number.isFinite);
      const m = ok.reduce((x, y) => x + y, 0) / (ok.length || 1);
      const sd = ok.length >= MIN_SIGMA_DAYS ? Math.sqrt(ok.reduce((x, y) => x + (y - m) ** 2, 0) / (ok.length - 1)) : null;
      const window = postIdx - preIdx; // trading days in the reaction window
      earnings = {
        filed: release.filed, reactionPct: reaction * 100, marketPct: market == null ? null : market * 100, excessPct: excess * 100,
        z: sd && sd > 0 ? excess / (sd * Math.sqrt(window)) : null, daysAgo: days(release.filed, cutoff),
      };
    }
  }
  return { asOf: last.date, return12mPct, earnings };
}

const spyCache = new Map<string, { at: number; bars: Bar[] }>();
const SPY_TTL = 6 * 3600_000;

/** Price signals for today's valuation (null for a past date). Never throws: null when the data is unavailable, and
 *  nothing else in the valuation depends on it. */
export async function fetchPriceSignals(symbol: string, cik: string | null, asOf: string | null): Promise<PriceSignals | null> {
  if (asOf) return null;
  try {
    const cutoff = new Date().toISOString().slice(0, 10);
    const from = shift(cutoff, -420);
    for (const [k, v] of spyCache) if (k !== cutoff || Date.now() - v.at >= SPY_TTL) spyCache.delete(k);
    const spyHit = spyCache.get(cutoff);
    // An empty answer is a failed lookup: not cached, and treated as no benchmark.
    const spyP = spyHit ? Promise.resolve(spyHit.bars)
      : bars("SPY", from, cutoff, "1d").then((b) => { if (!b.length) return null; spyCache.set(cutoff, { at: Date.now(), bars: b }); return b; }).catch(() => null);
    const releaseP = cik
      ? secJson<{ filings?: { recent?: Recent } }>(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, DAY)
        .then((j) => latestEarningsRelease(j.filings?.recent, cutoff)).catch(() => null)
      : Promise.resolve(null);
    const [stock, spy, release] = await Promise.all([bars(symbol, from, cutoff, "1d"), spyP, releaseP]);
    return priceSignals(stock, spy, release, cutoff);
  } catch {
    return null;
  }
}
