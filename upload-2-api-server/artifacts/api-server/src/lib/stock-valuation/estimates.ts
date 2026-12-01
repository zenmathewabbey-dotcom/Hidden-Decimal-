// R17: analyst consensus estimates from Financial Modeling Prep or Yahoo Finance.
// Consensus exists only for today: past dates (backtests) never get it, so historical valuations stay point-in-time.
import { get as httpsGet } from "node:https";

export type EstimateYear = {
  fiscalYearEnd: string;
  revenueB: number | null;
  revenueLowB: number | null;
  revenueHighB: number | null;
  ebitB: number | null;
  ebitdaB: number | null;
  netIncomeB: number | null;
  eps: number | null;
  analystsRevenue: number | null;
  analystsEps: number | null;
};

export type EstimatesResult =
  | { available: true; source: string; retrievedAt: string; years: EstimateYear[]; fieldsSeen: string[] }
  | { available: false; reason: string };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const first = (row: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) { const v = num(row[k]); if (v != null) return v; }
  return null;
};
const bn = (v: number | null) => (v == null ? null : v / 1e9);

/** Parse FMP's analyst-estimates response. Accepts both the current ("stable": revenueAvg, ebitAvg, epsAvg,
 *  numAnalystsRevenue) and the legacy v3 field names (estimatedRevenueAvg, numberAnalystEstimatedRevenue). Pure. */
export function parseEstimates(payload: unknown, retrievedAt = new Date().toISOString()): EstimatesResult {
  if (!Array.isArray(payload)) {
    const p = (payload ?? {}) as Record<string, unknown>;
    const msg = [p["Error Message"], p.error, p.message].find((x) => typeof x === "string") as string | undefined;
    return { available: false, reason: `Consensus estimates unavailable${msg ? `: ${msg.slice(0, 200)}` : " (unexpected response)"}.` };
  }
  const fieldsSeen = [...new Set(payload.flatMap((r) => (r && typeof r === "object" ? Object.keys(r as object) : [])))].sort();
  const years: EstimateYear[] = payload
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      fiscalYearEnd: typeof r.date === "string" ? r.date.slice(0, 10) : "",
      revenueB: bn(first(r, ["revenueAvg", "estimatedRevenueAvg"])),
      revenueLowB: bn(first(r, ["revenueLow", "estimatedRevenueLow"])),
      revenueHighB: bn(first(r, ["revenueHigh", "estimatedRevenueHigh"])),
      ebitB: bn(first(r, ["ebitAvg", "estimatedEbitAvg"])),
      ebitdaB: bn(first(r, ["ebitdaAvg", "estimatedEbitdaAvg"])),
      netIncomeB: bn(first(r, ["netIncomeAvg", "estimatedNetIncomeAvg"])),
      eps: first(r, ["epsAvg", "estimatedEpsAvg"]),
      analystsRevenue: first(r, ["numAnalystsRevenue", "numberAnalystEstimatedRevenue"]),
      analystsEps: first(r, ["numAnalystsEps", "numberAnalystsEstimatedEps"]),
    }))
    .filter((y) => /^\d{4}-\d{2}-\d{2}$/.test(y.fiscalYearEnd) && y.revenueB != null && y.revenueB > 0)
    .sort((a, b) => a.fiscalYearEnd.localeCompare(b.fiscalYearEnd));
  if (!years.length) return { available: false, reason: "No annual revenue estimates for this company." };
  return { available: true, source: "Financial Modeling Prep analyst estimates", retrievedAt, years, fieldsSeen };
}

/** Parse Yahoo's current earningsTrend response. Annual revenue estimates only; quarterly estimates are not
 * converted into fiscal-year values, and missing analyst counts remain missing rather than being inferred. */
