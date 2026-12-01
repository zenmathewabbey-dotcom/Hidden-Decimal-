// SEC EDGAR fundamentals: free, official, no API key.
// Docs: https://www.sec.gov/search-filings/edgar-application-programming-interfaces
// SEC requires a descriptive User-Agent with contact info (set SEC_USER_AGENT in .env.local).

export type Fact = {
  start?: string; end: string; val: number;
  accn: string; form: string; filed: string; fy?: number; fp?: string;
};

export type Sourced = {
  value: number;            // in native units (USD, shares)
  tag: string;              // XBRL concept(s) used
  periodEnd: string;        // as-of date of the figure
  periodStart?: string;
  form: string;             // 10-K / 10-Q / 20-F ...
  filed: string;
  accn: string;
  method?: string;          // e.g. "TTM (FY + YTD − prior YTD)"
  unit: string;
};

export type Fundamentals = {
  cik: string;
  entityName: string;
  revenue: Sourced | null;
  shares: Sourced | null;
  cash: Sourced | null;
  debt: Sourced | null;
  warnings: string[];
};

export type CrwvDebtBreakdown = { recourseDebtB: number; nonRecourseDebtB: number; grossDebtB: number };

type Units = Record<string, Fact[]>;
type Taxonomy = Record<string, { label?: string; units: Units }>;
export type CompanyFacts = { cik: number; entityName: string; facts: Record<string, Taxonomy> };

export function unverifiedListedShareBasis(cf: CompanyFacts): boolean {
  // Conservative coverage boundary, not an ADR detector: foreign ordinary listings
  // are also withheld until an effective-dated listed/ordinary-share mapping exists.
  return Object.values(cf.facts ?? {}).some(tax => Object.values(tax).some(concept =>
    Object.values(concept.units ?? {}).some(facts => facts.some(f => /^(20-F|40-F|6-K)(\/A)?$/.test(f.form)))));
}


const DAY = 86400000;
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const REPORT_FORMS = /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/;

export function ua() {
  const userAgent = process.env.SEC_USER_AGENT?.trim();
  if (!userAgent) {
    throw new Error("SEC_USER_AGENT must identify the app and provide a real contact email before making SEC requests.");
  }
  return userAgent;
}

// ---------- network ----------
// SEC asks automated clients to stay well below 10 requests/second.  Quote, peers,
// segments and market-context used to hit EDGAR concurrently, which made a single
// ticker lookup vulnerable to HTTP 429.  All SEC traffic now goes through one
// throttled/retrying client with a stale-cache fallback.

const SEC_MIN_GAP_MS = Number(process.env.SEC_MIN_GAP_MS || 500); // 2 req/sec by default
const SEC_MAX_RETRIES = Number(process.env.SEC_MAX_RETRIES || 5);
const SEC_CACHE_TTL_MS = Number(process.env.SEC_CACHE_TTL_MS || 6 * 60 * 60 * 1000);
const SEC_403_COOLDOWN_MS = Number(process.env.SEC_403_COOLDOWN_MS || 60_000);
// The cache is bounded: company-facts files and annual reports are several megabytes each, and an unbounded cache
// can fill the server's memory during long backtests (the process then stops responding). Least-recently-used
// entries are dropped beyond SEC_CACHE_MAX_MB (default 200).
const configuredCacheMb = Number(process.env.SEC_CACHE_MAX_MB ?? 200);
const SEC_CACHE_MAX_BYTES = (Number.isFinite(configuredCacheMb) && configuredCacheMb > 0 ? Math.min(configuredCacheMb, 4096) : 200) * 1024 * 1024;
const secCache = new Map<string, { at: number; value: unknown; size: number }>();
let secCacheBytes = 0;
function cacheGet(key: string) {
  const hit = secCache.get(key);
  if (hit) { secCache.delete(key); secCache.set(key, hit); }
  return hit;
}
function cacheSet(key: string, value: unknown, size: number) {
  const old = secCache.get(key);
  if (old) { secCacheBytes -= old.size; secCache.delete(key); }
  // Parsed JSON takes several times its text size in memory.
  const weight = typeof value === "string" ? size * 2 : size * 4;
  if (weight > SEC_CACHE_MAX_BYTES / 4) return; // too large to keep
  secCache.set(key, { at: Date.now(), value, size: weight });
  secCacheBytes += weight;
  for (const [k, v] of secCache) {
    if (secCacheBytes <= SEC_CACHE_MAX_BYTES) break;
    secCache.delete(k);
    secCacheBytes -= v.size;
  }
}
if (!process.env.SEC_USER_AGENT?.trim()) {
  console.warn("SEC_USER_AGENT is not set. The SEC asks automated tools to identify themselves with a real name and email (for example \"Jane Doe jane@company.com\"); requests with a generic identity can be blocked.");
}
const secInflight = new Map<string, Promise<unknown>>();
let secChain: Promise<void> = Promise.resolve();
let secLastStartedAt = 0;
let secBlockedUntil = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function secSlot() {
  const previous = secChain;
  let release!: () => void;
  secChain = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  const wait = Math.max(0, SEC_MIN_GAP_MS - (Date.now() - secLastStartedAt));
  if (wait) await sleep(wait);
  secLastStartedAt = Date.now();
  release();
}

function retryDelay(res: Response | null, attempt: number) {
  const raw = res?.headers.get("retry-after");
  const retryAfter = raw ? Number(raw) : Number.NaN;
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(15_000, retryAfter * 1000);
  return Math.min(8_000, 400 * 2 ** attempt + attempt * 113);
}

