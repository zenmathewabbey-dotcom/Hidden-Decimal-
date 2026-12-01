// R21: point-in-time backtest universe from SEC data. A backtest that values only companies listed today leaves out
// the ones that failed or were taken over since, so it flatters any strategy that buys cheap stocks. This module lists
// the companies in a size band as of a past date, including those that no longer exist, from public float reported on
// 10-K covers (SEC XBRL frames). It identifies companies by SEC registrant number (CIK), never by ticker, so a ticker
// reused by another company cannot be mistaken for the original.
//
// Companies still listed are valued in the backtest under today's ticker (price histories carry over ticker changes).
// Companies no longer listed cannot be priced from free data. They are counted, not dropped, and classified from their
// SEC filings after the date: bankruptcy (an 8-K under Item 1.03), acquired (an 8-K under Item 5.01, change in control,
// or a merger proxy or tender-offer response), or other (going private, moving market, reorganizing under a new
// registrant number). That measures the gap the free data leaves; it does not fill it.
//
// Point in time: a public-float figure is used only once at least 300 days have passed since the date it measures.
// Float is measured at the end of the second fiscal quarter and reported on the 10-K cover, normally filed 8 to 9
// months later, so this keeps figures that were not yet public out of the universe.

import { rng, seedOf } from "../forward-ledger";
import { secJson, secResponse } from "./sec";
import { BANDS, isFundLikeListing, type ScanBand } from "./universe";

