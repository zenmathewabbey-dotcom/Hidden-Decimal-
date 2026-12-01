// Point-in-time data for historical ("as of") valuations: only filings that had been filed by the date,
// the price on that date, and returns since then for comparison with the market.

import type { CompanyFacts } from "./sec";

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse and validate an as-of date: a real calendar date in the past, after 2009 (structured filings). */
export function parseAsOf(v: unknown): string | null {
  if (typeof v !== "string" || !ISO_DATE.test(v)) return null;
  const t = Date.parse(v + "T00:00:00Z");
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0,10)!==v || t >= Date.now() - 86400000 || t < Date.parse("2010-01-01T00:00:00Z")) return null;
  return v;
}

export function entryDateStatus(v: unknown, signalDate: string, today = new Date().toISOString().slice(0, 10)): "invalid" | "pending" | "ready" {
  if (typeof v !== "string" || !ISO_DATE.test(v)) return "invalid";
  const t = Date.parse(`${v}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v || v <= signalDate) return "invalid";
  return v >= today ? "pending" : "ready";
}

/** Company facts as they stood on a date: same-day and later filings are removed because date-only facts do not establish pre-close availability, including later restatements. Pure. */
export function factsAsOf(cf: CompanyFacts, asOf: string): CompanyFacts {
  const facts: CompanyFacts["facts"] = {};
  for (const [tax, concepts] of Object.entries(cf.facts ?? {})) {
    const outTax: Record<string, unknown> = {};
    for (const [tag, concept] of Object.entries(concepts as Record<string, { units?: Record<string, { filed: string }[]> }>)) {
      if (!concept?.units) continue;
      const units: Record<string, { filed: string }[]> = {};
      for (const [u, arr] of Object.entries(concept.units)) {
        const kept = arr.filter((f) => f.filed < asOf);
        if (kept.length) units[u] = kept;
      }
      if (Object.keys(units).length) outTax[tag] = { ...concept, units };
    }
    facts[tax] = outTax as CompanyFacts["facts"][string];
  }
  return { ...cf, facts };
}

type Bar = { date: string; close: number; adjClose: number };

type Split = { date: string; factor: number }; // factor = new shares per old share (4 for a 4-for-1 split)

/** Daily or monthly bars between two dates from the Yahoo Finance chart endpoint. */
export async function bars(symbol: string, from: string, to: string, interval: "1d" | "1mo"): Promise<Bar[]> {
  return (await chart(symbol, from, to, interval)).bars;
}

/** Bars plus the share splits in the period. Yahoo's closes are restated for every later split, so a past close is
 *  in today's share units; the splits are needed to get back the price actually paid on the day. */
async function chart(symbol: string, from: string, to: string, interval: "1d" | "1mo"): Promise<{ bars: Bar[]; splits: Split[] }> {
  const s = encodeURIComponent(symbol.replace(/\./g, "-"));
  const p1 = Math.floor(Date.parse(from + "T00:00:00Z") / 1000);
  const p2 = Math.floor(Date.parse(to + "T23:59:59Z") / 1000);
  let last = "";
  for (const host of ["query1", "query2"]) {
    try {
      const res = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${s}?period1=${p1}&period2=${p2}&interval=${interval}&events=div%2Csplit`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; equity-valuation-lab/1.0)", Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) { last = `HTTP ${res.status}`; continue; }
      const j = (await res.json()) as { chart?: { result?: Array<{ timestamp?: number[]; events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> }; indicators?: { quote?: Array<{ close?: (number | null)[] }>; adjclose?: Array<{ adjclose?: (number | null)[] }> } }> } };
      const r = j.chart?.result?.[0];
      if (!r?.timestamp) { last = "no data"; continue; }
      const close = r.indicators?.quote?.[0]?.close ?? [];
      const adj = r.indicators?.adjclose?.[0]?.adjclose ?? close;
      const out: Bar[] = [];
      r.timestamp.forEach((t, i) => {
        const c = close[i], a = adj[i];
        if (typeof c === "number" && c > 0) out.push({ date: new Date(t * 1000).toISOString().slice(0, 10), close: c, adjClose: typeof a === "number" && a > 0 ? a : c });
      });
      const splits: Split[] = Object.values(r.events?.splits ?? {})
        .filter((x) => typeof x.date === "number" && (x.numerator ?? 0) > 0 && (x.denominator ?? 0) > 0)
        .map((x) => ({ date: new Date(x.date! * 1000).toISOString().slice(0, 10), factor: x.numerator! / x.denominator! }));
      return { bars: out, splits };
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`Price history unavailable for ${symbol} (${last}).`);
}