export function parseYahooEstimates(payload: unknown, retrievedAt = new Date().toISOString()): EstimatesResult {
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const summary = root.quoteSummary && typeof root.quoteSummary === "object" ? root.quoteSummary as Record<string, unknown> : {};
  const results = summary.result;
  const firstResult = Array.isArray(results) ? results[0] as Record<string, unknown> | undefined : undefined;
  const trend = firstResult?.earningsTrend && typeof firstResult.earningsTrend === "object"
    ? (firstResult.earningsTrend as Record<string, unknown>).trend : null;
  if (!Array.isArray(trend)) return { available: false, reason: "Yahoo Finance returned no annual analyst estimates." };
  const read = (obj: unknown, key: string) => {
    if (!obj || typeof obj !== "object") return null;
    const v = (obj as Record<string, unknown>)[key];
    if (!v || typeof v !== "object") return null;
    return num((v as Record<string, unknown>).raw);
  };
  const years: EstimateYear[] = trend.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.period !== "string" || !/^\+?\d+y$/.test(row.period)) return [];
    const fiscalYearEnd = typeof row.endDate === "string" ? row.endDate.slice(0, 10) : "";
    const revenue = row.revenueEstimate;
    const earnings = row.earningsEstimate;
    const year: EstimateYear = {
      fiscalYearEnd, revenueB: bn(read(revenue, "avg")), revenueLowB: bn(read(revenue, "low")),
      revenueHighB: bn(read(revenue, "high")), ebitB: null, ebitdaB: null, netIncomeB: null,
      eps: read(earnings, "avg"), analystsRevenue: read(revenue, "numberOfAnalysts"),
      analystsEps: read(earnings, "numberOfAnalysts"),
    };
    return /^\d{4}-\d{2}-\d{2}$/.test(fiscalYearEnd) && year.revenueB != null && year.revenueB > 0 ? [year] : [];
  }).sort((a, b) => a.fiscalYearEnd.localeCompare(b.fiscalYearEnd));
  if (!years.length) return { available: false, reason: "Yahoo Finance returned no annual revenue estimates." };
  return { available: true, source: "Yahoo Finance analyst estimates", retrievedAt, years, fieldsSeen: ["revenueEstimate", "earningsEstimate"] };
}