export function shouldRetrySecStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function secFetch(url: string, accept: string, ttlMs = SEC_CACHE_TTL_MS): Promise<Response> {
  const cacheKey = `${accept}|${url}`;
  const hit = cacheGet(cacheKey);
  if (hit && Date.now() - hit.at < ttlMs) {
    const body = typeof hit.value === "string" ? hit.value : JSON.stringify(hit.value);
    return new Response(body, { status: 200, headers: { "content-type": accept } });
  }
  const blockedForMs = secBlockedUntil - Date.now();
  if (blockedForMs > 0) {
    throw new Error(`SEC access cooldown after HTTP 403; retry in ${Math.ceil(blockedForMs / 1000)} seconds`);
  }

  let lastError: unknown = null;
  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt <= SEC_MAX_RETRIES; attempt += 1) {
    try {
      await secSlot();
      const res = await fetch(url, { headers: { "User-Agent": ua(), Accept: accept }, cache: "no-store" });
      lastResponse = res;
      if (res.ok) return res;
      if (res.status === 403) {
        const retryAfterSeconds = Number(res.headers.get("retry-after"));
        const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
          ? Math.min(15 * 60_000, retryAfterSeconds * 1000)
          : 0;
        secBlockedUntil = Date.now() + Math.max(SEC_403_COOLDOWN_MS, retryAfterMs);
        break;
      }
      if (!shouldRetrySecStatus(res.status) || attempt === SEC_MAX_RETRIES) break;
      await sleep(retryDelay(res, attempt));
    } catch (error) {
      lastError = error;
      if (attempt === SEC_MAX_RETRIES) break;
      await sleep(retryDelay(null, attempt));
    }
  }

  // Expired data must not be re-stamped as fresh by secJson/secText. Reject it
  // until a successful refresh; callers preserve identity and surface unavailability.
  if (hit) throw new Error(`SEC cache expired and refresh failed for ${url}; stale financial data withheld`);
  if (lastResponse) throw new Error(`SEC request failed (${lastResponse.status}) for ${url}`);
  throw new Error(`SEC request failed for ${url}: ${lastError instanceof Error ? lastError.message : "network error"}`);
}

export async function secJson<T>(url: string, ttlMs = SEC_CACHE_TTL_MS): Promise<T> {
  const key = `application/json|${url}`;
  const hit = cacheGet(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const active = secInflight.get(key);
  if (active) return active as Promise<T>;
  const load = (async () => {
    const res = await secFetch(url, "application/json", ttlMs);
    const text = await res.text();
    const value = JSON.parse(text) as T;
    cacheSet(key, value, Buffer.byteLength(text, 'utf8'));
    return value;
  })();
  secInflight.set(key, load);
  try { return await load; } finally { secInflight.delete(key); }
}

export async function secResponse(url: string, accept = "application/json", ttlMs = SEC_CACHE_TTL_MS): Promise<Response> {
  return secFetch(url, accept, ttlMs);
}

export async function secText(url: string, accept = "text/html", ttlMs = SEC_CACHE_TTL_MS): Promise<string> {
  const key = `${accept}|${url}`;
  const hit = cacheGet(key);
  if (hit && Date.now() - hit.at < ttlMs) return String(hit.value);
  const active = secInflight.get(key);
  if (active) return active as Promise<string>;
  const load = (async () => {
    const res = await secFetch(url, accept, ttlMs);
    const value = await res.text();
    cacheSet(key, value, Buffer.byteLength(value, 'utf8'));
    return value;
  })();
  secInflight.set(key, load);
  try { return await load; } finally { secInflight.delete(key); }
}

let tickerMap: Map<string, { cik: string; title: string }> | null = null;
let tickerMapAt = 0;

export async function lookupCik(symbol: string) {
  if (!tickerMap || Date.now() - tickerMapAt > DAY) {
    const raw = await secJson<Record<string, { cik_str: number; ticker: string; title: string }>>(
      "https://www.sec.gov/files/company_tickers.json",
      DAY,
    );
    tickerMap = new Map();
    for (const r of Object.values(raw)) {
      tickerMap.set(r.ticker.toUpperCase(), { cik: String(r.cik_str).padStart(10, "0"), title: r.title });
    }
    tickerMapAt = Date.now();
  }
  const s = symbol.toUpperCase();
  return tickerMap.get(s) || tickerMap.get(s.replace(/\./g, "-")) || tickerMap.get(s.replace(/-/g, ".")) || null;
}

/** CIK (10-digit) → first listed ticker, from the same SEC ticker file. */
export async function tickersByCik() {
  await lookupCik("AAPL");
  const out = new Map<string, { ticker: string; title: string }>();
  for (const [ticker, v] of tickerMap ?? []) if (!out.has(v.cik)) out.set(v.cik, { ticker, title: v.title });
  return out;
}

export async function fetchCompanyFacts(cik: string): Promise<CompanyFacts> {
  return secJson<CompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, 6 * 60 * 60 * 1000);
}