const DAY = 86400000;
const days = (a: string, b: string) => (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY;
/** Float figures this many days old or more are public by the date; older than MAX_FLOAT_AGE_DAYS are stale. */
export const MIN_FLOAT_AGE_DAYS = 300;
export const MAX_FLOAT_AGE_DAYS = 730;

export type FloatRow = { cik: number; entityName: string; val: number; end: string };
export type PitCompany = { cik: string; name: string; floatB: number; floatEnd: string };
export type Departure = { kind: "acquired" | "bankruptcy" | "other"; date: string | null; evidence: string };
export type PitMember = PitCompany & {
  ticker: string | null; exchange: string | null; status: "listed" | "gone";
  /** Gone: why, from filings after the date. */
  departure?: Departure;
  /** Listed: a bankruptcy filing after the date, within LISTED_BANKRUPTCY_YEARS. */
  bankruptcy?: Departure;
  /** Listed: the filing index could not be loaded, so bankruptcies were not checked. */
  indexUnavailable?: boolean;
};

/** XBRL frame periods (calendar-quarter instants) whose figures can be public and current at a date. Pure. */
export function floatPeriods(date: string): string[] {
  const out: string[] = [];
  const t = Date.parse(date + "T00:00:00Z");
  for (let y = new Date(t).getUTCFullYear() - 3; y <= new Date(t).getUTCFullYear(); y += 1) {
    for (let q = 1; q <= 4; q += 1) {
      const end = new Date(Date.UTC(y, q * 3, 0)).toISOString().slice(0, 10); // last day of the quarter
      const age = days(end, date);
      // A month of slack either side: frames align each company's own period end to the nearest calendar quarter.
      if (age >= MIN_FLOAT_AGE_DAYS - 31 && age <= MAX_FLOAT_AGE_DAYS + 31) out.push(`CY${y}Q${q}I`);
    }
  }
  return out;
}

/** Companies in a band as of a date: each company's latest float figure that was at least 300 and at most 730 days
 *  old on the date, kept if it falls in the band. Fund-like listings are left out. Largest first. Pure. */
export function bandAsOf(rows: FloatRow[], date: string, band: ScanBand): PitCompany[] {
  const b = BANDS[band];
  const latest = new Map<number, FloatRow>();
  for (const r of rows) {
    if (!(r.val > 0) || !Number.isFinite(r.val)) continue;
    const age = days(r.end, date);
    if (age < MIN_FLOAT_AGE_DAYS || age > MAX_FLOAT_AGE_DAYS) continue;
    const cur = latest.get(r.cik);
    if (!cur || r.end > cur.end) latest.set(r.cik, r);
  }
  return [...latest.values()]
    .filter((r) => !isFundLikeListing(r.entityName) && (band === "all" || (r.val / 1e9 >= b.minB && r.val / 1e9 < b.maxB)))
    .map((r) => ({ cik: String(r.cik).padStart(10, "0"), name: r.entityName, floatB: r.val / 1e9, floatEnd: r.end }))
    .sort((a, b2) => b2.floatB - a.floatB || a.cik.localeCompare(b2.cik));
}

/** A fixed random sample of n (the same for the same date, band and list). Pure. */
export function samplePit<T extends { cik: string }>(xs: T[], n: number, seed: string): T[] {
  const a = [...xs].sort((x, y) => x.cik.localeCompare(y.cik));
  const next = rng(seedOf(seed));
  const k = Math.min(Math.max(0, n), a.length);
  for (let i = 0; i < k; i += 1) { const j = i + Math.floor(next() * (a.length - i)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a.slice(0, k);
}

type Recent = { form?: string[]; filingDate?: string[]; items?: string[] };
type Row = { form: string; date: string; items: string };
const hasItem = (items: string, item: string) => new RegExp(`(^|,)\\s*${item.replace(".", "\\.")}\\s*(,|$)`).test(items);
const rowsOf = (recent: Recent | null | undefined): Row[] => (recent?.form ?? [])
  .map((form, i) => ({ form, date: recent?.filingDate?.[i] ?? "", items: recent?.items?.[i] ?? "" }))
  .filter((r) => r.date).sort((a, b) => a.date.localeCompare(b.date));
const isPeriodic = (form: string) => /^(10-K|10-Q|10-KT|10-QT)(\/A)?$/.test(form);
const isDelisting = (form: string) => /^(15-12B|15-12G|15-15D|15|25-NSE|25)$/.test(form);
const is8K = (form: string) => /^8-K/.test(form);
/** 8-K items that mean the company's shares were taken over, merged away or reorganized: a change in control (5.01),
 *  or a completed acquisition reported together with a delisting notice (2.01 with 3.01), the pattern a merger target
 *  files on closing. An acquirer's own 2.01 comes without 3.01. */
const isControlChange = (r: Row) => is8K(r.form) && (hasItem(r.items, "5.01") || (hasItem(r.items, "2.01") && hasItem(r.items, "3.01")));
const isMergerProxy = (form: string) => form === "DEFM14A" || form === "SC 14D9" || form === "SC 14D9/A";

/** Why a company that was in the universe on a date is no longer listed, from its filings after the date. A merger
 *  proxy or tender-offer response counts only when the deal is confirmed within a year (a change-in-control 8-K, a
 *  completion with delisting, or a delisting or deregistration form), since announced deals can fail. A bankruptcy
 *  filed since `bankruptcySince` (the float date) counts even if before the date: a company still reporting in
 *  Chapter 11 on the date was in the sample and went bankrupt. Pure. */
export function classifyDeparture(recent: Recent | null | undefined, after: string, bankruptcySince = after): Departure {
  const all = rowsOf(recent);
  const rows = all.filter((r) => r.date > after);
  const bankrupt = all.find((r) => r.date > bankruptcySince && is8K(r.form) && hasItem(r.items, "1.03"));
  if (bankrupt) return { kind: "bankruptcy", date: bankrupt.date, evidence: `8-K Item 1.03 (bankruptcy or receivership) filed ${bankrupt.date}${bankrupt.date <= after ? ", before the date, while still reporting" : ""}` };
  const control = rows.find(isControlChange);
  const confirmedProxy = rows.filter((r) => isMergerProxy(r.form)).map((proxy) => ({ proxy, done: rows.find((r) => r.date >= proxy.date
    && days(proxy.date, r.date) <= 365 && (isControlChange(r) || isDelisting(r.form))) }))
    .find((x) => x.done);
  const evidenceOf = (r: Row) => (is8K(r.form) ? `8-K Item ${hasItem(r.items, "5.01") ? "5.01 (change in control)" : "2.01 with 3.01 (completed and delisted)"} filed ${r.date}` : `${r.form} filed ${r.date}`);
  const acquired = [control && { date: control.date, evidence: evidenceOf(control) },
    confirmedProxy && { date: confirmedProxy.done!.date, evidence: `${confirmedProxy.proxy.form} (merger) filed ${confirmedProxy.proxy.date}, completed: ${evidenceOf(confirmedProxy.done!)}` }]
    .filter((x): x is { date: string; evidence: string } => !!x).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (acquired) return { kind: "acquired", date: acquired.date, evidence: `${acquired.evidence}; acquired, merged or reorganized` };
  const last = rows.at(-1);
  const deregistered = rows.find((r) => isDelisting(r.form));
  return { kind: "other", date: deregistered?.date ?? null,
    evidence: deregistered ? `${deregistered.form} (delisting or deregistration) filed ${deregistered.date}` : last ? `no bankruptcy or merger filing found; last filing ${last.form} on ${last.date}` : "no filings after the date in the SEC index" };
}

/** Whether a company whose float figure is in the window had already left before the date: filings after the float
 *  was measured and on or before the date showing a bankruptcy, a change in control, or a delisting or deregistration,
 *  after which it filed no periodic report. Such a company was not in the band on the date. One still filing 10-Qs
 *  after such a filing (in Chapter 11, or with a new controlling holder) was still there and stays in. Pure. */
export function goneBeforeDate(recent: Recent | null | undefined, floatEnd: string, date: string): string | null {
  const all = rowsOf(recent);
  const final = (r: Row) => !all.some((x) => x.date > r.date && isPeriodic(x.form));
  const rows = all.filter((r) => r.date > floatEnd && r.date <= date && final(r));
  const bankrupt = rows.find((r) => is8K(r.form) && hasItem(r.items, "1.03"));
  if (bankrupt) return `8-K Item 1.03 (bankruptcy or receivership) filed ${bankrupt.date}, before the date, with no periodic report after it`;
  const control = rows.find(isControlChange);
  if (control) return `8-K Item ${hasItem(control.items, "5.01") ? "5.01 (change in control)" : "2.01 with 3.01 (acquired and delisted)"} filed ${control.date}, before the date, with no periodic report after it`;
  const delisted = rows.find((r) => isDelisting(r.form));
  return delisted ? `${delisted.form} (delisting or deregistration) filed ${delisted.date} with no periodic report after it` : null;
}

/** Days within which a periodic report (10-K or 10-Q) must have been filed before the date for a company that is no
 *  longer listed to count as still reporting on the date. */
export const ACTIVE_WINDOW_DAYS = 200;

/** Whether a company was still filing periodic reports on a date: true when a 10-K or 10-Q was filed within the window
 *  before it; false only when the filings loaded reach back past the window and show none; null otherwise (the SEC
 *  index of recent filings may not reach back that far). `coverFrom` is the earliest date the loaded filings cover,
 *  when known; otherwise the oldest filing loaded. Pure. */
export function reportingAt(recent: Recent | null | undefined, date: string, coverFrom?: string | null): boolean | null {
  const rows = rowsOf(recent);
  if (rows.some((r) => isPeriodic(r.form) && r.date <= date && days(r.date, date) <= ACTIVE_WINDOW_DAYS)) return true;
  const from = coverFrom ?? rows[0]?.date;
  return from && days(from, date) > ACTIVE_WINDOW_DAYS ? false : null;
}

/** For a company still listed today: a bankruptcy filing after the date and up to `until` (the price history under
 *  today's ticker may not run through it). Pure. */
export function bankruptcyAfter(recent: Recent | null | undefined, date: string, until = "9999-12-31"): Departure | null {
  const r = rowsOf(recent).find((x) => x.date > date && x.date <= until && is8K(x.form) && hasItem(x.items, "1.03"));
  return r ? { kind: "bankruptcy", date: r.date, evidence: `8-K Item 1.03 (bankruptcy or receivership) filed ${r.date}, while still listed under today's registrant` } : null;
}

// The SEC filing index of a company: the recent filings plus older pages, each loaded once a day and kept only as the
// forms this module reads (a large company's full index runs to several megabytes).
type Submissions = { filings?: { recent?: Recent; files?: { name: string; filingFrom?: string; filingTo?: string }[] } } & Recent;
const KEEP = (form: string) => isPeriodic(form) || is8K(form) || isDelisting(form) || isMergerProxy(form);
const compact = (r: Recent | undefined): Recent => {
  const keep = (r?.form ?? []).map((f, i) => (KEEP(f) ? i : -1)).filter((i) => i >= 0);
  return { form: keep.map((i) => r!.form![i]), filingDate: keep.map((i) => r?.filingDate?.[i] ?? ""), items: keep.map((i) => r?.items?.[i] ?? "") };
};
const indexMemo = new Map<string, { at: number; value: Promise<unknown> }>();
const memo = <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const hit = indexMemo.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.value as Promise<T>;
  const value = load();
  indexMemo.set(key, { at: Date.now(), value });
  value.catch(() => indexMemo.delete(key));
  if (indexMemo.size > 20000) indexMemo.delete(indexMemo.keys().next().value!);
  return value;
};
const readSec = async <T>(url: string): Promise<T> => (await secResponse(url)).json() as Promise<T>;

/** A company's filings covering `from` to `to` (to defaults to today): the recent index, plus any older page that
 *  overlaps. `coverFrom` is the earliest date covered. Null when the index cannot be loaded. */
export async function filingsCovering(cik: string, from: string, to = "9999-12-31"): Promise<{ recent: Recent; coverFrom: string | null } | null> {
  try {
    const top = await memo(`top|${cik}`, async () => {
      const j = await readSec<Submissions>(`https://data.sec.gov/submissions/CIK${cik}.json`);
      return { recent: compact(j.filings?.recent), files: j.filings?.files ?? [], recentFrom: [...(j.filings?.recent?.filingDate ?? [])].sort()[0] ?? null };
    });
    const pages = top.files.filter((f) => f.filingFrom && f.filingTo && f.filingTo >= from && f.filingFrom <= to);
    const loaded = await Promise.all(pages.map((f) => memo(`page|${f.name}`, async () => compact(await readSec<Recent>(`https://data.sec.gov/submissions/${f.name}`)))));
    const parts = [top.recent, ...loaded];
    const coverFrom = [top.recentFrom, ...pages.map((f) => f.filingFrom!)].filter((d): d is string => !!d).sort()[0] ?? null;
    return { recent: { form: parts.flatMap((p) => p.form ?? []), filingDate: parts.flatMap((p) => p.filingDate ?? []), items: parts.flatMap((p) => p.items ?? []) }, coverFrom };
  } catch {
    return null;
  }
}

type Listing = { ticker: string; exchange: string };
/** Today's listing for each registrant (NYSE and Nasdaq first), from SEC's ticker file. Pure. */
export function listingsByCik(file: { fields: string[]; data: (string | number | null)[][] }): Map<string, Listing> {
  const iCik = file.fields.indexOf("cik"), iTicker = file.fields.indexOf("ticker"), iEx = file.fields.indexOf("exchange");
  const out = new Map<string, Listing>();
  // Common shares only, on NYSE or Nasdaq first. Preferred shares, warrants, units and rights (BAC-PL, XYZ-WT) are
  // never taken for the common: a company listed only through them is treated as no longer listed.
  const rank = (e: string) => (e === "NYSE" || e === "Nasdaq" ? 0 : 1);
  for (const row of file.data) {
    const ticker = String(row[iTicker] ?? "").toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) || /[-.](P[A-Z]?|PR[A-Z]?|WT|WS|U|UN|R|RT)$/.test(ticker)) continue;
    const cik = String(row[iCik]).padStart(10, "0"), exchange = String(row[iEx] ?? "");
    const cur = out.get(cik);
    if (!cur || rank(exchange) < rank(cur.exchange)) out.set(cik, { ticker, exchange });
  }
  return out;
}