function jsonObjectAfter(html: string, key: string): unknown | null {
  let from = 0;
  while (from < html.length) {
    const at = html.indexOf(key, from);
    if (at < 0) return null;
    from = at + key.length;
    let afterKey = from;
    if (html[afterKey] === "\\") afterKey += 1;
    if (html[afterKey] !== '"') continue;
    afterKey += 1;
    if (html[afterKey] === "\\") afterKey += 1;
    if (html[afterKey] !== ":") continue;
    afterKey += 1;
    let start = afterKey;
    while (/\s/.test(html[start] ?? "")) start += 1;
    if (html[start] !== "{") continue;
    // Yahoo serializes its preloaded quote state as an escaped JSON string inside the page.
    // In that form, quotes are backslash-escaped; count the nested object braces, then decode
    // one JSON-string layer before parsing the quote-summary object.
    if (html[start + 1] === "\\") {
      let depth = 0;
      for (let i = start; i < html.length; i += 1) {
        if (html[i] === "{") depth += 1;
        else if (html[i] === "}" && --depth === 0) {
          try {
            const decoded = JSON.parse(`"${html.slice(start, i + 1)}"`) as string;
            return JSON.parse(decoded);
          } catch { break; }
        }
      }
      continue;
    }
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < html.length; i += 1) {
      const c = html[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') quoted = false;
        continue;
      }
      if (c === '"') quoted = true;
      else if (c === "{") depth += 1;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  return null;
}

/** Yahoo's analysis page carries the same annual earningsTrend JSON, without the crumb endpoint that
 * is frequently rejected by server-side requests. Keep the embedded-data extraction narrow and validated. */
export function parseYahooAnalysisPage(html: string, retrievedAt = new Date().toISOString()): EstimatesResult {
  const earningsTrend = jsonObjectAfter(html, "earningsTrend");
  return parseYahooEstimates({ quoteSummary: { result: [{ earningsTrend }] } }, retrievedAt);
}

const OK_TTL = 12 * 3600_000;
const FAIL_TTL = 10 * 60_000;
const cache = new Map<string, { at: number; ttl: number; value: EstimatesResult }>();
// Outages (network errors, timeouts, HTTP 5xx) and rate limits pause requests for every company, so a scan does not wait
// on each lookup in turn; the pause is visible in the reason, and the call records "History". A refusal for one company
// (not covered by the plan, no data) is not an outage and never pauses anything. Lookups for display only (peers'
// forward multiples) never count towards a pause, so they cannot change what a following scan uses.
const PAUSE_AFTER = 3;
const PAUSE_MS = 10 * 60_000;
const RATE_LIMIT_PAUSE_MS = 60 * 60_000;
let sourceFailures = 0;
let pausedUntil = 0;
/** For tests: forget cached results and any pause. */
export function resetEstimatesState() { cache.clear(); sourceFailures = 0; pausedUntil = 0; }

const RATE_LIMITED = /limit reach|rate limit|too many requests/i;

async function fetchYahooEstimates(symbol: string): Promise<EstimatesResult> {
  const url = `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/analysis/`;
  return new Promise((resolve) => {
    const req = httpsGet(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,*/*",
      },
      maxHeaderSize: 128 * 1024,
      timeout: 18_000,
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        resolve({ available: false, reason: `Yahoo Finance analyst estimates unavailable (analysis page HTTP ${response.statusCode ?? "unknown"}); the forecast uses the company's own history.` });
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2_500_000) req.destroy(new Error("Yahoo analysis page exceeded the 2.5 MB safety limit."));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const parsed = parseYahooAnalysisPage(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed.available ? parsed : { ...parsed, reason: `${parsed.reason} The forecast uses the company's own history.` });
      });
      response.on("error", (error) => resolve({ available: false, reason: `Yahoo Finance analyst estimates unavailable: ${error.message}. The forecast uses the company's own history.` }));
    });
    req.on("timeout", () => req.destroy(new Error("request timed out")));
    req.on("error", (error) => resolve({ available: false, reason: `Yahoo Finance analyst estimates unavailable: ${error.message}. The forecast uses the company's own history.` }));
  });
}

/** Today's consensus for one company; cached (12 hours, failures 10 minutes). Never throws. */
export async function fetchEstimates(symbol: string, opts: { displayOnly?: boolean } = {}): Promise<EstimatesResult> {
  const key = process.env.FMP_API_KEY;
  const sym = symbol.trim().toUpperCase();
  const hit = cache.get(sym);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  if (!key) {
    const value = await fetchYahooEstimates(sym);
    cache.set(sym, { at: Date.now(), ttl: value.available ? OK_TTL : FAIL_TTL, value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
    return value;
  }
  if (Date.now() < pausedUntil) {
    return { available: false, reason: `Consensus source paused after repeated failures (rate limit or outage) until ${new Date(pausedUntil).toISOString().slice(11, 16)} UTC.` };
  }
  let value: EstimatesResult;
  let sourceFailure = false;
  try {
    const url = `https://financialmodelingprep.com/stable/analyst-estimates?symbol=${encodeURIComponent(sym)}&period=annual&page=0&limit=10&apikey=${key}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
    const text = await res.text();
    let payload: unknown = null;
    try { payload = JSON.parse(text); } catch { /* not JSON */ }
    const errorMessage = payload && typeof payload === "object" && !Array.isArray(payload) && typeof (payload as Record<string, unknown>)["Error Message"] === "string"
      ? String((payload as Record<string, unknown>)["Error Message"]) : null;
    sourceFailure = res.status >= 500;
    // A rate limit is shared by every lookup, display or not; FMP can also answer 200 with a limit message.
    if (res.status === 429 || (errorMessage != null && RATE_LIMITED.test(errorMessage))) pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
    value = !res.ok && !Array.isArray(payload)
      ? { available: false, reason: `Consensus estimates unavailable (FMP HTTP ${res.status}${payload && typeof payload === "object" && typeof (payload as Record<string, unknown>)["Error Message"] === "string" ? `: ${String((payload as Record<string, unknown>)["Error Message"]).slice(0, 160)}` : ""}).` }
      : parseEstimates(payload);
  } catch (e) {
    sourceFailure = true;
    value = { available: false, reason: `Consensus estimates unavailable: ${e instanceof Error ? e.message : "network error"}.` };
  }
  if (!opts.displayOnly) sourceFailures = sourceFailure ? sourceFailures + 1 : 0;
  if (sourceFailures >= PAUSE_AFTER) { pausedUntil = Math.max(pausedUntil, Date.now() + PAUSE_MS); sourceFailures = 0; }
  cache.set(sym, { at: Date.now(), ttl: value.available ? OK_TTL : FAIL_TTL, value });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return value;
}
