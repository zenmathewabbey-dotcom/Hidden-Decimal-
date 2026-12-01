// Scan universe: US-listed operating companies grouped by size, from two SEC files and no price requests.
//
// Size comes from the public float that every 10-K reports on its cover page (the market value of shares held by
// non-insiders, measured at the end of the company's second fiscal quarter). It is a slightly stale and slightly low
// measure of market value (insider holdings are left out), but it is available for every filer in a handful of
// requests, which makes a full-market scan possible. Some ETFs still appear in SEC float frames, so obvious exchange-
// traded products and physical commodity trusts are excluded by their listing names.

import { secJson } from "./sec";

export type ScanBand = "all" | "large" | "small";
export const BANDS: Record<ScanBand, { label: string; minB: number; maxB: number }> = {
  all: { label: "All U.S. market (reported float)", minB: 0, maxB: Number.POSITIVE_INFINITY },
  large: { label: "Large cap (public float over $10bn)", minB: 10, maxB: Number.POSITIVE_INFINITY },
  small: { label: "Small cap (public float $300m to $2bn)", minB: 0.3, maxB: 2 },
};
export type UniverseCompany = { ticker: string; name: string; cik: string; exchange: string; floatB: number | null; floatAsOf: string };

const LISTED = new Set(["NYSE", "Nasdaq"]);
type FrameRow = { cik: number; entityName: string; val: number; end: string };

export function isFundLikeListing(name: string): boolean {
  return /\b(?:ETF|ETN|ETP)\b|exchange[- ]traded|(?:physical\s+(?:gold|silver|platinum|palladium)|commodity)\s+trust|(?:gold|silver|platinum|palladium)\s+(?:shares?|trust)/i.test(name);
}

let cache: { at: number; list: UniverseCompany[] } | null = null;
const DAY = 24 * 60 * 60 * 1000;
const MAX_FLOAT_CHANGE_RATIO = 100;
const MAX_REASONABLE_FLOAT_B = 4_000;

/** Ignore an implausible 100x+ one-report jump or extreme value; the company remains in the all-market scan unclassified. */
export function chooseFloatFrame<T extends { end: string; val: number }>(rows: T[]): T | null {
  const ordered = [...rows].filter((r) => Number.isFinite(r.val) && r.val > 0).sort((a, b) => b.end.localeCompare(a.end));
  const latest = ordered[0];
  if (!latest) return null;
  const plausible = ordered.filter((r) => r.val / 1e9 <= MAX_REASONABLE_FLOAT_B);
  if (!plausible.length) return null;
  const newestPlausible = plausible[0];
  const previous = plausible.slice(1).find((r) => r.end < newestPlausible.end);
  if (latest.val / 1e9 > MAX_REASONABLE_FLOAT_B) return newestPlausible;
  if (previous && (latest.val / previous.val > MAX_FLOAT_CHANGE_RATIO || latest.val / previous.val < 1 / MAX_FLOAT_CHANGE_RATIO)) return previous;
  return latest;
}

/** Every NYSE / Nasdaq company with a reported public float, largest first. */
export async function listedByFloat(): Promise<UniverseCompany[]> {
  if (cache && Date.now() - cache.at < DAY) return cache.list;
  const ex = await secJson<{ fields: string[]; data: (string | number | null)[][] }>("https://www.sec.gov/files/company_tickers_exchange.json", DAY);
  const iCik = ex.fields.indexOf("cik"), iName = ex.fields.indexOf("name"), iTicker = ex.fields.indexOf("ticker"), iEx = ex.fields.indexOf("exchange");
  // One listing per company (the first in SEC's file), so companies with several share classes are valued once.
  const byCik = new Map<string, { ticker: string; name: string; exchange: string }>();
  for (const row of ex.data) {
    const exchange = String(row[iEx] ?? "");
    const ticker = String(row[iTicker] ?? "").toUpperCase();
    const name = String(row[iName] ?? ticker);
    if (!LISTED.has(exchange) || !/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) || isFundLikeListing(name)) continue;
    const cik = String(row[iCik]).padStart(10, "0");
    if (!byCik.has(cik)) byCik.set(cik, { ticker, name, exchange });
  }
  // Public float is measured at each company's own second-quarter end, so collect the last two years of quarters
  // and keep each company's most recent figure.
  const year = new Date().getUTCFullYear();
  const periods = [year - 1, year - 2].flatMap((y) => [4, 3, 2, 1].map((q) => `CY${y}Q${q}I`));
  const frames = await Promise.all(periods.map((p) =>
    secJson<{ data?: FrameRow[] }>(`https://data.sec.gov/api/xbrl/frames/dei/EntityPublicFloat/USD/${p}.json`, DAY).catch(() => ({ data: [] as FrameRow[] }))));
  const observations = new Map<string, FrameRow[]>();
  for (const f of frames) for (const r of f.data ?? []) {
    const cik = String(r.cik).padStart(10, "0");
    if (r.val > 0 && Number.isFinite(r.val)) observations.set(cik, [...(observations.get(cik) ?? []), r]);
  }
  const list: UniverseCompany[] = [];
  for (const [cik, rows] of observations) {
    const r = chooseFloatFrame(rows);
    const l = byCik.get(cik);
    const latestEnd = [...rows].sort((a, b) => b.end.localeCompare(a.end))[0]?.end ?? "";
    if (l) list.push({ ...l, cik, floatB: r ? r.val / 1e9 : null, floatAsOf: r?.end ?? latestEnd });
  }
  list.sort((a, b) => (b.floatB ?? -1) - (a.floatB ?? -1));
  cache = { at: Date.now(), list };
  return list;
}

/** Companies in a size band. Pure apart from the cached SEC lists. */
export async function universe(band: ScanBand) {
  const b = BANDS[band];
  const companies = (await listedByFloat()).filter((c) => band === "all" || (c.floatB !== null && c.floatB >= b.minB && c.floatB < b.maxB));
  return { band, label: b.label, count: companies.length, companies };
}
