// R16 forward test: the pure parts of the call ledger. Hashing, forward returns from price bars, and the statistics
// the protocol (docs/FORWARD_TEST_PROTOCOL.md) uses. Database and network access live in routes/ledger.ts.

import { createHash } from "node:crypto";

/** Holding period of the forward test, calendar days from the entry close. Fixed by the protocol. */
export const HORIZON_DAYS = 365;
/** A last quote more than this many days before the exit date is not a completed holding period. */
export const MAX_EXIT_GAP_DAYS = 7;
/** Overlapping monthly cohorts with a 12-month horizon share 11 months: Newey–West lag. */
export const NW_LAG = 11;
/** Matured cohorts needed before the protocol gives a verdict. */
export const MIN_COHORTS_FOR_VERDICT = 12;
export const GENESIS = "GENESIS";
/** R17: band under which analyst reviews of model Buys are recorded; scored like scans, reported separately. */
export const REVIEW_BAND = "review";
/** A review's decision as a call: Confirm keeps the Buy, Reject makes it a Hold. */
export const reviewCall = (decision: "Confirm" | "Reject") => (decision === "Confirm" ? "Buy" : "Hold");

const DAY = 86400000;
export const shiftDate = (d: string, days: number) => new Date(Date.parse(d + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY;

/** JSON with keys sorted at every level, so a row hashes the same however the database returns its fields. Pure. */
export function canonicalJson(x: unknown): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x ?? null);
  if (Array.isArray(x)) return `[${x.map(canonicalJson).join(",")}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

export type LedgerPayload = {
  recordedAt: string; cohort: string; band: string; modelVersion: string; scannerRevision: number;
  scanStartedAt: string | null; scanFinishedAt: string | null; symbol: string; name: string; callLabel: string;
  lean: string | null; confidence: string | null; dataGrade: string | null; industry: string | null;
  price: number | null; value: number | null; buyBelow: number | null; detail: unknown;
};

/** Hash of a row's contents chained to the previous row's hash. Pure. */
export function rowHash(prevHash: string, p: LedgerPayload): string {
  return createHash("sha256").update(prevHash + "\n" + canonicalJson(p)).digest("hex");
}

/** Recompute the chain in id order; report the first row whose contents or link do not match. Pure. */
export function verifyChain(rows: (LedgerPayload & { id: number; prevHash: string; rowHash: string })[]) {
  let prev = GENESIS;
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const { id, prevHash, rowHash: stored, ...payload } = r;
    if (prevHash !== prev) return { ok: false as const, checked: rows.length, brokenAt: id, reason: "link to the previous row does not match (a row was removed or reordered)" };
    if (rowHash(prevHash, payload) !== stored) return { ok: false as const, checked: rows.length, brokenAt: id, reason: "row contents changed after recording" };
    prev = stored;
  }
  return { ok: true as const, checked: rows.length, brokenAt: null, reason: null };
}

type Bar = { date: string; adjClose: number };

export type ForwardReturn =
  | { status: "scored"; entryDate: string; exitDate: string; returnPct: number }
  | { status: "unresolved"; reason: string }
  | { status: "pending" };

/** Total return from the first close strictly after the recording date to the last close on or before the entry
 *  date plus the horizon. A history that stops more than a week short is unresolved, never a stale-price return. Pure. */
export function forwardReturnFromBars(bars: Bar[], recordedDate: string, today: string, horizonDays = HORIZON_DAYS): ForwardReturn {
  const sorted = [...bars].filter((b) => Number.isFinite(b.adjClose) && b.adjClose > 0).sort((a, b) => a.date.localeCompare(b.date));
  const entry = sorted.find((b) => b.date > recordedDate);
  if (!entry) {
    return daysBetween(recordedDate, today) > MAX_EXIT_GAP_DAYS
      ? { status: "unresolved", reason: `No trade after ${recordedDate}: delisted, suspended or renamed before entry.` }
      : { status: "pending" };
  }
  const target = shiftDate(entry.date, horizonDays);
  if (target > today) return { status: "pending" };
  const exit = sorted.filter((b) => b.date <= target).at(-1)!;
  if (daysBetween(exit.date, target) > MAX_EXIT_GAP_DAYS) {
    return { status: "unresolved", reason: `Last quote ${exit.date}, holding period ends ${target}: delisted, suspended or renamed. Enter the final proceeds by hand.` };
  }
  return { status: "scored", entryDate: entry.date, exitDate: exit.date, returnPct: (exit.adjClose / entry.adjClose - 1) * 100 };
}

/** Benchmark return over exactly the stock's holding period: closes on or before its entry and exit dates. A
 *  missing benchmark bar on the stock's entry day uses the close before it, never a later one. Pure. */
export function returnOverDates(bars: Bar[], entryDate: string, exitDate: string): number | null {
  const sorted = [...bars].filter((b) => Number.isFinite(b.adjClose) && b.adjClose > 0).sort((a, b) => a.date.localeCompare(b.date));
  const entry = sorted.filter((b) => b.date <= entryDate).at(-1);
  const exit = sorted.filter((b) => b.date <= exitDate).at(-1);
  if (!entry || !exit || daysBetween(entry.date, entryDate) > MAX_EXIT_GAP_DAYS || daysBetween(exit.date, exitDate) > MAX_EXIT_GAP_DAYS) return null;
  return (exit.adjClose / entry.adjClose - 1) * 100;
}

/** After this many days beyond the end of the holding period, a price history that still cannot be fetched is marked
 *  unresolved (and can be completed by hand) instead of holding its cohort open for ever. */
export const GIVE_UP_DAYS = 60;

/** Errors that mean the price history does not exist (record as unresolved) rather than a temporary failure (retry). */
export const isMissingHistory = (message: string) => /HTTP 404|no data|No price history/i.test(message);

// ---------------------------------------------------------------------------------------------- statistics

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Newey–West (Bartlett) t statistic of a series' mean; null with fewer than three points. Pure. */
export function neweyWestT(xs: number[], lag = NW_LAG): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const m = mean(xs)!;
  const e = xs.map((x) => x - m);
  const gamma = (k: number) => e.slice(k).reduce((a, x, i) => a + x * e[i], 0) / n;
  const L = Math.min(lag, n - 1);
  let v = gamma(0);
  for (let k = 1; k <= L; k += 1) v += 2 * (1 - k / (L + 1)) * gamma(k);
  return v > 0 ? m / Math.sqrt(v / n) : null;
}

const ranks = (xs: number[]) => {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j += 1;
    for (let k = i; k <= j; k += 1) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
};

/** Spearman rank correlation; null with fewer than ten pairs. Pure. */
export function spearman(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 10) return null;
  const rx = ranks(x), ry = ranks(y);
  const mx = mean(rx)!, my = mean(ry)!;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < rx.length; i += 1) { sxy += (rx[i] - mx) * (ry[i] - my); sxx += (rx[i] - mx) ** 2; syy += (ry[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

export type SummaryEntry = {
  cohort: string; band: string; modelVersion: string; callLabel: string; price: number | null; value: number | null;
  outcome: { status: "scored" | "unresolved" | "manual"; excessPct: number | null } | null;
  /** R20: recorded with the call (scan rows from R20 on), for the secondary tests. */
  symbol?: string;
  signals?: RecordedSignals | null;
};

/** R20: data recorded with each call for the secondary tests. None of it changes a value or a call. */
export type RecordedSignals = {
  /** Operating profit ÷ enterprise value, % (the two-factor ranking's earnings yield). */
  ebitYield?: number | null;
  /** Average return on invested capital, % (the two-factor ranking's quality factor). */
  roic?: number | null;
  /** Total return (adjusted closes) over the 12 months before the recording, %. */
  return12mPct?: number | null;
  /** Latest earnings release (8-K, Item 2.02): market-adjusted price reaction in standard deviations, and how many
   *  days before the valuation it was filed. */
  earningsZ?: number | null;
  earningsDaysAgo?: number | null;
  /** Earnings-quality flags raised from the filings (count). */
  accountingFlags?: number | null;
};

/** The R20 fields of a recorded scan row, when the row was valued by R20 code (marked secondaryData: true); null for
 *  rows valued before R20, including rows of a scan that spanned the R20 deploy. Fields may be null. Pure. */
export function signalsOf(detail: unknown): RecordedSignals | null {
  if (!detail || typeof detail !== "object") return null;
  const d = detail as Record<string, unknown>;
  if (d.secondaryData !== true) return null;
  const num = (k: string) => (typeof d[k] === "number" && Number.isFinite(d[k]) ? (d[k] as number) : null);
  return { ebitYield: num("ebitYield"), roic: num("roic"), return12mPct: num("return12mPct"), earningsZ: num("earningsZ"),
    earningsDaysAgo: num("earningsDaysAgo"), accountingFlags: num("accountingFlags") };
}

// ------------------------------------------------------------------- R20: secondary tests (reported, not required)

/** Random lists drawn per cohort for the random-picks test (fixed in the protocol note of 22 October 2026). */
export const RANDOM_DRAWS = 10_000;
/** A Buy is "falling" when its 12-month total return is in the bottom third of the scored companies of its scan. */
export const FALLING_SHARE = 1 / 3;
/** A Buy had bad news when its latest earnings release moved the price at least this many standard deviations down,
 *  relative to the S&P 500, within NEWS_WINDOW_DAYS before the recording. */
export const NEWS_Z = -1;
export const NEWS_WINDOW_DAYS = 90;

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32), so the random-picks test always gives the same answer. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 32-bit FNV-1a hash of a string: the seed of a cohort's random draws. Pure. */
export function seedOf(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Means of `draws` random lists of k companies drawn without replacement from xs. Pure for a given seed. */
export function randomSubsetMeans(xs: number[], k: number, draws: number, seed: number): number[] {
  const n = xs.length;
  if (k < 1 || k > n) return [];
  const a = [...xs];
  const next = rng(seed);
  const out = new Array<number>(draws);
  for (let d = 0; d < draws; d += 1) {
    // Partial Fisher–Yates: each step picks uniformly from the companies not yet drawn.
    let sum = 0;
    for (let i = 0; i < k; i += 1) {
      const j = i + Math.floor(next() * (n - i));
      const t = a[i]; a[i] = a[j]; a[j] = t;
      sum += a[i];
    }
    out[d] = sum / k;
  }
  return out;
}

/** One-sided p-value: the share of random lists that did at least as well as the observed mean (+1 correction, so it
 *  is never 0). Null without draws. Pure. */
export function pValue(observed: number, draws: number[]): number | null {
  if (!draws.length || !Number.isFinite(observed)) return null;
  let atLeast = 0;
  for (const x of draws) if (x >= observed - 1e-12) atLeast += 1;
  return (atLeast + 1) / (draws.length + 1);
}

/** Two-factor ranking in the manner of Greenblatt's "magic formula": rank by operating profit ÷ enterprise value and by
 *  return on capital (higher is better on both), add the two ranks, and take the k best. Companies missing either
 *  figure are left out; ties go by ticker. Pure. */
export function twoFactorPicks<T extends { symbol: string; ebitYield: number | null | undefined; roic: number | null | undefined }>(rows: T[], k: number): T[] {
  const ok = rows.filter((r) => r.ebitYield != null && Number.isFinite(r.ebitYield) && r.roic != null && Number.isFinite(r.roic));
  const rankBy = (key: "ebitYield" | "roic") => {
    const sorted = [...ok].sort((a, b) => (b[key] as number) - (a[key] as number) || a.symbol.localeCompare(b.symbol));
    return new Map(sorted.map((r, i) => [r, i + 1]));
  };
  const ey = rankBy("ebitYield"), rc = rankBy("roic");
  return [...ok].sort((a, b) => ey.get(a)! + rc.get(a)! - (ey.get(b)! + rc.get(b)!) || a.symbol.localeCompare(b.symbol)).slice(0, Math.max(0, k));
}

/** Sample standard deviation; null with fewer than two points. */
const sd = (xs: number[]) => {
  if (xs.length < 2) return null;
  const m = mean(xs)!;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

const monthIndex = (cohort: string) => { const [y, m] = cohort.split("-").map(Number); return y * 12 + m; };

/** Information ratio of monthly cohorts' yearly excess returns (mean ÷ standard deviation), the longest run of
 *  consecutive months with a negative value (a month missing from the record ends a run), and the worst value. Pure. */
export function portfolioStats(series: { cohort: string; x: number }[]) {
  const sorted = [...series].sort((a, b) => a.cohort.localeCompare(b.cohort));
  const xs = sorted.map((v) => v.x);
  const s = sd(xs);
  let run = 0, longest = 0;
  sorted.forEach((v, i) => {
    const consecutive = i > 0 && monthIndex(v.cohort) === monthIndex(sorted[i - 1].cohort) + 1;
    run = v.x < 0 ? (consecutive ? run + 1 : 1) : 0;
    longest = Math.max(longest, run);
  });
  return { informationRatio: s != null && s > 0 ? mean(xs)! / s : null, longestLosingRun: xs.length ? longest : null, worst: xs.length ? Math.min(...xs) : null };
}

/** Pooled random-picks test that keeps the persistence of the model's choices. Monthly cohorts overlap (12-month
 *  holding periods) and the same companies stay Buys for months, so treating each month's random list as independent
 *  would overstate significance. Instead, each draw gives every company ever rated Buy one stand-in, drawn at random
 *  from the companies scored in every month that company was a Buy (and not already a stand-in), and uses it in each
 *  of those months. Only when no such company is left is a stand-in drawn from all companies, and then, in a month
 *  where it was not scored, replaced by a random company scored that month and not already picked. Returns the share
 *  of draws whose average over months is at least the Buys' (+1 correction). Pure for a given seed. */
export function pooledRandomP(cohorts: { buys: string[]; outcomes: Map<string, number> }[], draws: number, seed: number): number | null {
  const used = cohorts.filter((c) => c.buys.length && c.buys.every((t) => c.outcomes.has(t)) && c.buys.length <= c.outcomes.size);
  if (!used.length || draws < 1) return null;
  const observed = mean(used.map((c) => mean(c.buys.map((t) => c.outcomes.get(t)!))!))!;
  // Integer indices throughout: this runs on every results request.
  const universe = [...new Set(used.flatMap((c) => [...c.outcomes.keys()]))].sort();
  const index = new Map(universe.map((t, i) => [t, i]));
  const n = universe.length;
  const cs = used.map((c) => {
    const val = new Float64Array(n).fill(Number.NaN);
    for (const [t, x] of c.outcomes) val[index.get(t)!] = x;
    return { val, list: Int32Array.from([...c.outcomes.keys()].map((t) => index.get(t)!)), buys: Int32Array.from(c.buys.map((t) => index.get(t)!)) };
  });
  // For each company ever rated Buy: the companies scored in every month it was a Buy.
  const everBuy = [...new Set(used.flatMap((c) => c.buys))].sort().map((t) => index.get(t)!);
  const eligible = everBuy.map((b) => {
    const months = cs.filter((c) => c.buys.includes(b));
    return Int32Array.from(universe.map((_, i) => i).filter((i) => months.every((c) => !Number.isNaN(c.val[i]))));
  });
  const next = rng(seed);
  const stand = new Int32Array(n);
  const taken = new Int32Array(n), stamp = new Int32Array(n);
  let round = 0, mark = 0;
  const results = new Array<number>(draws);
  for (let d = 0; d < draws; d += 1) {
    round += 1;
    for (let i = 0; i < everBuy.length; i += 1) {
      const e = eligible[i];
      let x = -1;
      for (let tries = 0; tries < 64 && e.length; tries += 1) { const y = e[Math.floor(next() * e.length)]; if (taken[y] !== round) { x = y; break; } }
      if (x < 0) for (let k = 0; k < e.length; k += 1) if (taken[e[k]] !== round) { x = e[k]; break; }
      if (x < 0) { do { x = Math.floor(next() * n); } while (taken[x] === round && everBuy.length < n); }
      taken[x] = round;
      stand[everBuy[i]] = x;
    }
    let total = 0;
    for (const c of cs) {
      mark += 1;
      let sum = 0;
      for (let k = 0; k < c.buys.length; k += 1) {
        let x = stand[c.buys[k]];
        while (Number.isNaN(c.val[x]) || stamp[x] === mark) x = c.list[Math.floor(next() * c.list.length)];
        stamp[x] = mark;
        sum += c.val[x];
      }
      total += sum / c.buys.length;
    }
    results[d] = total / cs.length;
  }
  return pValue(observed, results);
}

export type Split = { flagged: number | null; flaggedN: number; other: number | null; otherN: number };
const split = (xs: { excess: number; flagged: boolean | null }[]): Split => {
  const f = xs.filter((x) => x.flagged === true).map((x) => x.excess), o = xs.filter((x) => x.flagged === false).map((x) => x.excess);
  return { flagged: mean(f), flaggedN: f.length, other: mean(o), otherN: o.length };
};
const pool = (ss: Split[]): Split => {
  const fN = ss.reduce((a, s) => a + s.flaggedN, 0), oN = ss.reduce((a, s) => a + s.otherN, 0);
  return { flagged: fN ? ss.reduce((a, s) => a + (s.flagged ?? 0) * s.flaggedN, 0) / fN : null, flaggedN: fN,
    other: oN ? ss.reduce((a, s) => a + (s.other ?? 0) * s.otherN, 0) / oN : null, otherN: oN };
};
/** The 1/3 quantile (linear interpolation) of a list. */
const lowerThird = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const i = (v.length - 1) * FALLING_SHARE, lo = Math.floor(i);
  return v[lo] + (v[Math.ceil(i)] - v[lo]) * (i - lo);
};

export type CohortSummary = {
  cohort: string; band: string; modelVersion: string; recorded: Record<string, number>;
  matured: boolean; scored: number; unresolved: number; unresolvedBuys: number; pending: number;
  buyExcess: number | null; sellExcess: number | null; universeExcess: number | null;
  buyMinusSell: number | null; buyMinusUniverse: number | null; rankCorrelation: number | null; buys: number; sells: number;
  /** R20 secondary tests (scan bands; null for the review track or before the data was recorded). */
  randomP: number | null;
  /** Two-factor ranking: as many picks as the Buys that have both figures, from the companies that have both; compared
   *  with those Buys (same universe, same number). */
  benchmarkExcess: number | null; benchmarkPicks: number; comparableBuyExcess: number | null; buyMinusBenchmark: number | null;
  splits: { falling: Split; badNews: Split; accounting: Split } | null;
};

/** Per-cohort results and the protocol verdict for one band and model version. Pure. */
export function summarize(entries: SummaryEntry[], today: string, opts: { draws?: number } = {}) {
  const draws0 = opts.draws ?? RANDOM_DRAWS;
  const groups = new Map<string, SummaryEntry[]>();
  const pooledInput = new Map<string, { buys: string[]; outcomes: Map<string, number> }>();
  for (const e of entries) {
    const k = `${e.band}|${e.modelVersion}|${e.cohort}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const cohorts: CohortSummary[] = [...groups.values()].map((g) => {
    const { cohort, band, modelVersion } = g[0];
    const recorded: Record<string, number> = {};
    for (const e of g) recorded[e.callLabel] = (recorded[e.callLabel] ?? 0) + 1;
    const callable = g.filter((e) => ["Buy", "Hold", "Sell"].includes(e.callLabel));
    const done = callable.filter((e) => e.outcome && e.outcome.status !== "unresolved" && e.outcome.excessPct != null && Number.isFinite(e.outcome.excessPct));
    const unresolved = callable.filter((e) => e.outcome?.status === "unresolved");
    const ex = (label?: string) => mean(done.filter((e) => !label || e.callLabel === label).map((e) => e.outcome!.excessPct!));
    const sellExcess = ex("Sell"), universeExcess = ex();
    // Review track: a month in which every reviewed Buy was rejected keeps the money in the index (excess 0), so wrong
    // rejections count against the review instead of dropping the month.
    const buyExcess = ex("Buy") ?? (band === REVIEW_BAND && done.length ? 0 : null);
    const ranked = done.filter((e) => e.value != null && e.price != null && e.price > 0 && e.value > 0);
    const matured = shiftDate(`${cohort}-01`, 31 + HORIZON_DAYS + MAX_EXIT_GAP_DAYS) <= today;
    // R20 secondary tests, on scan bands only and only once every call in the cohort is scored or unresolved.
    const secondary = band !== REVIEW_BAND && matured && callable.length === done.length + unresolved.length;
    const buysDone = done.filter((e) => e.callLabel === "Buy");
    const xs = done.map((e) => e.outcome!.excessPct!);
    const draws = secondary && buyExcess != null ? randomSubsetMeans(xs, buysDone.length, draws0, seedOf(`${band}|${modelVersion}|${cohort}`)) : [];
    if (secondary && buyExcess != null && done.every((e) => e.symbol)) {
      pooledInput.set(`${band}|${modelVersion}|${cohort}`, { buys: buysDone.map((e) => e.symbol!.toUpperCase()), outcomes: new Map(done.map((e) => [e.symbol!.toUpperCase(), e.outcome!.excessPct!])) });
    }
    // The ranking and the splits need the data for the whole scan: a month in which only some rows carry it (a scan
    // that spanned the R20 deploy) gets neither, so the result never depends on scan order.
    const withSignals = done.every((e) => e.signals && e.symbol) ? done : [];
    const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
    const eligible = withSignals.filter((e) => fin(e.signals!.ebitYield) && fin(e.signals!.roic));
    const eligibleBuys = eligible.filter((e) => e.callLabel === "Buy");
    const picks = secondary && eligibleBuys.length
      ? twoFactorPicks(eligible.map((e) => ({ symbol: e.symbol!, ebitYield: e.signals!.ebitYield, roic: e.signals!.roic, excess: e.outcome!.excessPct! })), eligibleBuys.length) : [];
    const benchmarkExcess = mean(picks.map((p) => p.excess));
    const comparableBuyExcess = picks.length ? mean(eligibleBuys.map((e) => e.outcome!.excessPct!)) : null;
    const r12 = withSignals.map((e) => e.signals!.return12mPct).filter((x): x is number => x != null && Number.isFinite(x));
    const cut = r12.length >= 3 ? lowerThird(r12) : null;
    const buySig = withSignals.length ? buysDone.map((e) => ({ excess: e.outcome!.excessPct!, s: e.signals! })) : [];
    const splits = secondary && buySig.length ? {
      falling: split(buySig.map((b) => ({ excess: b.excess, flagged: cut == null || b.s.return12mPct == null || !Number.isFinite(b.s.return12mPct) ? null : b.s.return12mPct <= cut }))),
      badNews: split(buySig.map((b) => ({ excess: b.excess, flagged: b.s.earningsZ == null || b.s.earningsDaysAgo == null ? null : b.s.earningsDaysAgo <= NEWS_WINDOW_DAYS && b.s.earningsZ <= NEWS_Z }))),
      accounting: split(buySig.map((b) => ({ excess: b.excess, flagged: b.s.accountingFlags == null ? null : b.s.accountingFlags > 0 }))),
    } : null;
    return {
      cohort, band, modelVersion, recorded, matured,
      scored: done.length, unresolved: unresolved.length, unresolvedBuys: unresolved.filter((e) => e.callLabel === "Buy").length,
      pending: callable.length - done.length - unresolved.length,
      buyExcess, sellExcess, universeExcess,
      buyMinusSell: buyExcess != null && sellExcess != null ? buyExcess - sellExcess : null,
      buyMinusUniverse: buyExcess != null && universeExcess != null ? buyExcess - universeExcess : null,
      rankCorrelation: spearman(ranked.map((e) => Math.log(e.value! / e.price!)), ranked.map((e) => e.outcome!.excessPct!)),
      buys: done.filter((e) => e.callLabel === "Buy").length, sells: done.filter((e) => e.callLabel === "Sell").length,
      randomP: buyExcess != null ? pValue(buyExcess, draws) : null,
      benchmarkExcess, benchmarkPicks: picks.length, comparableBuyExcess,
      buyMinusBenchmark: comparableBuyExcess != null && benchmarkExcess != null ? comparableBuyExcess - benchmarkExcess : null,
      splits,
    };
  }).sort((a, b) => `${a.band}${a.modelVersion}${a.cohort}`.localeCompare(`${b.band}${b.modelVersion}${b.cohort}`));

  const tracks = new Map<string, CohortSummary[]>();
  for (const c of cohorts) tracks.set(`${c.band}|${c.modelVersion}`, [...(tracks.get(`${c.band}|${c.modelVersion}`) ?? []), c]);
  const verdicts = [...tracks.values()].map((cs) => {
    // Complete cohorts: matured with every call scored or marked unresolved. Unresolved Buys are counted over all of
    // them, including cohorts whose only Buys are unresolved, so a delisting can never quietly drop out of the test.
    const complete = cs.filter((c) => c.matured && c.pending === 0);
    const ready = complete.filter((c) => c.buyExcess != null);
    const buy = ready.map((c) => c.buyExcess!);
    const vsUniverse = ready.filter((c) => c.buyMinusUniverse != null).map((c) => c.buyMinusUniverse!);
    const positiveShare = buy.length ? buy.filter((x) => x > 0).length / buy.length : null;
    const unresolvedBuyShare = (() => {
      const b = complete.reduce((a, c) => a + c.buys + c.unresolvedBuys, 0);
      return b ? complete.reduce((a, c) => a + c.unresolvedBuys, 0) / b : 0;
    })();
    const enough = ready.length >= MIN_COHORTS_FOR_VERDICT;
    const review = cs[0].band === REVIEW_BAND;
    // R20 secondary tests over the matured cohorts (random picks pooled with the persistence of the Buys kept).
    const pooled = ready.map((c) => pooledInput.get(`${c.band}|${c.modelVersion}|${c.cohort}`)).filter((x): x is { buys: string[]; outcomes: Map<string, number> } => !!x);
    const pooledP = review || !pooled.length ? null : pooledRandomP(pooled, draws0, seedOf(`${cs[0].band}|${cs[0].modelVersion}|pooled`));
    const bench = ready.filter((c) => c.buyMinusBenchmark != null);
    const sp = ready.map((c) => c.splits).filter((x): x is NonNullable<CohortSummary["splits"]> => !!x);
    const secondary = review ? null : {
      cohorts: pooled.length, randomP: pooledP,
      ...portfolioStats(ready.map((c) => ({ cohort: c.cohort, x: c.buyExcess! }))),
      meanBenchmarkExcess: mean(bench.map((c) => c.benchmarkExcess!)), meanBuyMinusBenchmark: mean(bench.map((c) => c.buyMinusBenchmark!)), benchmarkCohorts: bench.length,
      splits: sp.length ? { falling: pool(sp.map((x) => x.falling)), badNews: pool(sp.map((x) => x.badNews)), accounting: pool(sp.map((x) => x.accounting)) } : null,
    };
    const pass = enough && (mean(buy) ?? 0) > 0 && (positiveShare ?? 0) >= 0.6 && (mean(vsUniverse) ?? 0) > 0;
    return {
      band: cs[0].band, modelVersion: cs[0].modelVersion, cohortsRecorded: cs.length, cohortsMatured: ready.length,
      meanBuyExcess: mean(buy), positiveShare, tBuyExcess: neweyWestT(buy), meanBuyMinusUniverse: mean(vsUniverse), tBuyMinusUniverse: neweyWestT(vsUniverse),
      meanRankCorrelation: mean(ready.map((c) => c.rankCorrelation).filter((x): x is number => x != null)),
      unresolvedBuyShare,
      secondary,
      verdict: !enough
        ? `Not enough evidence yet: ${ready.length} of ${MIN_COHORTS_FOR_VERDICT} ${review ? "months of reviews" : "cohorts"} have matured.`
        : unresolvedBuyShare > 0.05
          ? "Incomplete: more than 5% of Buy outcomes are unresolved; enter final proceeds before reading the result."
          : review
            ? pass ? "Pass: the Buys you confirmed beat the S&P 500 on average, in at least 60% of months, and beat the model Buys you reviewed (so the review added value)."
              : "Fail: the pre-set test was not met. Your confirmed Buys did not beat both the S&P 500 and the model Buys you reviewed."
          : pass ? "Pass: Buys beat the S&P 500 on average, in at least 60% of cohorts, and beat the average company scanned."
          : "Fail: the pre-set test was not met. Do not change the model to pass it; a new version starts a new test.",
    };
  });
  return { cohorts, verdicts };
}