export function parseCrwvDebtBreakdown(filing: string, periodEnd: string): CrwvDebtBreakdown | null {
  const consolidatedContexts = new Set<string>();
  for (const match of filing.matchAll(/<xbrli:context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:context>/gi)) {
    if (!match[2].includes(`<xbrli:instant>${periodEnd}</xbrli:instant>`)) continue;
    if (!/<xbrldi:explicitMember\b/i.test(match[2])) consolidatedContexts.add(match[1]);
  }
  const totals = { recourseDebtB: 0, nonRecourseDebtB: 0 };
  const seen = new Set<string>();
  let grossDebtB: number | null = null;
  for (const match of filing.matchAll(/<ix:nonfraction\b([^>]*)>([\s\S]*?)<\/ix:nonfraction\s*>/gi)) {
    const attrs = match[1];
    const context = attrs.match(/\bcontextref="([^"]+)"/i)?.[1];
    if (context && consolidatedContexts.has(context) && /\bname="us-gaap:DebtInstrumentCarryingAmount"/i.test(attrs)) {
      const raw = match[2].replace(/<[^>]*>/g, "").replace(/&[^;]+;/g, "").replace(/,/g, "").trim();
      const value = Number(raw) * 10 ** Number(attrs.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
      if (Number.isFinite(value) && value > 0) grossDebtB = value / 1e9;
    }
    const name = attrs.match(/\bname="crwv:(RecourseDebtCurrent|RecourseDebtNonCurrent|NonRecourseDebtCurrent|NonRecourseDebtNonCurrent)"/i)?.[1];
    if (!name || !context || !consolidatedContexts.has(context) || seen.has(`${name}:${context}`)) continue;
    const raw = match[2].replace(/<[^>]*>/g, "").replace(/&[^;]+;/g, "").replace(/,/g, "").trim();
    const value = Number(raw) * 10 ** Number(attrs.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
    if (!Number.isFinite(value) || value < 0) continue;
    totals[name.toLowerCase().startsWith("nonrecourse") ? "nonRecourseDebtB" : "recourseDebtB"] += value / 1e9;
    seen.add(`${name}:${context}`);
  }
  return seen.size === 4 && grossDebtB != null ? {
    recourseDebtB: Math.round(totals.recourseDebtB * 1000) / 1000,
    nonRecourseDebtB: Math.round(totals.nonRecourseDebtB * 1000) / 1000,
    grossDebtB: Math.round(grossDebtB * 1000) / 1000,
  } : null;
}

export async function fetchCrwvDebtBreakdown(cik: string, accession: string, periodEnd: string): Promise<CrwvDebtBreakdown | null> {
  if (cik !== "0001769628") return null;
  const submissions = await secJson<{
    filings?: { recent?: { accessionNumber?: string[]; primaryDocument?: string[] } };
  }>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
  const recent = submissions.filings?.recent;
  const index = recent?.accessionNumber?.indexOf(accession) ?? -1;
  const document = index >= 0 ? recent?.primaryDocument?.[index] : null;
  if (!document) return null;
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${document}`;
  return parseCrwvDebtBreakdown(await secText(url, "text/html"), periodEnd);
}

export function parseCoverPageSharesFromFiling(filing: string): { value: number; periodEnd: string } | null {
  const contexts = new Map<string, string>();
  for (const match of filing.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/gi)) {
    const date = match[2].match(/<(?:xbrli:)?instant\b[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/(?:xbrli:)?instant>/i)?.[1];
    if (date) contexts.set(match[1], date);
  }
  const byDate = new Map<string, number>();
  for (const match of filing.matchAll(/<ix:nonFraction\b[^>]*name="dei:EntityCommonStockSharesOutstanding"[^>]*>[\s\S]*?<\/ix:nonFraction>/gi)) {
    const openingTag = match[0].slice(0, match[0].indexOf(">") + 1);
    const contextRef = openingTag.match(/\bcontextRef="([^"]+)"/i)?.[1];
    const periodEnd = contextRef ? contexts.get(contextRef) : undefined;
    const rawValue = match[0].slice(match[0].indexOf(">") + 1).replace(/<[^>]*>/g, "").replace(/,/g, "").trim();
    const scale = Number(openingTag.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
    const sign = openingTag.match(/\bsign="(-)"/i)?.[1] === "-" ? -1 : 1;
    const value = sign * Number(rawValue) * 10 ** scale;
    if (!periodEnd || !Number.isFinite(value) || value <= 0) continue;
    byDate.set(periodEnd, (byDate.get(periodEnd) ?? 0) + value);
  }
  const periodEnd = [...byDate.keys()].sort().at(-1);
  return periodEnd ? { value: byDate.get(periodEnd)!, periodEnd } : null;
}

export async function fetchCoverPageSharesForAccession(cik: string, accession: string): Promise<Sourced | null> {
  const submissions = await secJson<{
    filings?: { recent?: { form?: string[]; filingDate?: string[]; accessionNumber?: string[]; primaryDocument?: string[] } };
  }>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
  const recent = submissions.filings?.recent;
  const filingIndex = recent?.accessionNumber?.indexOf(accession) ?? -1;
  if (!recent || filingIndex < 0) return null;
  const document = recent.primaryDocument?.[filingIndex];
  const filed = recent.filingDate?.[filingIndex];
  const form = recent.form?.[filingIndex];
  if (!document || !filed || !form) return null;
  const filing = await secText(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${document}`, "text/html", SEC_CACHE_TTL_MS);
  const parsed = parseCoverPageSharesFromFiling(filing);
  if (!parsed) return null;
  return { value: parsed.value, tag: "dei:EntityCommonStockSharesOutstanding", method: "Cover-page shares outstanding with inline XBRL scale applied", periodEnd: parsed.periodEnd, form, filed, accn: accession, unit: "shares" };
}

/** Parse SFM's custom-tagged finance obligations only when its filing explicitly confirms that no credit-facility
 *  debt was outstanding at that date. CompanyFacts omits issuer-specific tags, which otherwise made the quote route
 *  fall back to SFM's stale 2023 LongTermDebt fact. */
export function parseNoBorrowingFinanceObligations(filing: string, periodEnd: string): number | null {
  const date = new Date(`${periodEnd}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC", month: "long", day: "numeric", year: "numeric",
  });
  const plain = filing.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ");
  if (!new RegExp(`no outstanding debt under the Credit Agreement as of ${date.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(plain)) return null;
  const dates = new Map<string, string>();
  for (const context of filing.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/gi)) {
    if (/<(?:xbrldi:)?(?:explicitMember|typedMember)\b/i.test(context[2])) continue;
    const instant = context[2].match(/<(?:xbrli:)?instant\b[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/(?:xbrli:)?instant>/i)?.[1];
    if (instant) dates.set(context[1], instant);
  }
  const amounts = new Map<string, number>();
  for (const fact of filing.matchAll(/<ix:nonFraction\b[^>]*name="([^"]*FinanceLeaseLiability(?:AndFinanceObligations)?(?:Current|Noncurrent))"[^>]*>[\s\S]*?<\/ix:nonFraction>/gi)) {
    const opening = fact[0].slice(0, fact[0].indexOf(">") + 1);
    const context = opening.match(/\bcontextRef="([^"]+)"/i)?.[1];
    if (!context || dates.get(context) !== periodEnd) continue;
    const name = fact[1].toLowerCase().endsWith("current") && !fact[1].toLowerCase().endsWith("noncurrent") ? "current" : "noncurrent";
    const raw = fact[0].slice(fact[0].indexOf(">") + 1).replace(/<[^>]*>/g, "").replace(/&[^;]+;/g, "").replace(/,/g, "").trim();
    const value = Number(raw) * 10 ** Number(opening.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
    if (Number.isFinite(value) && value >= 0) amounts.set(name, Math.max(amounts.get(name) ?? 0, value));
  }
  return amounts.size ? [...amounts.values()].reduce((sum, value) => sum + value, 0) : null;
}

