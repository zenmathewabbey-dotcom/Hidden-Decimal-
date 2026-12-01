import { fetchEstimates, type EstimatesResult } from "./estimates";
import { currentImpliedErp, erpAsOf, type ImpliedErp } from "./erp";
import { corroborateRevenue, REVENUE_TAGS, type CompanyFacts } from "./peer-validation";
// Market context for a company: its beta from price history, and a peer group from
// the same SEC industry code with peer margins, growth and valuation multiples.

import { lookupCik, tickersByCik, secJson, secText } from "./sec";
import { fetchSegments, type SegmentReport } from "./segments";
import { businessText, scoreCandidates, maxRatio, scalingUp, MIN_BUSINESS_SIMILARITY, type Candidate } from "./peers";
import { riskFreeRate, riskFreeRateOn, type RiskFree } from "./riskfree";
import { monthlyBefore, priceOn } from "./history";
import { fetchPriceSignals, type PriceSignals } from "./signals";
import { fetchFilingResearch, type FilingResearch } from "./filing-research";

const DAY = 86400000;
const BENCHMARK = "SPY";

// ---------- small helpers (pure, exported for tests) ----------

export function percentile(xs: number[], p: number) {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = (v.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return v[lo] + (v[hi] - v[lo]) * (i - lo);
}

export type Range = { p25: number | null; median: number | null; p75: number | null; count: number };
export const range = (xs: (number | null)[]): Range => {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x));
  return { p25: percentile(v, 0.25), median: percentile(v, 0.5), p75: percentile(v, 0.75), count: v.length };
};

/** Weighted percentile: each value counts in proportion to its weight (pure, exported for tests). */
export function weightedPercentile(pairs: [number, number][], p: number) {
  const v = pairs.filter(([x, w]) => Number.isFinite(x) && w > 0).sort((a, b) => a[0] - b[0]);
  if (!v.length) return null;
  const total = v.reduce((a, [, w]) => a + w, 0);
  let acc = 0;
  for (const [x, w] of v) { acc += w; if (acc / total >= p) return x; }
  return v[v.length - 1][0];
}
/** Peer range where closer matches count more (match score as weight); plain range when no scores. */
export const weightedRange = (xs: (number | null)[], ws: (number | undefined)[]): Range => {
  if (ws.every((w) => w === undefined)) return range(xs);
  const pairs = xs.map((x, i) => [x, Math.max(1, ws[i] ?? 1)] as [number | null, number]).filter((p): p is [number, number] => p[0] !== null && Number.isFinite(p[0]));
  return { p25: weightedPercentile(pairs, 0.25), median: weightedPercentile(pairs, 0.5), p75: weightedPercentile(pairs, 0.75), count: pairs.length };
};

export type MonthlyClose = { month: string; close: number };

/** Beta of monthly returns against the benchmark, plus the common adjustment toward 1. */
export function computeBeta(stock: MonthlyClose[], market: MonthlyClose[]) {
  const m = new Map(market.map((x) => [x.month, x.close]));
  const paired = stock.filter((x) => m.has(x.month)).sort((a, b) => a.month.localeCompare(b.month));
  const rs: number[] = [];
  const rm: number[] = [];
  for (let i = 1; i < paired.length; i += 1) {
    const s0 = paired[i - 1].close;
    const s1 = paired[i].close;
    const m0 = m.get(paired[i - 1].month)!;
    const m1 = m.get(paired[i].month)!;
    if (s0 > 0 && m0 > 0) {
      rs.push(s1 / s0 - 1);
      rm.push(m1 / m0 - 1);
    }
  }
  if (rs.length < 24) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const ms = mean(rs);
  const mm = mean(rm);
  let cov = 0;
  let varM = 0;
  for (let i = 0; i < rs.length; i += 1) {
    cov += (rs[i] - ms) * (rm[i] - mm);
    varM += (rm[i] - mm) ** 2;
  }
  if (varM === 0) return null;
  const raw = cov / varM;
  return { raw, adjusted: 0.67 * raw + 0.33, months: rs.length };
}

// ---------- network with caching ----------

const cache = new Map<string, { at: number; value: unknown }>();

/** Map.set that drops the oldest entries beyond a size limit, so long runs cannot exhaust memory. */
function boundedSet<K, V>(m: Map<K, V>, max: number, k: K, v: V) { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value as K); }
async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) { cache.delete(key); cache.set(key, hit); return hit.value as T; } // most recently used last
  if (hit) cache.delete(key);
  const value = await load();
  boundedSet(cache, 400, key, { at: Date.now(), value });
  return value;
}