export const PIT_METHOD = "Companies in the band as of the date, from public float on 10-K covers (SEC XBRL frames), each figure used only once at least 300 days had passed since the date it measures; identified by SEC registrant number. Companies no longer listed are counted and classified from their SEC filings after the date, not priced; those that had already left before the date are left out.";

/** Bankruptcies of companies still listed are looked for up to this many years after the date (the longest holding
 *  period the backtest scores). */
export const LISTED_BANKRUPTCY_YEARS = 5;
const plusYears = (d: string, y: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCFullYear(t.getUTCFullYear() + y); return t.toISOString().slice(0, 10); };
const minusDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") - n * DAY).toISOString().slice(0, 10);

/** The point-in-time universe and a fixed random sample of it for one backtest date. Use n=0 for the full band. */
export type PitUniverseProgress = {
  phase: "float-data" | "company-filings";
  done: number;
  total: number;
  detail: string;
};

export async function universeAsOf(date: string, band: ScanBand, n: number, onProgress?: (progress: PitUniverseProgress) => void) {
  // A missing quarter (404) is an empty frame; any other failure stops the request rather than shrinking the universe.
  const periods = floatPeriods(date);
  let framesDone = 0;
  const frames = await Promise.all(periods.map((p) =>
    secJson<{ data?: FloatRow[] }>(`https://data.sec.gov/api/xbrl/frames/dei/EntityPublicFloat/USD/${p}.json`, DAY)
      .catch((e: unknown) => { if (/\(404\)/.test(e instanceof Error ? e.message : "")) return { data: [] as FloatRow[] }; throw e; })
      .finally(() => {
        framesDone += 1;
        onProgress?.({ phase: "float-data", done: framesDone, total: periods.length, detail: "Loading historical SEC public-float data" });
      })));
  const all = bandAsOf(frames.flatMap((f) => f.data ?? []), date, band);
  const listings = listingsByCik(await secJson<{ fields: string[]; data: (string | number | null)[][] }>("https://www.sec.gov/files/company_tickers_exchange.json", DAY));
  const sample = n === 0 ? all : samplePit(all, n, `${date}|${band}`);
  onProgress?.({ phase: "company-filings", done: 0, total: sample.length, detail: `Checking filings for ${sample.length} companies` });
  const members: PitMember[] = [];
  // A company no longer listed whose last float figure was still in the window, but which had already left by the
  // date (stopped reporting, went bankrupt or was taken over shortly before it), was not in the universe on the date.
  const stoppedBefore: { cik: string; name: string; reason: string }[] = [];
  for (const [position, c] of sample.entries()) {
    const l = listings.get(c.cik);
    if (l) {
      const filingIndex = await filingsCovering(c.cik, date, plusYears(date, LISTED_BANKRUPTCY_YEARS));
      const bankruptcy = filingIndex ? bankruptcyAfter(filingIndex.recent, date, plusYears(date, LISTED_BANKRUPTCY_YEARS)) : null;
      members.push({ ...c, ticker: l.ticker, exchange: l.exchange, status: "listed", ...(bankruptcy ? { bankruptcy } : {}), ...(filingIndex ? {} : { indexUnavailable: true }) });
      onProgress?.({ phase: "company-filings", done: position + 1, total: sample.length, detail: `Checking company filings (${position + 1} of ${sample.length})` });
      continue;
    }
    const filingIndex = await filingsCovering(c.cik, minusDays(c.floatEnd, ACTIVE_WINDOW_DAYS));
    const before = filingIndex ? goneBeforeDate(filingIndex.recent, c.floatEnd, date) : null;
    const reporting = filingIndex ? reportingAt(filingIndex.recent, date, filingIndex.coverFrom) : null;
    if (before || reporting === false) {
      stoppedBefore.push({ cik: c.cik, name: c.name, reason: before ?? `no 10-K or 10-Q filed in the ${ACTIVE_WINDOW_DAYS} days before the date` });
      onProgress?.({ phase: "company-filings", done: position + 1, total: sample.length, detail: `Checking company filings (${position + 1} of ${sample.length})` });
      continue;
    }
    const departure = filingIndex ? classifyDeparture(filingIndex.recent, date, c.floatEnd) : { kind: "other" as const, date: null, evidence: "SEC filing index unavailable" };
    members.push({ ...c, ticker: null, exchange: null, status: "gone", departure });
    onProgress?.({ phase: "company-filings", done: position + 1, total: sample.length, detail: `Checking company filings (${position + 1} of ${sample.length})` });
  }
  return { date, band, label: BANDS[band].label, count: all.length, sampleSize: members.length, stoppedBefore, members, method: PIT_METHOD };
}