export const shift = (d: string, days: number) => new Date(Date.parse(d + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

/** Closing price on a date (the last trading day on or before it), as actually traded then: undone for any share
 *  split after the date, so it matches the share counts in the filings of that time. Without this, a stock that
 *  later split 4-for-1 would look four times cheaper than it was (for example Apple in 2017). */
export async function priceOn(symbol: string, date: string): Promise<Bar & { nextTradingDate: string | null; nextTradingClose: number | null }> {
  const today = new Date().toISOString().slice(0, 10);
  const { bars: b, splits } = await chart(symbol, shift(date, -10), today, "1d");
  const last = b.filter((x) => x.date <= date).at(-1);
  if (!last) throw new Error(`No price for ${symbol} on or before ${date}.`);
  const next = b.find((x) => x.date > date);
  return {
    ...last,
    close: last.close * splitFactorAfter(splits, last.date),
    nextTradingDate: next?.date ?? null,
    nextTradingClose: next ? next.close * splitFactorAfter(splits, next.date) : null,
  };
}

/** Combined split factor of every split after a date (1 when there were none). Pure. */
export function splitFactorAfter(splits: Split[], date: string): number {
  return splits.filter((x) => x.date > date).reduce((f, x) => f * x.factor, 1);
}

/** Convert a purchase price to today's share units after any later splits. Pure. */
export function splitAdjustedPrice(price: number, splits: Split[], date: string): number {
  return price / splitFactorAfter(splits, date);
}

/** Apply later split events to an entry price, putting it in current share units. */
export async function adjustEntryPriceForSplits(symbol: string, price: number, date: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const { splits } = await chart(symbol, shift(date, -1), today, "1d");
  return splitAdjustedPrice(price, splits, date);
}

/** Monthly closes for the five years before a date, for beta as it would have been measured then. */
export async function monthlyBefore(symbol: string, date: string) {
  const b = await bars(symbol, shift(date, -5 * 366), date, "1mo");
  return b.map((x) => ({ month: x.date.slice(0, 7), close: x.adjClose }));
}

/** Total return (dividends reinvested, from adjusted closes) from a date to today. */
/** Total return from the close on or before `date` to the last close on or before `until` (default today). */
export async function totalReturnSince(symbol: string, date: string, until?: string) {
  const today = new Date().toISOString().slice(0, 10);
  const stop = until && until < today ? until : today;
  const b = await bars(symbol, shift(date, -10), stop, "1d");
  const start = b.filter((x) => x.date <= date).at(-1);
  const end = b.filter((x) => x.date <= stop).at(-1);
  if (!start || !end) throw new Error(`No price history for ${symbol} since ${date}.`);
  if(Date.parse(stop)-Date.parse(end.date)>7*86400000) throw new Error(`Incomplete return horizon for ${symbol}: last quote ${end.date}, requested ${stop}. Verify delisting, suspension and final shareholder proceeds; no stale-price return is reported.`);
  // Month-end total-return levels over the period, for risk measures (market sensitivity and volatility).
  const inPeriod = b.filter((x) => x.date >= start.date && x.date <= end.date);
  const monthEnd = new Map<string, number>();
  for (const x of inPeriod) monthEnd.set(x.date.slice(0, 7), x.adjClose);
  const levels = [...monthEnd].sort((a, c) => a[0].localeCompare(c[0]));
  const monthly = levels.slice(1).map(([m, v], i) => ({ m, r: v / levels[i][1] - 1 }));
  return { start: start.date, end: end.date, priceThen: start.close, priceNow: end.close, returnPct: (end.adjClose / start.adjClose - 1) * 100, monthly };
}

/** Market sensitivity (beta) and yearly volatility of a stock over the holding period, from monthly returns. Pure. */
export function riskOf(stock: { m: string; r: number }[], market: { m: string; r: number }[]) {
  const mk = new Map(market.map((x) => [x.m, x.r]));
  const pairs = stock.filter((x) => mk.has(x.m)).map((x) => [x.r, mk.get(x.m)!] as [number, number]);
  const n = pairs.length;
  if (n < 12) return null;
  const ms = pairs.reduce((a, p) => a + p[0], 0) / n, mm = pairs.reduce((a, p) => a + p[1], 0) / n;
  const cov = pairs.reduce((a, p) => a + (p[0] - ms) * (p[1] - mm), 0) / (n - 1);
  const vs = pairs.reduce((a, p) => a + (p[0] - ms) ** 2, 0) / (n - 1), vm = pairs.reduce((a, p) => a + (p[1] - mm) ** 2, 0) / (n - 1);
  return { beta: vm > 0 ? cov / vm : null, volPct: Math.sqrt(vs * 12) * 100, marketVolPct: Math.sqrt(vm * 12) * 100, months: n };
}