/** Monthly closes for the last 5 years and the latest price (Yahoo Finance chart endpoint). */
export async function monthlyPrices(symbol: string): Promise<{ price: number | null; closes: MonthlyClose[] }> {
  return cached(`px:${symbol}`, DAY / 4, async () => {
    const s = encodeURIComponent(symbol.replace(/\./g, "-"));
    for (const host of ["query1", "query2"]) {
      try {
        const res = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${s}?range=5y&interval=1mo`, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; stock-valuation-dashboard/1.0)", Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) continue;
        const j = (await res.json()) as {
          chart?: { result?: Array<{ meta?: { regularMarketPrice?: number }; timestamp?: number[]; indicators?: { adjclose?: Array<{ adjclose?: (number | null)[] }>; quote?: Array<{ close?: (number | null)[] }> } }> };
        };
        const r = j.chart?.result?.[0];
        if (!r?.timestamp) continue;
        const series = r.indicators?.adjclose?.[0]?.adjclose ?? r.indicators?.quote?.[0]?.close ?? [];
        const closes: MonthlyClose[] = [];
        r.timestamp.forEach((t, i) => {
          const c = series[i];
          if (typeof c === "number" && c > 0) closes.push({ month: new Date(t * 1000).toISOString().slice(0, 7), close: c });
        });
        const price = Number(r.meta?.regularMarketPrice);
        return { price: Number.isFinite(price) && price > 0 ? price : closes.at(-1)?.close ?? null, closes };
      } catch {
        // try next host
      }
    }
    return { price: null, closes: [] };
  });
}

/** SEC industry classification (SIC) for a company. */
export async function industryOf(cik: string) {
  return cached(`sic:${cik}`, 7 * DAY, async () => {
    const j = await secJson<{ sic?: string; sicDescription?: string }>(`https://data.sec.gov/submissions/CIK${cik}.json`);
    return { sic: j.sic ?? null, sicDescription: j.sicDescription ?? null };
  });
}

/** CIKs of companies filing under the same SIC code (EDGAR company browse, Atom output). */
export async function companiesInIndustry(sic: string): Promise<string[]> {
  return cached(`sicco:${sic}`, 7 * DAY, async () => {
    const xml = await secText(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&SIC=${encodeURIComponent(sic)}&type=10-K&dateb=&owner=include&count=100&output=atom`, "application/atom+xml", 7 * DAY);
    return parseIndustryAtom(xml);
  });
}

export function parseIndustryAtom(xml: string): string[] {
  const found = new Set<string>();
  for (const m of xml.matchAll(/<cik>\s*(\d{1,10})\s*<\/cik>/gi)) found.add(m[1].padStart(10, "0"));
  if (!found.size) for (const m of xml.matchAll(/CIK=(\d{1,10})/gi)) found.add(m[1].padStart(10, "0"));
  return [...found];
}

type FrameRow = { cik: number; entityName: string; val: number; end: string };

/** One XBRL concept for every filer in a period (SEC "frames" API). */
async function frame(tax: string, tag: string, unit: string, period: string): Promise<Map<string, FrameRow>> {
  return cached(`frame:${tax}:${tag}:${unit}:${period}`, DAY, async () => {
    try {
      const j = await secJson<{ data?: FrameRow[] }>(`https://data.sec.gov/api/xbrl/frames/${tax}/${tag}/${unit}/${period}.json`);
      return new Map((j.data ?? []).map((r) => [String(r.cik).padStart(10, "0"), r]));
    } catch {
      return new Map<string, FrameRow>();
    }
  });
}

async function revenueFrame(year: number) {
  const tags = REVENUE_TAGS;
  const maps = await Promise.all(tags.map((t) => frame("us-gaap", t, "USD", `CY${year}`)));
  const merged = new Map<string, number>();
  const rejected = new Set<string>();
  for (const m of maps) for (const [cik, r] of m) {
    if (!(r.val > 0) || !Number.isFinite(r.val) || rejected.has(cik)) continue;
    const prior = merged.get(cik);
    if (prior !== undefined && Math.max(prior,r.val)/Math.min(prior,r.val) > 1.05) {
      merged.delete(cik); rejected.add(cik); // Conflicting concepts must not be resolved by taking the largest.
    } else if (prior === undefined) merged.set(cik,r.val);
  }
  return merged;
}

// Related industries by 3-digit SIC group: competitors often file under a neighbouring code.
const FAMILIES: string[][] = [
  ["357", "365", "366", "367", "369", "481", "482", "489", "737"], // technology: hardware, devices, chips, telecom, software and internet
  ["283", "382", "384", "385", "801", "806", "807", "809", "873"], // health care: drugs, instruments, devices, providers, labs
  ["351", "352", "353", "354", "355", "356", "358", "359", "361", "362", "363", "364", "349"], // machinery and electrical equipment
  ["371", "372", "373", "374", "375", "379"], // vehicles and transport equipment
  ["281", "282", "284", "285", "286", "287", "289", "261", "262", "263", "265", "267", "301", "305", "306", "308", "321", "322", "323", "324", "326", "327", "329"], // chemicals and materials
  ["100", "101", "102", "103", "104", "109", "120", "122", "131", "138", "291", "299", "331", "332", "333", "334", "335", "336", "339", "461", "492"], // energy, mining and metals
  ["201", "202", "203", "204", "205", "206", "207", "208", "209", "211", "212", "213", "214", "284"], // food, beverage, tobacco, household products
  ["521", "523", "525", "526", "527", "531", "533", "539", "541", "551", "553", "554", "555", "556", "557", "559", "561", "562", "565", "566", "569", "570", "571", "572", "573", "581", "591", "594", "596", "599", "512", "514", "517"], // retail and distribution
  ["221", "222", "223", "225", "227", "229", "230", "231", "232", "233", "234", "235", "236", "238", "239", "302", "314", "391"], // apparel, footwear, jewelry
  ["271", "272", "273", "274", "275", "277", "278", "279", "483", "484", "781", "782", "783", "784", "791", "792", "794", "799", "701", "702", "703", "704"], // media, entertainment, leisure, lodging
  ["401", "411", "412", "413", "414", "415", "417", "421", "422", "423", "441", "442", "444", "448", "449", "451", "452", "458", "470", "472", "473", "478"], // transportation and logistics
  ["491", "492", "493", "494", "495", "496", "497"], // utilities
  ["602", "603", "606", "608", "609", "611", "614", "615", "616", "617", "619", "620", "621", "622", "623", "628"], // banks, lenders, brokers
  ["631", "632", "633", "635", "636", "637", "639", "641"], // insurance
  ["650", "651", "653", "655", "679"], // real estate
  ["731", "732", "733", "734", "735", "736", "738", "871", "872", "874", "820", "822", "824", "829"], // business and professional services, education
  ["152", "153", "154", "160", "161", "162", "170", "171", "172", "173", "174", "175", "176", "177", "178", "179", "242", "243", "244", "245", "249", "251", "252", "253", "254", "259"], // construction, homebuilding, wood and furniture
];

/** The 3-digit SIC groups related to a company's own code (its own group if none is listed). Pure; exported for tests. */
export function relatedPrefixes(sic: string): Set<string> {
  const p = sic.slice(0, 3);
  const out = new Set<string>([p]);
  for (const f of FAMILIES) if (f.includes(p)) f.forEach((x) => out.add(x));
  return out;
}

// ---------- assembly ----------

export type PeerRow = {
  symbol: string;
  name: string;
  revenueB: number;
  revenueGrowth3yPct: number | null;
  operatingMarginPct: number | null;
  evRevenue: number | null;
  beta: number | null;
  score?: number;
  similarityPct?: number | null;
  sharedTerms?: string[];
  sic?: string;
  industry?: string;
  /** R19: a weak match, admitted because no company passed the business-description test. */
  weak?: boolean;
};
export type ExcludedPeer = { symbol: string; name: string; reason: string; score?: number; similarityPct?: number | null };

export type MarketContext = {
  symbol: string;
  name: string | null;
  cik: string | null;
  sic: string | null;
  sicDescription: string | null;
  period: string;
  beta: { raw: number; adjusted: number; months: number } | null;
  peerSource: "industry" | "manual" | "none";
  peers: PeerRow[];
  excluded?: ExcludedPeer[];
  peerMethod?: string;
  summary: { evRevenue: Range; operatingMarginPct: Range; revenueGrowth3yPct: Range; beta: Range };
  segments: SegmentReport | null;
  riskFree?: RiskFree | null;
  /** R17: today's analyst consensus for this company (never for past dates). */
  estimates?: EstimatesResult | null;
  /** R18: the market-implied equity risk premium published by the valuation date. */
  erp?: ImpliedErp | null;
  /** R20: 12-month total return and the latest earnings reaction, recorded for the forward test's secondary tests. */
  signals?: PriceSignals | null;
  /** Extracted, dated passages from company filings; historical mode filters filings to the valuation cutoff. */
  filingResearch?: FilingResearch | null;
  notes: string[];
};

/** A failed SEC context request should not hide an independently loaded quote and company financials. */
export function unavailableMarketContext(symbol: string, reason: string): MarketContext {
  const empty = { p25: null, median: null, p75: null, count: 0 };
  return {
    symbol: symbol.toUpperCase(),
    name: null,
    cik: null,
    sic: null,
    sicDescription: null,
    period: "Unavailable",
    beta: null,
    peerSource: "none",
    peers: [],
    excluded: [],
    peerMethod: "No SEC-based peer comparison is available.",
    summary: { evRevenue: empty, operatingMarginPct: empty, revenueGrowth3yPct: empty, beta: empty },
    segments: null,
    riskFree: null,
    estimates: null,
    erp: null,
    signals: null,
    notes: [`SEC market context unavailable: ${reason}. Peer, industry, segment and beta evidence was omitted; the independently loaded quote and financial history are retained.`],
  };
}

/** SEC peer context can fail while independent market inputs remain usable for a clearly degraded valuation. */
export async function degradedMarketContext(symbol: string, reason: string, asOf: string | null = null): Promise<MarketContext> {
  const context = unavailableMarketContext(symbol, reason);
  const [own, spy, riskFree, erp] = await Promise.all([
    (asOf ? monthlyBefore(symbol, asOf).then((closes) => ({ price: null, closes })) : monthlyPrices(symbol)).catch(() => ({ price: null, closes: [] })),
    (asOf ? monthlyBefore(BENCHMARK, asOf).then((closes) => ({ price: null, closes })) : monthlyPrices(BENCHMARK)).catch(() => ({ price: null, closes: [] })),
    (asOf ? riskFreeRateOn(asOf) : riskFreeRate()).catch(() => null),
    asOf ? Promise.resolve(erpAsOf(asOf)) : currentImpliedErp().catch(() => null),
  ]);
  context.beta = computeBeta(own.closes, spy.closes);
  context.riskFree = riskFree;
  context.erp = erp;
  context.notes = [
    asOf
      ? `Historical SEC market context unavailable: ${reason}. Historical peer, estimate and segment evidence was omitted.`
      : `SEC market context unavailable: ${reason}. SEC industry, peer and segment evidence was omitted.`,
    ...(context.beta ? ["Beta uses unverified Yahoo monthly price history; it is not SEC filing data."] : ["Beta is unavailable because independent monthly price history could not be loaded."]),
    ...(riskFree ? [`Risk-free rate uses the Federal Reserve/Treasury series dated ${riskFree.asOf}.`] : ["Risk-free rate is unavailable from independent market sources."]),
    ...(erp ? [`Equity risk premium uses ${erp.source} data dated ${erp.asOf}.`] : ["Equity risk premium is unavailable from independent market sources."]),
  ];
  return context;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

/** Peer medians the model uses. R19: weak matches are shown for reference only, so they are left out here. Pure. */
export function peerSummary(peers: PeerRow[]) {
  const used = peers.filter((p) => !p.weak);
  return {
    evRevenue: used.length >= 3 ? weightedRange(used.map((p) => p.evRevenue), used.map((p) => p.score)) : range([]),
    operatingMarginPct: used.length >= 3 ? weightedRange(used.map((p) => p.operatingMarginPct), used.map((p) => p.score)) : range([]),
    revenueGrowth3yPct: used.length >= 3 ? weightedRange(used.map((p) => p.revenueGrowth3yPct), used.map((p) => p.score)) : range([]),
    beta: weightedRange(used.map((p) => p.beta), used.map((p) => p.score)),
  };
}

export async function buildMarketContext(symbol: string, manualPeers: string[] = [], maxPeers = 10, asOf: string | null = null): Promise<MarketContext> {
  const notes: string[] = [];
  const sym = symbol.toUpperCase();
  let scoreByCik = new Map<string, { score: number; similarityPct: number | null; shared: string[]; sic: string; weak?: boolean }>();
  const company = await lookupCik(sym);
  const estimatesP: Promise<EstimatesResult> = asOf
    ? Promise.resolve({ available: false, reason: "Consensus estimates are not kept for past dates; a historical valuation uses filings only." })
    : fetchEstimates(sym);
  const erpP: Promise<ImpliedErp | null> = asOf ? Promise.resolve(erpAsOf(asOf)) : currentImpliedErp();
  const [own, spy, segments, riskFree, filingResearch] = await Promise.all([
    asOf ? monthlyBefore(sym, asOf).then((closes) => ({ price: null, closes })).catch(() => ({ price: null, closes: [] })) : monthlyPrices(sym),
    asOf ? monthlyBefore(BENCHMARK, asOf).then((closes) => ({ price: null, closes })).catch(() => ({ price: null, closes: [] })) : monthlyPrices(BENCHMARK),
    company ? fetchSegments(company.cik, null, asOf).catch((e: unknown) => ({ source: null, segments: [], segmentRevenueB: 0, segmentOperatingIncomeB: null, notes: [`Segments unavailable: ${e instanceof Error ? e.message : "unknown error"}.`] })) : Promise.resolve(null),
    (asOf ? riskFreeRateOn(asOf) : riskFreeRate()).catch(() => null),
    company ? fetchFilingResearch(company.cik, asOf).catch(() => null) : Promise.resolve(null),
  ]);
  const beta = computeBeta(own.closes, spy.closes);
  if (!beta) notes.push("Not enough price history to estimate beta (needs 24+ months).");

  if (asOf) {
    const empty = range([]);
    notes.push("Historical peer figures and peer-based assumptions are withheld: the SEC frames used for peer metrics do not preserve a reliable filing-date vintage for every metric.");
    return {
      symbol: sym,
      name: company?.title ?? null,
      cik: company?.cik ?? null,
      sic: null,
      sicDescription: null,
      period: "Historical peer inputs withheld",
      beta: beta ? { raw: Math.round(beta.raw * 100) / 100, adjusted: Math.round(beta.adjusted * 100) / 100, months: beta.months } : null,
      peerSource: "none",
      peers: [],
      excluded: [],
      peerMethod: "Peer inputs are withheld in historical mode until each metric can be reconstructed from filings available on the valuation date.",
      summary: { evRevenue: empty, operatingMarginPct: empty, revenueGrowth3yPct: empty, beta: empty },
      segments,
      riskFree,
      estimates: await estimatesP,
      erp: await erpP,
      signals: null,
      filingResearch,
      notes,
    };
  }

  let sic: string | null = null;
  let sicDescription: string | null = null;
  if (company) {
    try {
      ({ sic, sicDescription } = await industryOf(company.cik));
    } catch {
      notes.push("Industry classification unavailable from SEC.");
    }
  }

  // Latest full calendar year with data.
  // Historical mode: the last calendar year whose annual reports were out by the as-of date (filed by about March).
  let year = asOf ? Number(asOf.slice(0, 4)) - (Number(asOf.slice(5, 7)) >= 4 ? 1 : 2) : new Date().getUTCFullYear() - 1;
  let rev = await revenueFrame(year);
  if (rev.size === 0) {
    year -= 1;
    rev = await revenueFrame(year);
  }
  const period = `CY${year}`;
  // Each figure has fallbacks, because many companies tag it differently, and companies whose fiscal year is far from
  // the calendar year can be missing from one calendar frame: for them the previous calendar year is used, with all
  // of that company's figures taken from the same year.
  const prevPeriod = `CY${year - 1}`;
  const firstOf = (...maps: Map<string, FrameRow>[]) => { const out = new Map<string, FrameRow>(); for (const m of maps) for (const [k, v] of m) if (!out.has(k)) out.set(k, v); return out; };
  const [revCurRaw, revPrev, rev3Cur, rev3Prev, opCur, opPrev, ltdA, ltdB, ltdPrevA, cashA, cashB, cashPrevA, shDilCur, shBasCur, shDei, shDilPrev, shBasPrev] = await Promise.all([
    Promise.resolve(rev), revenueFrame(year - 1), revenueFrame(year - 3), revenueFrame(year - 4),
    frame("us-gaap", "OperatingIncomeLoss", "USD", period), frame("us-gaap", "OperatingIncomeLoss", "USD", prevPeriod),
    frame("us-gaap", "LongTermDebt", "USD", `${period}Q4I`), frame("us-gaap", "LongTermDebtNoncurrent", "USD", `${period}Q4I`), frame("us-gaap", "LongTermDebt", "USD", `${prevPeriod}Q4I`),
    frame("us-gaap", "CashAndCashEquivalentsAtCarryingValue", "USD", `${period}Q4I`), frame("us-gaap", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "USD", `${period}Q4I`), frame("us-gaap", "CashAndCashEquivalentsAtCarryingValue", "USD", `${prevPeriod}Q4I`),
    frame("us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding", "shares", period), frame("us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic", "shares", period),
    frame("dei", "EntityCommonStockSharesOutstanding", "shares", `${period}Q4I`),
    frame("us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding", "shares", prevPeriod), frame("us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic", "shares", prevPeriod),
  ]);
  // Companies missing from this year's revenue frame take every figure from the previous year.
  const usePrev = new Set([...revPrev.keys()].filter((k) => !revCurRaw.has(k)));
  for (const k of usePrev) rev.set(k, revPrev.get(k)!);
  const pickYear = (cur: Map<string, FrameRow>, prev: Map<string, FrameRow>) => { const out = new Map(cur); for (const k of usePrev) { const v = prev.get(k); if (v) out.set(k, v); else out.delete(k); } return out; };
  const rev3 = new Map(rev3Cur); for (const k of usePrev) { const v = rev3Prev.get(k); if (v !== undefined) rev3.set(k, v); else rev3.delete(k); }
  const opInc = pickYear(opCur, opPrev);
  const ltd = pickYear(firstOf(ltdA, ltdB), ltdPrevA);
  const cash = pickYear(firstOf(cashA, cashB), cashPrevA);
  const shares = pickYear(firstOf(shDilCur, shBasCur, shDei), firstOf(shDilPrev, shBasPrev));
  if (usePrev.size) notes.push(`${usePrev.size} companies have no calendar ${year} figures in SEC data (often because their fiscal year ends far from December); calendar ${year - 1} figures are used for them.`);

  const byCik = await tickersByCik();
  let candidates: { cik: string; ticker: string; title: string }[] = [];
  let peerSource: MarketContext["peerSource"] = "none";
  const excluded: ExcludedPeer[] = [];
  let peerMethod = "";
  const ownCik = company?.cik;
  const growth3 = (cik: string) => { const a = rev3.get(cik), b = rev.get(cik); return a && b && a > 0 ? (Math.pow(b / a, 1 / 3) - 1) * 100 : null; };
  const marginOf = (cik: string) => { const r = rev.get(cik), o = opInc.get(cik)?.val; return r && r > 0 && o !== undefined ? (o / r) * 100 : null; };
  const toCandidate = (cik: string, sicCode: string, text: string | null): Candidate => ({
    cik, ticker: byCik.get(cik)!.ticker, title: byCik.get(cik)!.title, sic: sicCode, revenue: rev.get(cik)!, marginPct: marginOf(cik), growthPct: growth3(cik), text,
  });
  const ownFacts = { sic, revenue: ownCik ? rev.get(ownCik) ?? null : null, marginPct: ownCik ? marginOf(ownCik) : null, growthPct: ownCik ? growth3(ownCik) : null };

  let ownRevenueVerified = false;
  if (ownCik && ownFacts.revenue) {
    try {
      const facts = await secJson<CompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${ownCik}.json`, 7 * DAY);
      ownRevenueVerified = corroborateRevenue(ownFacts.revenue, facts, usePrev.has(ownCik) ? year - 1 : year, asOf).ok;
    } catch { /* No automatic peer selection without corroborated company size. */ }
  }
  if (!ownRevenueVerified) notes.push('Automatic peer matching disabled: subject-company annual revenue could not be corroborated.');

  if (manualPeers.length) {
    peerSource = "manual";
    const picked: { cik: string; ticker: string }[] = [];
    for (const t of manualPeers.slice(0, 20)) {
      const c = await lookupCik(t);
      if (c && c.cik !== ownCik) picked.push({ cik: c.cik, ticker: t.toUpperCase() });
      else if (!c) notes.push(`${t.toUpperCase()} not found in SEC data.`);
    }
    const withData = picked.filter((c) => rev.has(c.cik) && byCik.has(c.cik));
    for (const c of picked.filter((x) => !withData.includes(x))) excluded.push({ symbol: c.ticker, name: "", reason: `No ${period} revenue in SEC data` });
    const [ownText, texts] = await Promise.all([ownCik ? businessText(ownCik, asOf) : Promise.resolve(null), mapLimit(withData, 4, (c) => businessText(c.cik, asOf))]);
    const scored = scoreCandidates({ ...ownFacts, text: ownText }, withData.map((c, i) => toCandidate(c.cik, "", texts[i])), 20, true);
    candidates = scored.map((x) => ({ cik: x.cik, ticker: x.ticker, title: x.title }));
    scoreByCik = new Map(scored.map((x) => [x.cik, x]));
    peerMethod = "Peers you chose, with how closely each one's business description matches this company's.";
  } else if (sic && ownRevenueVerified) {
    try {
      // Candidates: the same industry code, plus neighbouring codes in the same industry group.
      const codes = /^\d{4}$/.test(sic) ? [sic, ...Array.from({ length: 10 }, (_, d) => sic.slice(0, 3) + d).filter((c) => c !== sic)] : [sic];
      const lists = await mapLimit(codes, 3, (code) => companiesInIndustry(code).catch(() => [] as string[]));
      const sicOf = new Map<string, string>();
      codes.forEach((code, i) => lists[i].forEach((c) => { if (!sicOf.has(c)) sicOf.set(c, code); }));
      const own = ownFacts.revenue;
      // Second source: companies of similar size in related industries (the closest competitors often
      // file under a different code, e.g. hardware vs software vs internet).
      const family = relatedPrefixes(sic);
      let crossCount = 0;
      if (own && own > 0) {
        const near = [...rev.entries()]
          .filter(([c, r]) => c !== ownCik && byCik.has(c) && !sicOf.has(c) && r > 0 && r / own >= 0.1 && r / own <= maxRatio(ownFacts))
          .sort((a, b) => Math.abs(Math.log(a[1] / own)) - Math.abs(Math.log(b[1] / own)))
          .slice(0, 120)
          .map(([c]) => c);
        const inds = await mapLimit(near, 4, (c) => industryOf(c).catch(() => ({ sic: null, sicDescription: null })));
        near.forEach((c, i) => {
          const code = inds[i].sic;
          if (code && family.has(code.slice(0, 3))) { sicOf.set(c, code); crossCount += 1; }
        });
      }
      // Thin pool (often the largest company in its industry, whose size-matched neighbours are other industries):
      // look further, down to 3% of its size and across 300 companies, before settling for few peers.
      const thin = () => [...sicOf.keys()].filter((c) => c !== ownCik && byCik.has(c) && rev.has(c)).length < 8;
      if (own && own > 0 && thin()) {
        const wider = [...rev.entries()]
          .filter(([c, r]) => c !== ownCik && byCik.has(c) && !sicOf.has(c) && r > 0 && r / own >= 0.03 && r / own <= maxRatio(ownFacts))
          .sort((a, b) => Math.abs(Math.log(a[1] / own)) - Math.abs(Math.log(b[1] / own)))
          .slice(0, 300)
          .map(([c]) => c);
        const inds = await mapLimit(wider, 4, (c) => industryOf(c).catch(() => ({ sic: null, sicDescription: null })));
        wider.forEach((c, i) => {
          const code = inds[i].sic;
          if (code && family.has(code.slice(0, 3))) { sicOf.set(c, code); crossCount += 1; }
        });
      }
      const pool = [...sicOf.keys()].filter((c) => c !== ownCik && byCik.has(c) && rev.has(c));
      // Closest in size first, preferring the exact code, then the same group, then related industries; read business descriptions for the top 25.
      const codeGap = (c: string) => (sicOf.get(c) === sic ? 0 : sicOf.get(c)!.slice(0, 3) === sic.slice(0, 3) ? 0.4 : 0.7);
      // A company still scaling up is compared with the larger firms it aims to become, so size above it counts less.
      const sizeGap = (c: string) => { if (!own || own <= 0) return 0; const lr = Math.log(rev.get(c)! / own); return lr > 0 && scalingUp(ownFacts) ? lr / 1.7 : Math.abs(lr); };
      const dist = (c: string) => sizeGap(c) + codeGap(c);
      pool.sort((a, b) => dist(a) - dist(b));
      const shortlist = pool.slice(0, 25);
      for (const c of pool.slice(25, 55)) excluded.push({ symbol: byCik.get(c)!.ticker, name: byCik.get(c)!.title, reason: "Further from this company's size and industry code" });
      const [ownText, texts] = await Promise.all([ownCik ? businessText(ownCik, asOf) : Promise.resolve(null), mapLimit(shortlist, 4, (c) => businessText(c, asOf))]);
      const scored = scoreCandidates({ ...ownFacts, text: ownText }, shortlist.map((c, i) => toCandidate(c, sicOf.get(c)!, texts[i])), maxPeers);
      const chosen = scored.filter((x) => x.selected);
       for (const x of scored.filter((y) => !y.selected)) excluded.unshift({
         symbol: x.ticker, name: x.title, reason: x.reason, score: x.score, similarityPct: x.similarityPct,
       });
      candidates = chosen.map((x) => ({ cik: x.cik, ticker: x.ticker, title: x.title }));
      scoreByCik = new Map(scored.map((x) => [x.cik, x]));
      peerSource = candidates.length ? "industry" : "none";
      if (chosen.some((x) => x.weak)) notes.push("No company's business description matched this one closely. The closest companies in the same industry group are shown as weak matches (marked) for reference only: they set no input, median or multiple. Choose peers by hand to use peers here.");
      const textual = !!ownText && texts.filter(Boolean).length >= 3;
       peerMethod = `Peer medians weight each company by its overall match score. ${pool.length} listed companies were considered: ${pool.length - crossCount} in industry codes ${sic.slice(0, 3)}x${crossCount ? ` and ${crossCount} of similar size in related industries` : ""}. The ${shortlist.length} closest in size and industry were compared on ${textual ? `annual-report business-description word overlap (half the score; at least ${Math.round(MIN_BUSINESS_SIMILARITY * 100)}% required), ` : ""}size, operating margin and growth${textual ? "" : " (business descriptions were unavailable, so the match is on financial profile only)"}; ${candidates.length} were kept. The overlap score is a text-similarity measure, not the probability that two businesses are true peers. Peer medians are withheld when fewer than three usable peers remain.`;
      if (!ownText) notes.push("This company's business description could not be read from its annual report, so peers are matched on financial profile only.");
    } catch (error) {
      notes.push(`Peer list unavailable: ${error instanceof Error ? error.message : "unknown error"}. Enter peer tickers instead.`);
    }
  }
  if (peerSource === "industry" && candidates.length < 3) notes.push("Few comparable listed companies were found; consider entering peers manually.");

  const peers = (await mapLimit(candidates, 4, async (c): Promise<PeerRow | null> => {
    const r = rev.get(c.cik);
    if (!r || r <= 0) return null;
    try {
      const facts = await secJson<CompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${c.cik}.json`, 7 * DAY);
      const check = corroborateRevenue(r, facts, usePrev.has(c.cik) ? year - 1 : year, asOf);
      if (!check.ok) { excluded.unshift({ symbol:c.ticker, name:c.title, reason:check.reason }); return null; }
    } catch {
      excluded.unshift({ symbol:c.ticker, name:c.title, reason:'Company-facts revenue verification unavailable; peer excluded' }); return null;
    }
    const px = asOf
      ? { price: await priceOn(c.ticker, asOf).then((x) => x.close).catch(() => null), closes: await monthlyBefore(c.ticker, asOf).catch(() => []) }
      : await monthlyPrices(c.ticker);
    const sh = shares.get(c.cik)?.val;
    const ev = px.price && sh ? px.price * sh + (ltd.get(c.cik)?.val ?? 0) - (cash.get(c.cik)?.val ?? 0) : null;
    const r3 = rev3.get(c.cik);
    const oi = opInc.get(c.cik)?.val;
    const b = computeBeta(px.closes, spy.closes);
    const ind = peerSource === "industry" ? await industryOf(c.cik).catch(() => null) : null;
    return {
      symbol: c.ticker,
      name: c.title,
      revenueB: Math.round((r / 1e9) * 1000) / 1000,
      revenueGrowth3yPct: r3 && r3 > 0 ? Math.round((Math.pow(r / r3, 1 / 3) - 1) * 1000) / 10 : null,
      operatingMarginPct: oi !== undefined ? Math.round((oi / r) * 1000) / 10 : null,
      evRevenue: ev !== null && ev > 0 ? Math.round((ev / r) * 100) / 100 : null,
      beta: b ? Math.round(b.adjusted * 100) / 100 : null,
      score: scoreByCik.get(c.cik)?.score,
      similarityPct: scoreByCik.get(c.cik)?.similarityPct ?? null,
      sharedTerms: scoreByCik.get(c.cik)?.shared ?? [],
      weak: scoreByCik.get(c.cik)?.weak ?? false,
      sic: scoreByCik.get(c.cik)?.sic || undefined,
      industry: ind?.sicDescription ?? undefined,
    };
  })).filter((p): p is PeerRow => p !== null);

  notes.push(`${peers.length} peers remain after annual USD revenue verification. This is a same-provider consistency check, not an independent filing audit.`);
  if (peerSource !== "none" && !peers.length) notes.push(`No peer data found for ${period}.`);
  notes.push(asOf ? `Historical mode: peer figures are calendar ${year} values and multiples use prices on ${asOf}.` : `Peer figures are calendar ${year} values from SEC filings; multiples use current prices.`);

  if (!company) notes.unshift(`${sym} was not found in the SEC company list.`);
  return {
    symbol: sym,
    name: company?.title ?? null,
    cik: company?.cik ?? null,
    sic,
    sicDescription,
    period,
    beta: beta ? { raw: Math.round(beta.raw * 100) / 100, adjusted: Math.round(beta.adjusted * 100) / 100, months: beta.months } : null,
    peerSource,
    peers,
    excluded: excluded.slice(0, 40),
    peerMethod,
    summary: peerSummary(peers),
    segments,
    riskFree,
    estimates: await estimatesP,
    erp: await erpP,
    // R20: recorded-only price signals, requested last, after every price the valuation uses (company, benchmark and
    // peers), so the extra request never competes with them. Failures give null and change nothing.
    signals: await fetchPriceSignals(sym, company?.cik ?? null, asOf),
    filingResearch,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Version 5.19: added exactly as written by the owner on 17 Oct 2026. Nothing calls it. The dashboard's cash-flow
// model has applied the same per-year formula since v5.16 (runDcf: each forecast year's cost of equity on that
// year's Treasury yield, after-tax cost of debt held constant), using the curve this module returns in riskFree.

interface WACCParams {
  yieldCurve: number[]; // e.g., [0.05, 0.048, 0.045, 0.042, 0.04] (Years 1 through 5)
  beta: number;
  equityRiskPremium: number;
  costOfDebt: number;
  taxRate: number;
  equityWeight: number;
  debtWeight: number;
}

export const calculateDynamicWACC = (params: WACCParams): number[] => {
  const { 
    yieldCurve, 
    beta, 
    equityRiskPremium, 
    costOfDebt, 
    taxRate, 
    equityWeight, 
    debtWeight 
  } = params;

  // Calculate the after-tax cost of debt (assumed constant or can be made an array)
  const afterTaxCostOfDebt = costOfDebt * (1 - taxRate);

  // Map over the yield curve to create a specific WACC for each year of the forecast
  return yieldCurve.map((riskFreeRateYearN) => {
    // CAPM: Ke = Rf + Beta * ERP
    const costOfEquity = riskFreeRateYearN + (beta * equityRiskPremium);
    
    // WACC = (E/V * Ke) + (D/V * Kd)
    const waccYearN = (equityWeight * costOfEquity) + (debtWeight * afterTaxCostOfDebt);
    
    return waccYearN;
  });
};