export async function fetchNoBorrowingFinanceObligations(cik: string, accession: string, periodEnd: string): Promise<Sourced | null> {
  const submissions = await secJson<{
    filings?: { recent?: { form?: string[]; filingDate?: string[]; accessionNumber?: string[]; primaryDocument?: string[] } };
  }>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
  const recent = submissions.filings?.recent;
  const index = recent?.accessionNumber?.indexOf(accession) ?? -1;
  const document = index >= 0 ? recent?.primaryDocument?.[index] : null;
  const form = index >= 0 ? recent?.form?.[index] : null;
  const filed = index >= 0 ? recent?.filingDate?.[index] : null;
  if (!document || !form || !filed) return null;
  const filing = await secText(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${document}`, "text/html", SEC_CACHE_TTL_MS);
  const value = parseNoBorrowingFinanceObligations(filing, periodEnd);
  return value == null ? null : {
    value,
    tag: "SEC inline XBRL finance lease and other finance obligations",
    periodEnd,
    form,
    filed,
    accn: accession,
    unit: "USD",
    method: "Current and noncurrent finance obligations from the latest filing; the same filing states no credit-facility debt was outstanding.",
  };
}

export function parseBerkshireEquivalentSharesFromFiling(filing: string, shareClass: "A" | "B"): { value: number; periodEnd: string } | null {
  const contexts = new Map<string, { className: "A" | "B"; date: string }>();
  for (const match of filing.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/gi)) {
    const body = match[2];
    const member = body.match(/<(?:xbrldi:)?explicitMember\b[^>]*>\s*([^<]+)\s*<\/(?:xbrldi:)?explicitMember>/i)?.[1]?.trim() ?? "";
    const date = body.match(/<(?:xbrli:)?instant\b[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/(?:xbrli:)?instant>/i)?.[1] ?? "";
    if (member === "us-gaap:CommonClassAMember" || member === "us-gaap:CommonClassBMember") {
      contexts.set(match[1], { className: member.endsWith("ClassAMember") ? "A" : "B", date });
    }
  }
  const counts: Partial<Record<"A" | "B", { value: number; date: string }>> = {};
  for (const match of filing.matchAll(/<ix:nonFraction\b[^>]*name="dei:EntityCommonStockSharesOutstanding"[^>]*>[\s\S]*?<\/ix:nonFraction>/gi)) {
    const openingTag = match[0].slice(0, match[0].indexOf(">") + 1);
    const contextRef = openingTag.match(/\bcontextRef="([^"]+)"/i)?.[1];
    const context = contextRef ? contexts.get(contextRef) : undefined;
    if (!context?.date) continue;
    const rawValue = match[0].slice(match[0].indexOf(">") + 1).replace(/<[^>]*>/g, "").replace(/,/g, "").trim();
    const scale = Number(openingTag.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
    const parsedValue = Number(rawValue) * 10 ** scale;
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) continue;
    if (!counts[context.className] || context.date > counts[context.className]!.date) counts[context.className] = { value: parsedValue, date: context.date };
  }
  const classA = counts.A;
  const classB = counts.B;
  if (!classA || !classB) return null;
  return {
    value: shareClass === "B" ? classB.value + classA.value * 1500 : classA.value + classB.value / 1500,
    periodEnd: [classA.date, classB.date].sort().at(-1)!,
  };
}

/** Berkshire reports class A and B shares as dimensioned facts, which companyfacts omits. */
export async function fetchBerkshireEquivalentShares(cik: string, shareClass: "A" | "B", asOf?: string | null): Promise<Sourced | null> {
  const submissions = await secJson<{
    filings?: { recent?: { form?: string[]; filingDate?: string[]; accessionNumber?: string[]; primaryDocument?: string[] } };
  }>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
  const recent = submissions.filings?.recent;
  if (!recent) return null;
  let filingIndex = -1;
  for (let i = 0; i < (recent.form?.length ?? 0); i += 1) {
    const form = recent.form?.[i];
    const filed = recent.filingDate?.[i];
    if ((form === "10-Q" || form === "10-K" || form === "10-Q/A" || form === "10-K/A") && (!asOf || (filed && filed <= asOf))) { filingIndex = i; break; }
  }
  if (filingIndex < 0) return null;
  const accession = recent.accessionNumber?.[filingIndex];
  const document = recent.primaryDocument?.[filingIndex];
  const filed = recent.filingDate?.[filingIndex];
  const form = recent.form?.[filingIndex];
  if (!accession || !document || !filed || !form) return null;
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${document}`;
  const filing = await secText(url, "text/html", SEC_CACHE_TTL_MS);
  const parsed = parseBerkshireEquivalentSharesFromFiling(filing, shareClass);
  if (!parsed) return null;
  return {
    value: parsed.value,
    tag: "dei:EntityCommonStockSharesOutstanding (Class A and B)",
    method: shareClass === "B" ? "Class B equivalents = Class B shares + 1,500 × Class A shares" : "Class A equivalents = Class A shares + Class B shares ÷ 1,500",
    periodEnd: parsed.periodEnd,
    form,
    filed,
    accn: accession,
    unit: "shares",
  };
}

// ---------- helpers ----------

function series(cf: CompanyFacts, tax: string, tag: string): { facts: Fact[]; unit: string } | null {
  const concept = cf.facts?.[tax]?.[tag];
  if (!concept?.units) return null;
  const unitKeys = Object.keys(concept.units);
  if (!unitKeys.length) return null;
  const unit = unitKeys.includes("USD") ? "USD" : unitKeys.includes("shares") ? "shares" : unitKeys[0];
  const facts = concept.units[unit].filter(f => Number.isFinite(f.val) && REPORT_FORMS.test(f.form));
  return facts.length ? { facts, unit } : null;
}

// Same period appears in many filings; keep the most recently filed value.
function dedupe(facts: Fact[]) {
  const m = new Map<string, Fact>();
  for (const f of facts) {
    const k = `${f.start || ""}|${f.end}`;
    const cur = m.get(k);
    if (!cur || f.filed > cur.filed) m.set(k, f);
  }
  return [...m.values()];
}

function src(f: Fact, tag: string, unit: string, extra: Partial<Sourced> = {}): Sourced {
  return { value: f.val, tag, periodEnd: f.end, periodStart: f.start, form: f.form, filed: f.filed, accn: f.accn, unit, ...extra };
}

/** Some filers put weighted-average shares in thousands while tagging them as shares.
 * Correct only the unmistakable 1,000× mismatch against the same filing's cover-page count. */
export function normalizeWeightedShares(value: number, coverPageShares: number): { value: number; scaled: boolean } {
  if (!Number.isFinite(value) || !Number.isFinite(coverPageShares) || value <= 0 || coverPageShares <= 0) return { value, scaled: false };
  const ratio = value / coverPageShares;
  const thousandScaledRatio = (value * 1000) / coverPageShares;
  return ratio < 0.01 && thousandScaledRatio >= 0.5 && thousandScaledRatio <= 2
    ? { value: value * 1000, scaled: true }
    : { value, scaled: false };
}

// ---------- revenue (trailing twelve months) ----------

export function ttmFromFacts(raw: Fact[], tag: string, unit: string, annualize = true): Sourced | null {
  const facts = dedupe(raw.filter(f => f.start));
  const dur = (f: Fact) => days(f.start!, f.end);
  const annuals = facts.filter(f => dur(f) >= 350 && dur(f) <= 380).sort((a, b) => a.end.localeCompare(b.end));
  const partials = facts.filter(f => dur(f) < 350);
  const fy = annuals.at(-1);

  if (fy) {
    // Year-to-date figures in the fiscal year after the last annual report.
    const ytd = partials
      .filter(f => f.end > fy.end && Math.abs(days(fy.end, f.start!) - 1) <= 10)
      .sort((a, b) => a.end.localeCompare(b.end))
      .at(-1);
    if (ytd) {
      const len = dur(ytd);
      const prior = partials.find(f =>
        Math.abs(dur(f) - len) <= 10 && Math.abs(days(f.end, ytd.end) - 365) <= 10);
      if (prior) {
        return src(ytd, tag, unit, {
          value: fy.val + ytd.val - prior.val,
          periodStart: prior.end,
          method: `TTM = FY ending ${fy.end} + YTD ${ytd.end} − prior YTD ${prior.end}`
        });
      }
    }
    return src(fy, tag, unit, { method: "Latest fiscal year" });
  }

  // No annual report yet (recent IPO): sum the last four ~quarterly periods if contiguous.
  const qs = partials.filter(f => dur(f) >= 80 && dur(f) <= 100).sort((a, b) => a.end.localeCompare(b.end));
  const last4 = qs.slice(-4);
  if (last4.length === 4 && days(last4[0].start!, last4[3].end) >= 350
      && days(last4[0].start!, last4[3].end) <= 380
      && last4.every((f, i) => i === 0 || days(last4[i - 1].end, f.start!) === 1)) {
    return src(last4[3], tag, unit, {
      value: last4.reduce((s, f) => s + f.val, 0),
      periodStart: last4[0].start,
      method: "TTM = sum of last 4 quarters"
    });
  }
  // Version 5.20: a recent listing with fewer than four quarters reported (Cerebras had only its first 10-Q). The
  // latest year-to-date period (or quarter) is annualized and marked as such; with no annual history the data grade
  // stays at C, so the value is indicative and gives no Buy or Sell.
  const latestEnd = partials.filter(f => dur(f) >= 80).map(f => f.end).sort().at(-1);
  const ytd = annualize && latestEnd ? partials.filter(f => f.end === latestEnd && dur(f) >= 80).sort((a, b) => dur(b) - dur(a))[0] : undefined;
  if (ytd) {
    const months = Math.min(11, Math.max(1, Math.round(dur(ytd) / 30.44)));
    return src(ytd, tag, unit, {
      value: (ytd.val * 12) / months,
      periodStart: ytd.start,
      method: `Annualized: ${months} months to ${ytd.end} x 12/${months} (no annual report yet)`
    });
  }
  return null;
}

// ---------- balance-sheet (instant) values ----------

function instants(cf: CompanyFacts, tax: string, tag: string) {
  const s = series(cf, tax, tag);
  if (!s) return null;
  const facts = dedupe(s.facts.filter(f => !f.start)).sort((a, b) => a.end.localeCompare(b.end));
  return facts.length ? { facts, unit: s.unit } : null;
}
function latest(cf: CompanyFacts, tax: string, tag: string) {
  const s = instants(cf, tax, tag);
  return s ? { fact: s.facts.at(-1)!, unit: s.unit } : null;
}
function at(cf: CompanyFacts, tax: string, tag: string, date: string) {
  const s = instants(cf, tax, tag);
  const f = s?.facts.find(x => x.end === date);
  return f ? { fact: f, unit: s!.unit } : null;
}

/** Version 5.20: borrowing tags used by filers that do not report a "long-term debt" total. In priority order. */
const NOTES_NONCURRENT = ["LongTermNotesPayable", "OtherLongTermDebtNoncurrent", "SecuredLongTermDebt", "SeniorLongTermNotes",
  "ConvertibleDebtNoncurrent", "ConvertibleNotesPayable", "LongTermLoansPayable", "LongTermLineOfCredit", "NotesPayable"];
const NOTES_CURRENT = ["LongTermNotesPayableCurrent", "NotesPayableCurrent", "ConvertibleNotesPayableCurrent", "LoansPayableCurrent", "DebtCurrent"];
/** Tags defined as including the current portion, so no current figure is added to them. */
const NOTES_TOTALS = ["ConvertibleNotesPayable", "NotesPayable"];

/** Version 5.20: equity-method stakes as the bridge counts them (profile.ts equityInvestmentsB): either tag, the latest
 *  figure within about 15 months of the balance-sheet date. */
function currentStakes(cf: CompanyFacts, bsDate: string): number {
  let best: Fact | null = null;
  for (const tag of ["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"]) {
    const s = instants(cf, "us-gaap", tag);
    const f = s?.facts.filter((x) => x.end <= bsDate && days(x.end, bsDate) <= 460).at(-1);
    if (f && (!best || f.end > best.end)) best = f;
  }
  return best ? Math.max(0, best.val) : 0;
}

// ---------- debt cross-check ----------

const ANNUAL_REPORT = /^(10-K|20-F|40-F|10-KT)(\/A)?$/;
/** Latest full-year value of a flow (income-statement) concept from annual reports, trying the tags in order. */
function latestAnnualFlow(cf: CompanyFacts, tags: string[]): Fact | null {
  let best: Fact | null = null;
  for (const tag of tags) {
    const s = series(cf, "us-gaap", tag);
    if (!s) continue;
    const annual = dedupe(s.facts.filter((f) => f.start && ANNUAL_REPORT.test(f.form) && days(f.start, f.end) >= 350 && days(f.start, f.end) <= 380))
      .sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    if (annual && (!best || annual.end > best.end)) best = annual;
  }
  return best;
}

/** The marker data quality looks for: debt that fails this check is unverified (grade C, so no Buy or Sell). */
export const DEBT_UNVERIFIED = "Debt is unverified";

/**
 * Interest expense is a check on the debt found. Reported interest with no debt at all, or interest that would mean
 * paying more than 25% a year on the debt found, says that part of the borrowings is tagged under other names (a
 * finance arm such as a car maker's lending business is a common case). Before this check the model valued such
 * companies with the debt it happened to find, or with $0. Interest under 0.2% of revenue is ignored. Pure.
 */
export function debtConsistencyWarning(debt: number | null | undefined, interest: number | null | undefined, revenue: number | null | undefined, debtAtStart?: number | null): string | null {
  if (!(interest != null && interest > 0) || !(revenue != null && revenue > 0) || interest < 0.002 * revenue) return null;
  // Interest is paid over the whole year; debt repaid during it still earned interest, so use the larger balance.
  const borrowed = Math.max(debt ?? 0, debtAtStart ?? 0);
  if (borrowed > 0 && !(debt != null && debt > 0)) return null;
  const bn = (v: number) => `$${(v / 1e9).toFixed(2)}bn`;
  if (!(debt != null && debt > 0)) return `${DEBT_UNVERIFIED}: interest expense of ${bn(interest)} was reported, but no debt was found under the standard tags. Check borrowings in the latest filing.`;
  const rate = interest / borrowed;
  if (rate > 0.25) return `${DEBT_UNVERIFIED}: interest expense of ${bn(interest)} implies a ${(rate * 100).toFixed(0)}% rate on the ${bn(borrowed)} of debt found, so part of the borrowings is probably tagged under other names (a finance arm, for example), or the interest includes interest paid on customer balances. Check total debt in the latest filing.`;
  return null;
}

// ---------- main extraction ----------

const REVENUE_TAGS: [string, string][] = [
  ["us-gaap", "RevenuesNetOfInterestExpense"],
  ["us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"],
  ["us-gaap", "Revenues"],
  ["us-gaap", "RevenueFromContractWithCustomerIncludingAssessedTax"],
  ["us-gaap", "SalesRevenueNet"],
  ["us-gaap", "RevenuesNetOfInterestExpense"],
  ["ifrs-full", "Revenue"]
];

export function extractFundamentals(cf: CompanyFacts): Fundamentals {
  const warnings: string[] = [];
  const cik = String(cf.cik).padStart(10, "0");

  // Revenue: evaluate each candidate concept, keep the one with the most recent data
  // (companies switch concepts over time, e.g. after ASC 606).
  let revenue: Sourced | null = null;
  // Version 5.20: annual-based figures first, from every tag; a quarterly figure is annualized only when no tag has
  // one, so a filer that moved its revenue to a new tag in a 10-Q keeps its reported year.
  for (const annualize of [false, true]) {
    for (const [tax, tag] of REVENUE_TAGS) {
      const s = series(cf, tax, tag);
      if (!s) continue;
      const r = ttmFromFacts(s.facts, `${tax}:${tag}`, s.unit, annualize);
      if (r && (!revenue || r.periodEnd > revenue.periodEnd)) revenue = r;
    }
    if (revenue) break;
  }
  // Banks' customer-contract revenue excludes much of net interest income.
  if (latest(cf, "us-gaap", "Deposits")) {
    const ni=series(cf,"us-gaap","InterestIncomeExpenseNet"), fees=series(cf,"us-gaap","NoninterestIncome");
    const a=ni?ttmFromFacts(ni.facts,"us-gaap:InterestIncomeExpenseNet",ni.unit,false):null;
    const b=fees?ttmFromFacts(fees.facts,"us-gaap:NoninterestIncome",fees.unit,false):null;
    if(a && b && a.unit===b.unit && a.periodEnd===b.periodEnd && a.periodStart===b.periodStart && (!revenue || a.periodEnd>=revenue.periodEnd) && revenue?.tag!=="us-gaap:RevenuesNetOfInterestExpense")
      revenue={...a,value:a.value+b.value,tag:"InterestIncomeExpenseNet + NoninterestIncome",filed:a.filed>b.filed?a.filed:b.filed,method:"Bank net interest income plus noninterest income; matching periods"};
  }
  const latestIncomeEnd = ["OperatingIncomeLoss", "NetIncomeLoss"]
    .flatMap((tag) => cf.facts?.["us-gaap"]?.[tag]?.units?.USD ?? [])
    .filter((fact) => fact.start && REPORT_FORMS.test(fact.form))
    .map((fact) => fact.end)
    .sort()
    .at(-1);
  if (revenue && latestIncomeEnd && days(revenue.periodEnd, latestIncomeEnd) > 365) {
    warnings.push(`Revenue data is stale: the latest revenue fact ends ${revenue.periodEnd}, while later income-statement facts extend to ${latestIncomeEnd}. No current revenue tag was found.`);
    revenue = null;
  }
  if (!revenue) warnings.push("Revenue not found in SEC XBRL data — enter it manually.");
  else if (/^Annualized/.test(revenue.method ?? "")) warnings.push(`Revenue is annualized from the latest quarterly report (${revenue.method!.replace(/^Annualized: /, "")}); the value is indicative until an annual report is filed.`);

  // Cash + short-term investments at the latest balance-sheet date.
  let cash: Sourced | null = null;
  const cashTags: [string, string][] = [
    ["us-gaap", "CashAndCashEquivalentsAtCarryingValue"],
    ["us-gaap", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    ["us-gaap", "Cash"],
    ["ifrs-full", "CashAndCashEquivalents"]
  ];
  let cashBest: { fact: Fact; unit: string; tax: string; tag: string } | null = null;
  for (const [tax, tag] of cashTags) {
    const l = latest(cf, tax, tag);
    if (l && (!cashBest || l.fact.end > cashBest.fact.end)) cashBest = { ...l, tax, tag };
  }
  const bsDate = cashBest?.fact.end;
  if (cashBest && bsDate) {
    const tax = cashBest.tax;
    const sti = tax === "us-gaap"
      ? (at(cf, tax, "ShortTermInvestments", bsDate) || at(cf, tax, "MarketableSecuritiesCurrent", bsDate)
        || at(cf, tax, "DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent", bsDate)
        || at(cf, tax, "AvailableForSaleSecuritiesCurrent", bsDate)
        || at(cf, tax, "AvailableForSaleSecuritiesDebtSecuritiesCurrent", bsDate))
      : at(cf, tax, "CurrentInvestments", bsDate);
    const tags = [`${tax}:${cashBest.tag}`];
    let val = cashBest.fact.val;
    if (sti) { val += sti.fact.val; tags.push("+ short-term investments"); }
    // Marketable securities held for longer than a year are as much a non-operating asset as short-term ones
    //. Leaving them out while counting all
    // debt understates the equity of cash-rich companies. Strategic stakes and other long-term investments are
    // not included here (equity-method stakes are added separately).
    const lti = tax === "us-gaap"
      ? (at(cf, tax, "MarketableSecuritiesNoncurrent", bsDate) || at(cf, tax, "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent", bsDate)
        || at(cf, tax, "HeldToMaturitySecuritiesNoncurrent", bsDate))
      : null;
    if (lti && lti.fact.val > 0) { val += lti.fact.val; tags.push("+ long-term marketable securities"); }
    else if (tax === "us-gaap") {
      // Version 5.20: filers that report one "long-term investments" line (IonQ: $0.84bn of securities). Stakes
      // accounted for by the equity method are added separately in the bridge, so they are taken out here.
      const lt = at(cf, tax, "LongTermInvestments", bsDate)?.fact.val ?? 0;
      const stakes = lt > 0 ? currentStakes(cf, bsDate) : 0;
      if (lt - stakes > 0) { val += lt - stakes; tags.push(stakes > 0 ? "+ long-term investments (less equity-method stakes)" : "+ long-term investments"); }
    }
    cash = src(cashBest.fact, tags.join(" "), cashBest.unit, { value: val });
  } else {
    warnings.push("Cash not found in SEC XBRL data — enter it manually.");
  }

  // Total debt, including operating lease liabilities, at a balance-sheet date.
  const debtAt = (date: string): { total: number | undefined; tag: string } => {
    const g = (tag: string, tax = "us-gaap") => at(cf, tax, tag, date)?.fact.val;
    let total: number | undefined; let tag = "";
    // DebtCurrent already includes short-term borrowings, so they are not added again when it is used.
    let currentIncludesShortTerm = false;
    // Prefer the combined debt-and-capital-lease concept when reported. Some issuers
    // also tag a narrower LongTermDebtNoncurrent fact; using that first can omit most
    // of the borrowings (as happened for Verizon).
    if (g("LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities") != null) {
      total=g("LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities")!;
      tag="LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities";
    } else if (g("LongTermDebtAndCapitalLeaseObligations") != null) {
      const current = g("LongTermDebtAndCapitalLeaseObligationsCurrent") ?? g("LongTermDebtCurrent") ?? g("DebtCurrent") ?? 0;
      total = g("LongTermDebtAndCapitalLeaseObligations")! + current;
      tag = `LongTermDebtAndCapitalLeaseObligations + current debt (${current ? "included" : "not reported"})`;
    } else if (g("LongTermDebt") != null) {
      // US-GAAP LongTermDebt includes current AND noncurrent long-term debt.
      // DebtCurrent is an overlapping aggregate, not an extra liability.
      total = g("LongTermDebt")!;
      tag = "LongTermDebt (current and noncurrent)";
    } else if (g("LongTermDebtNoncurrent") != null || g("LongTermDebtCurrent") != null) {
      const notesNc = g("LongTermDebtNoncurrent") == null ? NOTES_NONCURRENT.filter((t) => !NOTES_TOTALS.includes(t)).find((t) => g(t) != null) : undefined;
      if (g("LongTermDebtCurrent") == null && g("DebtCurrent") != null) currentIncludesShortTerm = true;
      total = (g("LongTermDebtNoncurrent") ?? (notesNc ? g(notesNc)! : 0)) + (g("LongTermDebtCurrent") ?? g("DebtCurrent") ?? 0);
      tag = `${notesNc ?? "LongTermDebtNoncurrent"} + current debt`;
    } else if (g("DebtInstrumentCarryingAmount") != null) {
      // DebtInstrumentCarryingAmount is the consolidated debt total for issuers whose
      // current/noncurrent LongTermDebt facts are only reported on dimensional rows.
      const financeLease = g("FinanceLeaseLiability") ??
        ((g("FinanceLeaseLiabilityNoncurrent") != null || g("FinanceLeaseLiabilityCurrent") != null)
          ? (g("FinanceLeaseLiabilityNoncurrent") || 0) + (g("FinanceLeaseLiabilityCurrent") || 0) : 0);
      total = g("DebtInstrumentCarryingAmount")! + financeLease;
      tag = financeLease > 0 ? "DebtInstrumentCarryingAmount + FinanceLeaseLiability" : "DebtInstrumentCarryingAmount";
    } else if (NOTES_NONCURRENT.some((t) => g(t) != null) || NOTES_CURRENT.some((t) => g(t) != null)) {
      // Version 5.20: borrowings tagged as notes or loans payable rather than "long-term debt" (Applied Digital
      // reports $6.3bn as LongTermNotesPayable + NotesPayableCurrent; only its leases were found before). One tag
      // from each list, so a footnote total and its components are not added twice. Finance leases are borrowings
      // too; they are added here, where they are not already inside a combined debt-and-lease figure.
      const nc = NOTES_NONCURRENT.find((t) => g(t) != null);
      // A tag that already includes its current portion (ConvertibleNotesPayable) takes no separate current figure.
      const cur = nc && NOTES_TOTALS.includes(nc) ? undefined : NOTES_CURRENT.find((t) => g(t) != null);
      if (cur === "DebtCurrent") currentIncludesShortTerm = true;
      const finLease = g("FinanceLeaseLiabilityNoncurrent") != null || g("FinanceLeaseLiabilityCurrent") != null
        ? (g("FinanceLeaseLiabilityNoncurrent") || 0) + (g("FinanceLeaseLiabilityCurrent") || 0) : g("FinanceLeaseLiability");
      total = (nc ? g(nc)! : 0) + (cur ? g(cur)! : 0) + (finLease && finLease > 0 ? finLease : 0);
      tag = [nc, cur, finLease && finLease > 0 ? "FinanceLeaseLiability" : null].filter(Boolean).join(" + ");
    } else if (g("NoncurrentBorrowings", "ifrs-full") != null || g("CurrentBorrowings", "ifrs-full") != null) {
      total = (g("NoncurrentBorrowings", "ifrs-full") || 0) + (g("CurrentBorrowings", "ifrs-full") || 0);
      tag = "ifrs-full:NoncurrentBorrowings + CurrentBorrowings";
    }
    const st = currentIncludesShortTerm ? undefined : g("ShortTermBorrowings") ?? ((g("CommercialPaper") != null || g("ShortTermBankLoansAndNotesPayable") != null) ? (g("CommercialPaper") ?? 0) + (g("ShortTermBankLoansAndNotesPayable") ?? 0) : undefined);
    if (st != null) { total = (total || 0) + st; tag += (tag ? " + " : "") + "ShortTermBorrowings/CommercialPaper"; }
    // Separate finance-lease obligations are borrowings unless already inside the selected total.
    if(total != null && !/CapitalLease|FinanceLease/.test(tag)) {
      const fl=g("FinanceLeaseLiability") ?? ((g("FinanceLeaseLiabilityCurrent")??0)+(g("FinanceLeaseLiabilityNoncurrent")??0));
      if(fl>0){total+=fl;tag+=" + FinanceLeaseLiability";}
    }
    // Operating lease rent remains in operating expenses and operating income, so do not also capitalize
    // operating lease liabilities into debt. Finance leases remain included with borrowings above.
    const lease = g("OperatingLeaseLiability") ?? ((g("OperatingLeaseLiabilityNoncurrent") != null || g("OperatingLeaseLiabilityCurrent") != null) ? (g("OperatingLeaseLiabilityNoncurrent") || 0) + (g("OperatingLeaseLiabilityCurrent") || 0) : undefined);
    if (lease != null && lease > 0) tag += " (operating leases excluded; rent remains in operating expenses)";
    const notesNeedReconciliation = (g("NotesPayable") != null || g("SecuredDebt") != null)
      && (total == null || !tag || tag.startsWith("ShortTermBorrowings")
        // A NotesPayable aggregate cannot be assumed to include a separately reported secured-debt balance.
        || (tag.includes("NotesPayable") && g("SecuredDebt") != null));
    if (notesNeedReconciliation) {
      return {total:undefined,tag:"incomplete: notes/secured debt require original-filing reconciliation"};
    }
    return { total, tag };
  };
  let debt: Sourced | null = null;
  if (bsDate) {
    const f0 = cashBest!.fact;
    const { total, tag } = debtAt(bsDate);
    if (total != null) {
      debt = src(f0, tag, "USD", { value: total });
    } else if(tag.startsWith("incomplete:")) {
      warnings.push(`${DEBT_UNVERIFIED}: ${tag}. No partial debt total is supplied.`);
    } else {
      // Fall back to the latest LongTermDebt from any date (some filers tag it only annually).
      const l = latest(cf, "us-gaap", "LongTermDebt");
      if (l) {
        debt = src(l.fact, "LongTermDebt", l.unit);
        warnings.push(`Debt taken from ${l.fact.end}, not the latest balance-sheet date (${bsDate}).`);
      } else {
        debt = src(f0, "none found", "USD", { value: 0 });
        warnings.push("No debt concepts found — assumed $0. Verify in the latest filing.");
      }
    }
  }

  // Start with the latest reported-period diluted average. The quote route replaces it with
  // a cover-page point-in-time count from the latest balance-sheet filing when available.
  let shares: Sourced | null = null;
  const wad = series(cf, "us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding");
  if (wad) {
    const ds = dedupe(wad.facts.filter(f => f.start)).sort((a, b) =>
      a.end.localeCompare(b.end) || days(b.start!, b.end) - days(a.start!, a.end));
    const lastEnd = ds.at(-1)?.end;
    const pick = ds.filter(f => f.end === lastEnd).sort((a, b) => days(a.start!, a.end) - days(b.start!, b.end))[0];
    if (pick) shares = src(pick, "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", "shares",
      { method: "Weighted-average diluted, latest reported period" });
  }
  const common=latest(cf,"us-gaap","CommonStockSharesOutstanding");
  if(common && bsDate && Math.abs(days(common.fact.end,bsDate))<=120 && (!shares || common.fact.end>shares.periodEnd)) {
    shares=src(common.fact,"us-gaap:CommonStockSharesOutstanding","shares",{method:"Period-end common shares; potential dilution not separately included"});
  }
  if(shares && bsDate && days(shares.periodEnd,bsDate)>120) {
    warnings.push(`Share count ends ${shares.periodEnd}, too old for the ${bsDate} balance sheet. A current share count is required.`);shares=null;
  }
  const dei = cf.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares;
  let coverPageShares: number | null = null;
  let coverPageSource: Sourced | null = null;
  if (dei?.length) {
    const lastEnd = dei.reduce((m, f) => (f.end > m ? f.end : m), "");
    const sameDate = dei.filter(f => f.end === lastEnd);
    const lastAccn = sameDate.reduce((m, f) => (f.filed > m.filed ? f : m)).accn;
    const classes = sameDate.filter(f => f.accn === lastAccn);
    const total = classes.reduce((s, f) => s + f.val, 0);
    coverPageShares = total;
    // Companyfacts can retain an old DEI cover-page fact for years. Only use it as a point-in-time
    // value when it is reasonably close to the current balance-sheet date.
    if (bsDate && Math.abs(Date.parse(lastEnd) - Date.parse(bsDate)) <= 366 * 24 * 60 * 60 * 1000) {
      coverPageSource = src(classes[0], "dei:EntityCommonStockSharesOutstanding", "shares", {
        value: total,
        method: classes.length > 1
          ? `Period-end cover-page common shares outstanding; ${classes.length} reported classes summed; potential dilution not separately included`
          : "Period-end cover-page common shares outstanding; potential dilution not separately included",
      });
    }
  }
  if (!shares && coverPageSource) shares = coverPageSource;
  if (shares && coverPageShares != null && shares.tag === "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding") {
    const normalized = normalizeWeightedShares(shares.value, coverPageShares);
    if (normalized.scaled) {
      shares = { ...shares, value: normalized.value, method: "Weighted-average diluted shares scaled ×1,000 after cover-page reconciliation" };
      warnings.push("Weighted-average diluted shares were reported 1,000× below cover-page shares; scaled after cross-checking the same filing.");
    }
  }
  if (shares?.tag === "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding") {
    warnings.push("The company-facts share count is a weighted-average diluted count, not a current share count; the quote route attempts a current cover-page reconciliation.");
  }
  if (!shares) warnings.push("Share count not found — enter it manually.");

  for (const s of [revenue, cash, debt]) {
    if (s && s.unit !== "USD") warnings.push(`${s.tag} is reported in ${s.unit}, not USD — convert before comparing to the share price.`);
  }

  // Cross-check debt against the latest full year of interest, if that year ended within about 15 months of the
  // balance sheet; the larger of the debt at the start of that year and today counts, since debt repaid during the
  // year still earned interest.
  const interestFact = latestAnnualFlow(cf, ["InterestExpense", "InterestExpenseDebt", "InterestExpenseNonoperating"]);
  const interest = interestFact && bsDate && Math.abs(days(interestFact.end, bsDate)) <= 460 ? interestFact : null;
  if (interest && debt) {
    const priorYearEnd = new Date(Date.parse(`${interest.start}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
    const debtWarning = debtConsistencyWarning(debt.value, interest.val, revenue?.value ?? null, debtAt(priorYearEnd).total ?? null);
    if (debtWarning) warnings.push(debtWarning);
  }
  if (unverifiedListedShareBasis(cf)) {
    shares = null;
    warnings.push("Listed share basis unverified: foreign-filer ordinary shares may differ from depositary shares. Per-share valuation withheld until an effective-dated share ratio is verified.");
  }
  return { cik, entityName: cf.entityName, revenue, shares, cash, debt, warnings };
}

