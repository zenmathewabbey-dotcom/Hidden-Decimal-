// Company profile from SEC XBRL company facts: multi-year history and the derived
// inputs the dashboard needs (margins, tax rate, reinvestment efficiency, returns,
// earnings record, balance sheet). Annual 10-K / 20-F figures only.

import type { CompanyFacts, Fact } from "./sec";
import { adjustmentFor, adjustmentStatus, convertibleScale, withheldReason } from "./adjustments";

const DAY = 86400000;
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const ANNUAL_FORMS = /^(10-K|20-F|40-F|10-KT)(\/A)?$/;

export type PeriodSource = { tag: string; form: string | null; filed: string | null; accession: string | null; unit: string; provider: "sec" | "yahoo" };
export type YearValue = { fy: number; end: string; value: number; sources?: PeriodSource[] };
export type QuarterValue = { start: string; end: string; value: number };

export function calculateOperatingMarginPct(operatingIncome: number | null | undefined, revenue: number | null | undefined): number | null {
  if (operatingIncome == null || revenue == null || !Number.isFinite(operatingIncome) || !Number.isFinite(revenue) || revenue <= 0) return null;
  const pct = (operatingIncome / revenue) * 100;
  return Number.isFinite(pct) ? pct : null;
}

export type CompanyProfile = {
  historyYears: number;
  revenueHistory: YearValue[]; // USD bn
  operatingMarginHistory: YearValue[]; // %
  quarterlyOperatingMarginHistory: QuarterValue[]; // direct three-month margins from 10-Q filings
  roicHistory: YearValue[]; // %
  operatingMarginPct: number | null;
  /** True when reported operating income is unavailable and margins use the pre-tax proxy. */
  operatingMarginEstimated?: boolean;
  /** True when reported long-term debt appears materially incomplete versus other liabilities. */
  debtUnverified?: boolean;
  operatingMarginVolatilityPts: number | null;
  grossMarginPct: number | null;
  rdIntensityPct: number | null;
  effectiveTaxPct: number | null;
  taxHistory?: YearValue[];
  salesToCapital: number | null;
  roicPct: number | null;
  roicAvgPct: number | null;
  revenueCagr5yPct: number | null;
  revenueCagr10yPct: number | null;
  eps3yrAvg: number | null;
  eps3yrAvgTenYearsAgo: number | null;
  profitableYearsOf10: number | null;
  dividendYears: number | null;
  bookValuePerShare: number | null;
  currentAssetsB: number | null;
  currentLiabilitiesB: number | null;
  totalLiabilitiesB: number | null;
  longTermDebtB: number | null;
  interestCoverage: number | null;
  operatingCashFlowB: number | null;
  capexB: number | null;
  freeCashFlowB: number | null;
  fcfPositiveYearsOf5: number | null;
  revenueGrowth1yPct: number | null;
  sectorFlag: "bank" | "reit" | null;
  stockCompB: number | null;
  stockCompPctRevenue: number | null;
  freeCashFlowAfterStockCompB: number | null;
  dilutedSharesCagr3yPct: number | null;
  dilutedShareHistory?: YearValue[]; // billions of diluted weighted-average shares
  operatingMarginAvg10yPct: number | null;
  amortizationPctRevenue: number | null; // amortization of acquired intangibles, % of revenue
  /** Version 5.16: depreciation of property and equipment (excluding amortization of intangibles), % of revenue, latest year. */
  depreciationPctRevenue?: number | null;
  /** Version 5.16: gross cost of property and equipment in service (excluding land and construction in progress), $bn. */
  depreciableAssetsB?: number | null;
  adjustedOperatingMarginPct: number | null; // operating margin before that amortization
  acquisitionsHistory: YearValue[]; // cash paid for acquisitions, USD bn
  acquisitionsPctRevenue3y: number | null;
  salesToCapitalHistory: YearValue[]; // rolling 3-year sales-to-capital
  salesToCapitalExAcquisitions: number | null;
  /** Equity, book-value and cash figures for businesses valued on equity (banks, insurers), on property
   *  cash flow (REITs) or on cash and pipeline (pre-revenue companies). Built even when revenue is missing. */
  financials: FinancialsBlock;
  leaseLiabilityB: number | null; // operating lease liabilities, latest annual balance sheet
  nonRecourseDebtB?: number | null; // CRWV disclosed non-recourse borrowings, latest filing
  minorityInterestB: number | null; // equity of consolidated subsidiaries owned by others
  redeemableNciB?: number | null; // v5.20: outside investors' redeemable stakes in subsidiaries (temporary equity)
  preferredB?: number | null; // v5.20: preferred stock, in temporary or permanent equity
  derivativeLiabilitiesB?: number | null; // v5.20: non-current derivative liabilities (often liability-classified warrants)
  pensionDeficitB?: number | null; // R17: after-tax unfunded pension and retiree-health obligations, $bn
  /** R18: reported operating figures for the last fiscal years (oldest first), $bn, for the analyst-style statements:
   *  operating profit as reported, depreciation and amortization, capital spending, and non-cash working capital
   *  (current assets less cash and short-term investments, less current liabilities other than debt) at year end. */
  operatingHistory?: { fy: number; end: string; revenueB: number; ebitB: number | null; dnaB: number | null; capexB: number | null; nwcB: number | null; sources?: PeriodSource[] }[];
  /** R18: non-cash working capital as % of revenue, latest year. */
  nwcPctRevenue?: number | null;
  /** R20: figures for the earnings-quality checks (Berman and Knight, Financial Intelligence), last five fiscal years,
   *  oldest first, $bn: receivables, inventory and payables against sales and cost of sales; operating cash flow
   *  against net income; depreciation against gross property in service (less construction in progress and land
   *  when tagged). Each item uses one XBRL tag for
   *  every year, so a change in tagging cannot look like a change in the business. Shown and recorded only. */
  qualityHistory?: { fy: number; end: string; revenueB: number; cogsB: number | null; receivablesB: number | null; inventoryB: number | null; payablesB: number | null;
    ocfB: number | null; netIncomeB: number | null; depreciationB: number | null; ppeInServiceB: number | null }[];
  backlogB?: number | null; // v5.21: remaining performance obligations (contracted revenue not yet delivered)
  equityInvestmentsB: number | null; // non-operating investments / unconsolidated stakes added to common equity
  mandatoryConvertibleSharesLowB?: number | null;
  mandatoryConvertibleSharesHighB?: number | null;
  notes: string[];
};

export type FinancialsBlock = {
  years: number; // years of common-equity history
  commonEquityB: YearValue[];
  netIncomeCommonB: YearValue[];
  roePct: YearValue[]; // net income to common / average common equity
  preferredB: number | null;
  goodwillB: number | null;
  intangiblesB: number | null;
  tangibleCommonB: number | null;
  payoutPct3y: number | null; // dividends + buybacks / net income to common, 3 years
  dividendPayoutPct3y: number | null; // dividends / net income to common, 3 years
  dpsHistory: YearValue[]; // dividends declared per share
  bookGrowth5yPct: number | null; // common equity, a year
  ffoB: YearValue[]; // net income to common + depreciation - gains on property sales + impairments
  ffoPerShare: YearValue[];
  affoPerShare: YearValue[]; // FFO - capital improvements, where reported
  capImprovementsB: number | null;
  operatingCashFlowB: number | null;
  burnB: number | null; // average operating cash outflow, last two years (positive = burning cash)
  rdB: number | null;
  totalAssetsB: number | null;
  notes: string[];
};

export type Annual = Map<number, { end: string; value: number; sources?: PeriodSource[] }>;

/** Fiscal year of a period that ends on `end` (YYYY-MM-DD): the calendar year of the date 7 days earlier. Companies
 *  with 52/53-week years ending on the weekend nearest 31 December sometimes end a year in the first days of January
 *  (for example on 3 January 2016). Keyed by the end date's own year, two fiscal years then land on the same key, one
 *  is silently dropped, and growth rates and margins are read from the wrong years. Pure. */
export function fiscalYearOf(end: string): number {
  const d = new Date(`${end.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return Number(end.slice(0, 4));
  d.setUTCDate(d.getUTCDate() - 7);
  return d.getUTCFullYear();
}

/**
 * Operating income by fiscal year. Several large companies (for example Exxon Mobil, Johnson & Johnson and Disney)
 * show no operating-income line, so the OperatingIncomeLoss tag is absent and the model previously had no margin at
 * all. When a company has not reported operating income in its last five years of pre-tax data, it is estimated for
 * every year as pre-tax income + interest expense − interest income − income from equity affiliates. Equity stakes
 * and cash are added to shareholder value separately, so their income is taken out to avoid counting it twice.
 * Pre-tax income comes in two forms: after equity-affiliate income (the usual tag) or before it (equity income then
 * is not subtracted again). Reported and estimated years are never mixed, so the margin record has one definition.
 * Not used for lenders and insurers (`financial`): their interest and investment income are operating items, and
 * they are valued on equity, not on operating margins. Pure.
 */
export function operatingIncomeWithFallback(x: {
  reported: Annual;
  pretaxAfterEquityIncome: Annual;
  pretaxBeforeEquityIncome: Annual;
  interestExpense: Annual;
  equityIncome: Annual;
  interestIncome: Annual;
  financial: boolean;
}): { opInc: Annual; estimatedYears: number[] } {
  const proxy = proxyOperatingIncome(x);
  const lastPretax = [...proxy.keys()].sort((a, b) => a - b).at(-1);
  const reportedRecently = [...x.reported.keys()].some((fy) => lastPretax === undefined || fy >= lastPretax - 4);
  if (x.financial || reportedRecently || !proxy.size) return { opInc: x.reported, estimatedYears: [] };
  return { opInc: proxy, estimatedYears: [...proxy.keys()].sort((a, b) => a - b) };
}

/** Operating income rebuilt from pre-tax income: pre-tax income + interest expense − interest income − income from
 *  equity affiliates (only when pre-tax income includes it). The same estimate is the fallback above and the
 *  cross-check in guardOperatingIncome below. Pure. */
export function proxyOperatingIncome(x: {
  pretaxAfterEquityIncome: Annual; pretaxBeforeEquityIncome: Annual; interestExpense: Annual; equityIncome: Annual; interestIncome: Annual;
}): Annual {
  const out: Annual = new Map();
  const years = [...new Set([...x.pretaxAfterEquityIncome.keys(), ...x.pretaxBeforeEquityIncome.keys()])].sort((a, b) => a - b);
  for (const fy of years) {
    const before = x.pretaxBeforeEquityIncome.get(fy);
    const after = x.pretaxAfterEquityIncome.get(fy);
    const base = before ?? after!;
    const exEquity = before ? before.value : after!.value - (x.equityIncome.get(fy)?.value ?? 0);
    const value = exEquity + (x.interestExpense.get(fy)?.value ?? 0) - (x.interestIncome.get(fy)?.value ?? 0);
    if (Number.isFinite(value)) out.set(fy, { end: base.end, value });
  }
  return out;
}

const medianOf = (xs: number[]) => { if (!xs.length) return Number.NaN; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Version 5.16: guards the reported operating-income series against changes in how it is tagged or defined.
 * XBRL filers sometimes move a line to a company-specific tag (so years go missing) or change what the tagged line
 * includes (so one year jumps although the business did not change). Both look like a sudden change in performance.
 * The pre-tax rebuild of operating income is the witness: real changes in the business move it too.
 * - A year is a break when its operating margin moves at least 8 points (and 4 times the company's typical move)
 *   from its neighbours while the pre-tax rebuild moves less than 40% as much. It is restated as the rebuild's margin
 *   plus the company's usual gap between the two (the median over the other years).
 * - Years missing after the line was last reported are filled the same way, but only when the rebuild has tracked
 *   the reported figure closely (a usual gap that varies by no more than 3 points).
 * Needs at least 3 years where both exist; otherwise nothing is changed. Lenders and insurers are not passed in. Pure.
 */
export function guardOperatingIncome(x: { revenue: Annual; reported: Annual; proxy: Annual }): { opInc: Annual; restated: number[]; filled: number[] } {
  const out: Annual = new Map(x.reported);
  const restated: number[] = [];
  const filled: number[] = [];
  const margin = (m: Annual, fy: number) => { const v = m.get(fy)?.value; const r = x.revenue.get(fy)?.value; return v !== undefined && r !== undefined && r > 0 ? (v / r) * 100 : undefined; };
  const years = [...x.reported.keys()].filter((fy) => margin(x.reported, fy) !== undefined).sort((a, b) => a - b);
  const overlap = years.filter((fy) => margin(x.proxy, fy) !== undefined);
  if (overlap.length < 3) return { opInc: out, restated, filled };
  const typicalMove = medianOf(years.slice(1).map((fy, i) => Math.abs(margin(x.reported, fy)! - margin(x.reported, years[i])!)));
  const threshold = Math.max(8, 4 * (Number.isFinite(typicalMove) ? typicalMove : 0));
  // A break is a spike: the year differs from each neighbour, in the same direction, by at least the threshold
  // (the latest or earliest year has one neighbour). Requiring both sides stops a lasting change of definition from
  // flagging a run of normal years; lasting changes are handled below as a step.
  const breaks: number[] = [];
  const rep = (fy: number) => margin(x.reported, fy)!;
  const px = (fy: number) => margin(x.proxy, fy)!;
  for (const fy of overlap) {
    const i = years.indexOf(fy);
    const sides = [years[i - 1], years[i + 1]].filter((y): y is number => y !== undefined && margin(x.proxy, y) !== undefined);
    if (!sides.length) continue;
    const moves = sides.map((y) => ({ op: rep(fy) - rep(y), px: px(fy) - px(y) }));
    const sameWay = moves.every((m) => Math.sign(m.op) === Math.sign(moves[0].op));
    if (sameWay && moves.every((m) => Math.abs(m.op) >= threshold && Math.abs(m.px) < 0.4 * Math.abs(m.op))) breaks.push(fy);
  }
  // A lasting change of definition in the latest years: the reported margin steps by the threshold from the years
  // before, every one of those latest years is on the new level, and the rebuild does not step with it. The latest
  // years are then put back on the earlier basis, so the history the model learns from has one definition.
  if (!breaks.length) {
    let best: { k: number; step: number } | null = null;
    for (let k = 2; k <= Math.floor(overlap.length / 2); k += 1) {
      const tail = overlap.slice(-k), head = overlap.slice(0, -k).slice(-3);
      if (head.length < 3) continue;
      const step = medianOf(tail.map(rep)) - medianOf(head.map(rep));
      const pxStep = medianOf(tail.map(px)) - medianOf(head.map(px));
      const allMoved = tail.every((fy) => Math.sign(rep(fy) - medianOf(head.map(rep))) === Math.sign(step) && Math.abs(rep(fy) - medianOf(head.map(rep))) >= threshold / 2);
      if (Math.abs(step) >= threshold && Math.abs(pxStep) < 0.4 * Math.abs(step) && allMoved && (!best || Math.abs(step) >= Math.abs(best.step))) best = { k, step };
    }
    if (best) breaks.push(...overlap.slice(-best.k));
  }
  breaks.sort((a, b) => a - b);
  const clean = overlap.filter((fy) => !breaks.includes(fy));
  const gaps = clean.map((fy) => margin(x.reported, fy)! - margin(x.proxy, fy)!);
  if (gaps.length < 3) return { opInc: out, restated, filled };
  const usualGap = medianOf(gaps);
  const gapSpread = medianOf(gaps.map((g) => Math.abs(g - usualGap)));
  const rebuilt = (fy: number) => ({ end: x.proxy.get(fy)!.end, value: ((margin(x.proxy, fy)! + usualGap) / 100) * x.revenue.get(fy)!.value });
  for (const fy of breaks) { out.set(fy, rebuilt(fy)); restated.push(fy); }
  const lastReported = years.at(-1)!;
  if (gapSpread <= 3) {
    for (const fy of [...x.revenue.keys()].filter((y) => y > lastReported).sort((a, b) => a - b)) {
      if (margin(x.proxy, fy) === undefined) continue;
      out.set(fy, rebuilt(fy)); filled.push(fy);
    }
  }
  return { opInc: out, restated, filled };
}

/**
 * Version 5.16: revenue by fiscal year from several tags, spliced so a change of tag does not look like a change in
 * sales. The current definition is the tag that reports the latest year (ties go to the higher-priority tag); years
 * it lacks come from the other tags in priority order. Where a filling tag and the current one both report some
 * year and differ there by more than 2% (one includes items the other leaves out), the filled years are rescaled by
 * the ratio at the nearest shared year, so growth across the switch is measured on the current definition. Pure.
 */
export function splicedAnnual(series: Annual[]): { values: Annual; spliced: { years: number[]; factor: number }[] } {
  const spliced: { years: number[]; factor: number }[] = [];
  const nonEmpty = series.filter((sr) => sr.size);
  if (!nonEmpty.length) return { values: new Map(), spliced };
  // The current definition is the tag that reports the latest year (ties go to the higher-priority tag).
  const latest = (sr: Annual) => Math.max(...sr.keys());
  const current = nonEmpty.reduce((a, b) => (latest(b) > latest(a) ? b : a));
  const values: Annual = new Map(current);
  for (const sr of nonEmpty) {
    if (sr === current) continue;
    const fill = [...sr.keys()].filter((fy) => !values.has(fy)).sort((a, b) => a - b);
    if (!fill.length) continue;
    const shared = [...sr.keys()].filter((fy) => values.has(fy) && (sr.get(fy)?.value ?? 0) > 0 && (values.get(fy)?.value ?? 0) > 0).sort((a, b) => a - b);
    // Years before the shared years scale at the earliest shared year, years after at the latest, any between at
    // the nearest; with no shared year they are used as reported.
    const factorAt = (anchor: number | undefined) => {
      if (anchor === undefined) return 1;
      const ratio = values.get(anchor)!.value / sr.get(anchor)!.value;
      return Math.abs(ratio - 1) > 0.02 && ratio > 0.5 && ratio < 2 ? ratio : 1;
    };
    const groups = new Map<number, number[]>();
    for (const fy of fill) {
      const anchor = shared.length ? shared.reduce((a, b) => (Math.abs(b - fy) < Math.abs(a - fy) ? b : a)) : undefined;
      const factor = factorAt(anchor);
      values.set(fy, { end: sr.get(fy)!.end, value: sr.get(fy)!.value * factor });
      if (factor !== 1) groups.set(factor, [...(groups.get(factor) ?? []), fy]);
    }
    for (const [factor, ys] of groups) spliced.push({ years: ys, factor });
  }
  return { values, spliced };
}

function unitFacts(cf: CompanyFacts, tag: string, unitPref: string[], tax = "us-gaap"): (Fact & { unit: string })[] {
  const concept = cf.facts?.[tax]?.[tag];
  if (!concept?.units) return [];
  const key = unitPref.find((u) => concept.units[u]) ?? Object.keys(concept.units)[0];
  return (concept.units[key] ?? []).filter((f) => Number.isFinite(f.val) && ANNUAL_FORMS.test(f.form)).map((f) => ({ ...f, unit: key }));
}

/** Full-year (duration) values keyed by fiscal year-end year. Tags are in priority order:
 *  a lower-priority tag only fills years the earlier tags lack. Within a tag the latest filing wins. */
function annualDuration(cf: CompanyFacts, tags: string[], unitPref = ["USD"]): Annual {
  const out: Annual = new Map();
  for (const tag of tags) {
    const best = new Map<number, Fact & { unit: string }>();
    for (const f of unitFacts(cf, tag, unitPref)) {
      if (!f.start) continue;
      const d = days(f.start, f.end);
      if (d < 350 || d > 380) continue;
      const fy = fiscalYearOf(f.end);
      const cur = best.get(fy);
      if (!cur || f.end > cur.end || (f.end === cur.end && f.filed > cur.filed)) best.set(fy, f);
    }
     for (const [fy, f] of best) if (!out.has(fy)) out.set(fy, { end: f.end, value: f.val, sources: [{ tag, form: f.form, filed: f.filed, accession: f.accn, unit: f.unit, provider: "sec" }] });
  }
  return out;
}

/** Balance-sheet (instant) values at fiscal year-ends. */
function annualInstant(cf: CompanyFacts, tags: string[], unitPref = ["USD"]): Annual {
  const out: Annual = new Map();
  for (const tag of tags) {
    const best = new Map<number, Fact & { unit: string }>();
    for (const f of unitFacts(cf, tag, unitPref)) {
      if (f.start) continue;
      const fy = fiscalYearOf(f.end);
      const cur = best.get(fy);
      // Prefer the latest period end in that year (the fiscal year-end), then the latest filing. Two dates within a
      // week of each other are the same year-end: keep the earlier one, so an opening balance dated 1 January (for
      // example after a new accounting standard) does not replace the 31 December balance.
      const sameYearEnd = cur && Math.abs(days(cur.end, f.end)) <= 7;
      if (!cur || (sameYearEnd ? f.end < cur.end : f.end > cur.end) || (f.end === cur.end && f.filed > cur.filed)) best.set(fy, f);
    }
     for (const [fy, f] of best) if (!out.has(fy)) out.set(fy, { end: f.end, value: f.val, sources: [{ tag, form: f.form, filed: f.filed, accession: f.accn, unit: f.unit, provider: "sec" }] });
  }
  return out;
}

function quarterlyDuration(cf: CompanyFacts, tags: string[], unitPref = ["USD"]): QuarterValue[] {
  const out = new Map<string, Fact>();
  for (const tag of tags) {
    const concept = cf.facts?.["us-gaap"]?.[tag];
    const units = concept?.units;
    if (!units) continue;
    const unit = unitPref.find((u) => units[u]) ?? Object.keys(units)[0];
    const bestForTag = new Map<string, Fact>();
    for (const f of units[unit] ?? []) {
      if (!f.start || !/^10-Q(?:\/A)?$/.test(f.form) || !Number.isFinite(f.val)) continue;
      const duration = days(f.start, f.end);
      if (duration < 70 || duration > 110) continue;
      const key = `${f.start}|${f.end}`;
      const prior = bestForTag.get(key);
      if (!prior || f.filed > prior.filed) bestForTag.set(key, f);
    }
    for (const [key, fact] of bestForTag) if (!out.has(key)) out.set(key, fact);
  }
  return [...out.values()]
    .sort((a, b) => a.end.localeCompare(b.end))
    .map((f) => ({ start: f.start!, end: f.end, value: f.val }));
}

const years = (m: Annual) => [...m.keys()].sort((a, b) => a - b);
const get = (m: Annual, fy: number) => m.get(fy)?.value;
const get2 = (m: Annual, fy: number) => m.get(fy);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const stdev = (xs: number[]) => {
  const m = mean(xs);
  if (m === null || xs.length < 3) return null;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
/**
 * How much margins move from year to year, not counting a single one-off year. A plain standard deviation lets one
 * restructuring or write-down year make a steady business look cyclical (Microsoft, Procter & Gamble and Verizon were
 * labelled cyclical on the 2015-2018 backtest dates, probably partly for this reason), which switched them to mid-cycle
 * margins and a 3-year reversion. With 4 or more years, the year farthest from the others is treated as a one-off and
 * left out only if it sits more than max(5 pts, 3 standard deviations) from the median of the other years, the same
 * kind of test readOneOff uses for the latest year. A business whose margins swing every year keeps its full spread. Pure.
 */
export function marginSpread(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x));
  if (v.length < 3) return null;
  const full = stdev(v);
  if (v.length < 4) return full;
  const med = (a: number[]) => { const s = [...a].sort((p, q) => p - q); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const center = med(v);
  let worst = 0;
  v.forEach((x, i) => { if (Math.abs(x - center) > Math.abs(v[worst] - center)) worst = i; });
  const rest = v.filter((_, i) => i !== worst);
  const restSpread = stdev(rest) ?? 0;
  const oneOff = Math.abs(v[worst] - med(rest)) > Math.max(5, 3 * restSpread);
  return oneOff ? restSpread : full;
}
const round = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const cagr = (a?: number, b?: number, n = 1) => (a && b && a > 0 && b > 0 ? (Math.pow(b / a, 1 / n) - 1) * 100 : null);

const REVENUE = [
  "RevenuesNetOfInterestExpense",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "Revenues",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
];

/** Version 5.20: the latest year-to-date operating margin from quarterly reports, for a company with no annual
 *  report yet (a recent listing). Revenue and operating income must cover the same period. Pure. */
export function interimOperatingMargin(cf: CompanyFacts): { pct: number; start: string; end: string; months: number } | null {
  const quarterly = (tag: string) => (cf.facts?.["us-gaap"]?.[tag]?.units?.USD ?? []).filter((f) => f.start && /^10-Q(\/A)?$/.test(f.form) && Number.isFinite(f.val));
  const oi = quarterly("OperatingIncomeLoss");
  if (!oi.length) return null;
  let best: { pct: number; start: string; end: string; months: number } | null = null;
  for (const tag of REVENUE) {
    for (const r of quarterly(tag)) {
      if (!(r.val > 0)) continue;
      const o = oi.find((x) => x.start === r.start && x.end === r.end);
      if (!o) continue;
      const d = days(r.start!, r.end);
      if (!best || r.end > best.end || (r.end === best.end && d > days(best.start, best.end))) {
        best = { pct: (o.val / r.val) * 100, start: r.start!, end: r.end, months: Math.max(1, Math.round(d / 30.44)) };
      }
    }
  }
  return best;
}

export function extractProfile(cf: CompanyFacts, sharesOutstanding: number | null): CompanyProfile {
  const notes: string[] = [];
  const revenueSplice = splicedAnnual(REVENUE.map((tag) => annualDuration(cf, [tag])));
  let revenue = revenueSplice.values;
  for (const s of revenueSplice.spliced) notes.push(`Revenue for ${s.years[0]}${s.years.length > 1 ? `–${s.years.at(-1)}` : ''} came from a different filing tag; it was rescaled by ${s.factor.toFixed(3)}× to match the current definition, so growth is measured on one basis.`);
  const opIncReported = annualDuration(cf, ["OperatingIncomeLoss"]);
  const gross = annualDuration(cf, ["GrossProfit"]);
  const rd = annualDuration(cf, ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"]);
  const pretax = annualDuration(cf, [
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
  ]);
  const taxExp = annualDuration(cf, ["IncomeTaxExpenseBenefit"]);
  const netInc = annualDuration(cf, ["NetIncomeLoss", "ProfitLoss"]);
  const interest = annualDuration(cf, ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"]);
  const assetsForFlag = annualInstant(cf, ["Assets"]);
  const depositsForFlag = annualInstant(cf, ["Deposits"]);
  const loansForFlag = annualInstant(cf, ["LoansAndLeasesReceivableNetReportedAmount", "FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss"]);
  const equityIncome = annualDuration(cf, ["IncomeLossFromEquityMethodInvestments"]);
  const interestIncome = annualDuration(cf, ["InvestmentIncomeInterest", "InvestmentIncomeInterestAndDividend"]);
  // Lenders and insurers: a deposit or loan book (same test as the sector flag below) or earned premiums.
  const latestValue = (m: Annual) => { const y = years(m).at(-1); return y === undefined ? undefined : get(m, y); };
  const assetsNow = latestValue(assetsForFlag);
  const financial = (!!assetsNow && ((latestValue(depositsForFlag) ?? 0) > 0.3 * assetsNow || (latestValue(loansForFlag) ?? 0) > 0.4 * assetsNow))
    || annualDuration(cf, ["PremiumsEarnedNet"]).size > 0;
  if (depositsForFlag.size && !annualDuration(cf,["RevenuesNetOfInterestExpense"]).size) {
    const ni=annualDuration(cf,["InterestIncomeExpenseNet"]), fees=annualDuration(cf,["NoninterestIncome"]);
    const bankRevenue=new Map([...ni].filter(([year,v])=>fees.has(year) && fees.get(year)!.end===v.end).map(([year,v])=>[year,{end:v.end,value:v.value+fees.get(year)!.value}]));
    if(bankRevenue.size) { revenue=bankRevenue;notes.push("Bank revenue uses net interest income plus noninterest income, not customer-contract revenue alone."); }
  }
  const { opInc: opIncFirst, estimatedYears: estimatedOiYears } = operatingIncomeWithFallback({
    reported: opIncReported,
    pretaxAfterEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"]),
    pretaxBeforeEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"]),
    interestExpense: interest, equityIncome, interestIncome, financial,
  });
  // Version 5.16: tag-change guard on the reported series (not needed when every year is already the rebuild).
  let opInc = opIncFirst;
  if (!financial && !estimatedOiYears.length) {
    const guard = guardOperatingIncome({
      revenue, reported: opIncFirst,
      proxy: proxyOperatingIncome({
        pretaxAfterEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"]),
        pretaxBeforeEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"]),
        interestExpense: interest, equityIncome, interestIncome,
      }),
    });
    opInc = guard.opInc;
    if (guard.restated.length) notes.push(`Operating income for ${guard.restated.join(', ')} jumped while pre-tax income did not, which points to a change in how the line was tagged or defined rather than in the business. Those years are rebuilt from pre-tax income on the company's usual basis.`);
    if (guard.filled.length) notes.push(`Operating income is missing from the filings for ${guard.filled.join(', ')} (the line may have moved to a company-specific tag). Those years are rebuilt from pre-tax income, which has tracked the reported figure closely.`);
  }
  if (estimatedOiYears.length) notes.push(`The filings show no operating-income line, so operating income is estimated for ${estimatedOiYears.length} years as pre-tax income + interest expense − income from equity affiliates − interest income. Check it against the income statement.`);
  const eps = annualDuration(cf, ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"], ["USD/shares"]);
  const dps = annualDuration(cf, ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], ["USD/shares"]);

  const equity = annualInstant(cf, ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]);
  const cash = annualInstant(cf, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"]);
  const ltDebt = annualInstant(cf, [
    "LongTermDebtAndCapitalLeaseObligations", "LongTermDebtAndFinanceLeaseObligations",
    "LongTermDebtNoncurrent", "LongTermDebt", "LongTermNotesPayable", "NotesPayableNoncurrent", "LongTermBorrowings",
  ]);
  const currentDebt = annualInstant(cf, [
    "LongTermDebtCurrent", "ShortTermBorrowings", "ShortTermDebt", "CurrentPortionOfLongTermDebt", "CommercialPaperCurrent",
    "NotesPayableCurrent", "DebtCurrent",
  ]);
  const ca = annualInstant(cf, ["AssetsCurrent"]);
  // R18: short-term debt components, for working capital.
  const debtCurrentTotal = annualInstant(cf, ["DebtCurrent"]);
  const ltdCurrentPart = annualInstant(cf, ["LongTermDebtCurrent", "CurrentPortionOfLongTermDebt", "LongTermDebtAndCapitalLeaseObligationsCurrent"]);
  const commercialPaper = annualInstant(cf, ["CommercialPaper", "CommercialPaperCurrent"]);
  const otherShortBorrowings = annualInstant(cf, ["ShortTermBorrowings", "OtherShortTermBorrowings", "ShortTermDebt"]);
  const cl = annualInstant(cf, ["LiabilitiesCurrent"]);
  const liab = annualInstant(cf, ["Liabilities"]);
  const lse = annualInstant(cf, ["LiabilitiesAndStockholdersEquity"]);
  const ocf = annualDuration(cf, ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"]);
  // Oil and gas issuers commonly tag development spending under the industry
  // concept rather than generic PP&E capex. Prefer a single consistent tag
  // that covers the latest fiscal year so older generic observations cannot
  // leave current resource-company cash flow incomplete.
  const capexTargetYear = [...revenue.keys()].sort((a, b) => b - a)[0];
  const capex = [
    "PaymentsToAcquirePropertyPlantAndEquipment",
    "PaymentsToAcquireOtherPropertyPlantAndEquipment",
    "PaymentsToAcquireProductiveAssets",
    "PaymentsToAcquireOilAndGasPropertyAndEquipment",
    "PaymentsToAcquireOilAndGasProperty",
  ].map((tag) => annualDuration(cf, [tag])).find((series) => capexTargetYear != null && series.has(capexTargetYear)) ?? new Map<number, { end: string; value: number }>();
  const assets = annualInstant(cf, ["Assets"]);
  const deposits = annualInstant(cf, ["Deposits"]);
  const loans = annualInstant(cf, ["LoansAndLeasesReceivableNetReportedAmount", "FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss"]);
  const realEstate = annualInstant(cf, ["RealEstateInvestmentPropertyNet"]);
  const sbc = annualDuration(cf, ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"]);
  const dilShares = annualDuration(cf, ["WeightedAverageNumberOfDilutedSharesOutstanding"], ["shares"]);
  const amort = annualDuration(cf, ["AmortizationOfIntangibleAssets", "AmortizationOfAcquiredIntangibleAssets"]);
  const acq = annualDuration(cf, ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesGross"]);
  // Version 5.16: depreciation and the assets it wears out, for the economic-life adjustment in the cash-flow model.
  const depreciationOnly = annualDuration(cf, ["Depreciation", "DepreciationNonproduction"]);
  const dna = annualDuration(cf, ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"]);
  const ppeGross = annualInstant(cf, ["PropertyPlantAndEquipmentGross"]);
  const cip = annualInstant(cf, ["ConstructionInProgressGross"]);
  const land = annualInstant(cf, ["Land"]);

  // Non-cash impairment charges: excluded from the operating margins the model learns from, because a write-down
  // of past acquisitions says nothing about the cash the business earns from here on.
  const impTotal = annualDuration(cf, ["GoodwillAndIntangibleAssetImpairment", "AssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse"]);
  const impGoodwill = annualDuration(cf, ["GoodwillImpairmentLoss"]);
  const impIntang = annualDuration(cf, ["ImpairmentOfIntangibleAssetsExcludingGoodwill", "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived"]);
  const impairment = (fy: number) => Math.max(0, get(impTotal, fy) ?? 0, (get(impGoodwill, fy) ?? 0) + (get(impIntang, fy) ?? 0));
  // R17: restructuring charges (severance, site closures) are treated like impairments: excluded from the margins the
  // model learns from when they are one-offs, averaged in when they recur. The combined "restructuring and asset
  // impairment" tag is not used.
  const restr = annualDuration(cf, ["RestructuringCharges"]);
  const restructuring = (fy: number) => Math.max(0, get(restr, fy) ?? 0);
  // Restructuring charges often include asset write-downs that the impairment tags also report, and the filings do not
  // say how much overlaps, so a year with both counts only the larger of the two: margins may be understated slightly,
  // never flattered by adding the same charge back twice.
  const oneOffCharge = (fy: number) => Math.max(impairment(fy), restructuring(fy));
  const fin = extractFinancials(cf, sharesOutstanding, { netInc, equity, dps, ocf, rd, assets, dilShares });
  // Claims and assets outside operations, for the bridge from business value to shareholder value.
  const lastOf = (m: Annual) => { const y = years(m).at(-1); return y === undefined ? null : round(get(m, y)! / 1e9, 3); };
  const allInstantFacts = (tags: string[]) => tags.flatMap((tag) =>
    Object.values(cf.facts?.["us-gaap"]?.[tag]?.units ?? {}).flat(),
  ).filter((fact) => !fact.start && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(fact.form));
  const latestInstant = (tags: string[]) => allInstantFacts(tags)
    .sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
  const leaseCurrent = latestInstant(["OperatingLeaseLiability"]);
  const leaseB = leaseCurrent ? round(leaseCurrent.val / 1e9, 3) : null;
  // Version 5.20: a claim counts only if it is reported within about 15 months of the latest balance sheet, so warrants
  // redeemed or preferred stock converted years ago (and no longer tagged) are not still subtracted.
  const latestBs = Object.values(cf.facts?.["us-gaap"] ?? {})
    .flatMap((concept) => Object.values(concept.units ?? {}).flat())
    .filter((fact) => !fact.start && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(fact.form))
    .map((fact) => fact.end)
    .sort()
    .at(-1) ?? null;
  const currentOf = (tags: string[]) => {
    const fact = latestInstant(tags);
    return !fact || !latestBs || days(fact.end, latestBs) > 365 ? null : round(fact.val / 1e9, 3);
  };
  const derivLiab = financial ? null : currentOf(["DerivativeLiabilitiesNoncurrent"]);
  const derivAssets = currentOf(["DerivativeAssetsNoncurrent"]) ?? 0;
  const nonmarketableSecurities = currentOf(["OtherLongTermInvestments"]);
  // R21: filing-specific checks come from the adjustments register (adjustments.ts), the same way for every company:
  // verified on the balance sheet checked, carried forward (flagged) to later ones up to the review date while every
  // item the check relied on is still reported, and not applied at all otherwise.
  const adjustment = adjustmentFor(cf.cik);
  const CONVERTIBLE_TAG = "ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue";
  const convertibleLatest = latestInstant([CONVERTIBLE_TAG]);
  const convertibleAtCheck = adjustment?.convertible
    ? allInstantFacts([CONVERTIBLE_TAG]).filter((f) => f.end === adjustment.checkedBalanceSheet).sort((a, b) => b.filed.localeCompare(a.filed))[0]?.val ?? null : null;
  const conversionScale = adjustment?.convertible
    ? convertibleScale(convertibleAtCheck, convertibleLatest && latestBs && convertibleLatest.end === latestBs ? convertibleLatest.val : null) : 1;
  const adjustmentState = adjustmentStatus(adjustment, latestBs, [
    ...(adjustment?.investments ? [latestInstant(["OtherLongTermInvestments"])?.end ?? null] : []),
    // A convertible tagged when checked must still be outstanding now; one never tagged cannot be tracked, so its
    // checked terms apply as on the balance sheet checked.
    ...(adjustment?.convertible ? [conversionScale == null ? null : latestBs] : []),
  ]);
  const investmentStatus = adjustment?.investments ? adjustmentState : "none";
  const convertibleStatus = adjustment?.convertible ? adjustmentState : "none";
  const investmentsChecked = investmentStatus !== "none";
  const convertibleChecked = convertibleStatus !== "none";
  if (adjustment && adjustmentState === "none" && (!financial && adjustment.investments || adjustment.convertible)) {
    notes.push(`Unreconciled long-term/nonmarketable investments: ${adjustment.company}'s investments and convertible claims were checked against the ${adjustment.checkedBalanceSheet} balance sheet (${adjustment.source}), which ${withheldReason(adjustment, latestBs)}. Common-equity fair value is withheld; a missing bridge component must not be treated as zero.`);
  }
  if (adjustment && adjustmentState === "carried") {
    // One warning for the whole entry, whatever items it has, so the data grade shows the check needs a look.
    const items = [!financial && adjustment.investments && "the composition of long-term investments", adjustment.convertible && "the convertible preferred terms"].filter(Boolean).join(" and ");
    if (items) notes.push(`Carried forward: ${adjustment.company}'s filing check (${items}) was made against the ${adjustment.checkedBalanceSheet} balance sheet; the amounts are from the ${latestBs} filing. Re-check by ${adjustment.reviewBy}.`);
  }
  const conversionShares = (b: number) => b * (conversionScale ?? 0);
  const claims = {
    leaseLiabilityB: leaseB,
    nonRecourseDebtB: null,
    minorityInterestB: currentOf(["MinorityInterest"]),
    // Do not add a broad portfolio tag unless a filing check (adjustments register) confirms that the total includes,
    // rather than sits on top of, the equity-method component.
    // A bank's or insurer's investment portfolio is already reflected in common equity,
    // which is the starting point for its excess-return model. It is not a separate
    // enterprise-to-equity bridge adjustment as it is for an operating-company DCF.
    equityInvestmentsB: financial
      ? null
      : investmentsChecked
      ? nonmarketableSecurities
      : nonmarketableSecurities == null
        ? currentOf(["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"])
        : null,
    mandatoryConvertibleSharesLowB: convertibleChecked ? conversionShares(adjustment!.convertible!.lowSharesB) : null,
    mandatoryConvertibleSharesHighB: convertibleChecked ? conversionShares(adjustment!.convertible!.highSharesB) : null,
    // Version 5.20: claims that rank ahead of common shareholders and were missed. Outside investors' redeemable
    // stakes in subsidiaries and preferred stock held outside equity (Applied Digital: $2.0bn and $0.2bn), preferred
    // stock in equity, and non-current derivative liabilities, which for a company like IonQ are warrants ($3.05bn)
    // that a loss-maker's diluted share count leaves out. Lenders and insurers excluded: derivatives are their trade.
    redeemableNciB: currentOf(["RedeemableNoncontrollingInterestEquityCarryingAmount"]),
    preferredB: (() => {
      const temp = currentOf(["TemporaryEquityCarryingAmountAttributableToParent"]);
      // R21: preferred stock counted as conversion shares is not also subtracted as a claim.
      const counted = convertibleChecked ? Math.max(0, currentOf([CONVERTIBLE_TAG]) ?? 0) : 0;
      const perm = currentOf(["PreferredStockValue"]);
      return temp == null && perm == null ? null : round(Math.max(0, temp ?? 0) + Math.max(0, (perm ?? 0) - counted), 3);
    })(),
    // Net of non-current derivative assets, so a hedge book that sits on both sides (utilities, producers, airlines)
    // is not counted one-sided; only a net liability is a claim.
    derivativeLiabilitiesB: derivLiab == null ? null : round(Math.max(0, derivLiab - Math.max(0, derivAssets)), 3),
    // R17: unfunded pension and retiree-health plans are debt-like: future cash the company owes former employees. The
    // balance sheet recognizes each plan's funded status, so the deficit is the recognized liability less recognized
    // plan assets. Contributions are tax-deductible, so the claim is taken after tax at the 21% U.S. federal rate.
    // Lenders and insurers excluded, as for derivatives.
    pensionDeficitB: financial ? null : (() => {
      const nonCurrent = currentOf(["LiabilityDefinedBenefitPlanNoncurrent"]) ?? currentOf(["PensionAndOtherPostretirementDefinedBenefitPlansLiabilitiesNoncurrent"])
        ?? (() => { const pen = currentOf(["DefinedBenefitPensionPlanLiabilitiesNoncurrent"]); const opeb = currentOf(["OtherPostretirementDefinedBenefitPlanLiabilitiesNoncurrent"]);
          return pen == null && opeb == null ? null : (pen ?? 0) + (opeb ?? 0); })();
      const current = currentOf(["LiabilityDefinedBenefitPlanCurrent"]) ?? currentOf(["PensionAndOtherPostretirementDefinedBenefitPlansCurrentLiabilities"]) ?? currentOf(["DefinedBenefitPensionPlanLiabilitiesCurrent"]);
      if (nonCurrent == null && current == null) return null;
      const planAssets = currentOf(["AssetsForPlanBenefitsDefinedBenefitPlan"]) ?? currentOf(["DefinedBenefitPlanAssetsForPlanBenefitsNoncurrent"]) ?? 0;
      return round(Math.max(0, (nonCurrent ?? 0) + (current ?? 0) - planAssets) * (1 - 0.21), 3);
    })(),
    // Version 5.21: revenue already contracted but not yet delivered (remaining performance obligations), for the
    // backlog check against the forecast. Current figures only, like the claims.
    backlogB: currentOf(["RevenueRemainingPerformanceObligation"]),
  };
  if (nonmarketableSecurities != null && nonmarketableSecurities >= 0.1) {
    notes.push(financial
      ? `Other long-term investments of $${nonmarketableSecurities.toFixed(3)}bn are part of the financial company's investment portfolio and are already reflected in common equity used by the equity model; they are not added separately.`
      : investmentsChecked
      ? `Nonmarketable investments of $${nonmarketableSecurities.toFixed(3)}bn are added once to the equity bridge at carrying value: ${adjustment!.investments!.description}. Carrying value is not a quoted fair value. A 25% recovery haircut would reduce common equity by $${(nonmarketableSecurities * 0.25).toFixed(2)}bn before tax; no unsupported haircut is applied.`
      : `Unreconciled long-term/nonmarketable investments of $${nonmarketableSecurities.toFixed(2)}bn are reported, but neither this balance nor a separate equity-method component is added to the equity bridge; verify overlap and any tax or realization effects.`);
  }
  const convertiblePreferred = currentOf(["ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue"]);
  if (convertiblePreferred != null && convertiblePreferred >= 0.1) {
    notes.push(convertibleChecked
      ? `Preferred conversion approximation: the reported carrying amount is $${convertiblePreferred.toFixed(2)}bn; ${adjustment!.convertible!.description}. The share count uses the upper contractual conversion range (${conversionShares(adjustment!.convertible!.lowSharesB).toFixed(3)}–${conversionShares(adjustment!.convertible!.highSharesB).toFixed(3)}bn shares) before any capped-call offset${conversionScale != null && conversionScale < 0.999 ? `, scaled to the ${Math.round(conversionScale * 100)}% of the preferred still outstanding (carrying amount now against the ${adjustment!.checkedBalanceSheet} balance sheet)` : ""}. The preferred amount is not also subtracted as debt. This approximates conversion as occurring today; preferred dividends before conversion are not separately modeled.${convertibleStatus === "carried" ? ` Terms checked against the ${adjustment!.checkedBalanceSheet} balance sheet and carried forward; re-check by ${adjustment!.reviewBy}.` : ""}`
      : `Mandatory convertible preferred stock of $${convertiblePreferred.toFixed(2)}bn is reported, but its conversion treatment is not reconciled with the diluted share count; do not subtract it and count conversion shares at the same time.`);
  }
  const revYears = years(revenue);
  const last = revYears.at(-1);
  if (last === undefined) {
    const interim = interimOperatingMargin(cf);
    return {
      historyYears: fin.years, revenueHistory: [], operatingMarginHistory: [], quarterlyOperatingMarginHistory: [], roicHistory: [],
      operatingMarginPct: interim ? round(interim.pct, 1) : null, operatingMarginEstimated: false, debtUnverified: false, operatingMarginVolatilityPts: null, grossMarginPct: null, rdIntensityPct: null,
      effectiveTaxPct: null, taxHistory: [], salesToCapital: null, roicPct: null, roicAvgPct: null, revenueCagr5yPct: null, revenueCagr10yPct: null,
      eps3yrAvg: null, eps3yrAvgTenYearsAgo: null, profitableYearsOf10: null, dividendYears: null, bookValuePerShare: null,
      currentAssetsB: null, currentLiabilitiesB: null, totalLiabilitiesB: null, longTermDebtB: null, interestCoverage: null,
      operatingCashFlowB: null, capexB: null, freeCashFlowB: null, fcfPositiveYearsOf5: null, revenueGrowth1yPct: null, sectorFlag: null,
      stockCompB: null, stockCompPctRevenue: null, freeCashFlowAfterStockCompB: null, dilutedSharesCagr3yPct: null, dilutedShareHistory: [], operatingMarginAvg10yPct: null,
      amortizationPctRevenue: null, adjustedOperatingMarginPct: null, acquisitionsHistory: [], acquisitionsPctRevenue3y: null, salesToCapitalHistory: [], salesToCapitalExAcquisitions: null, depreciationPctRevenue: null, depreciableAssetsB: null,
      financials: fin, ...claims,
      notes: [...notes, "No annual revenue history found in SEC data.", ...(interim ? [`Operating margin (${round(interim.pct, 1)}%) is from the latest quarterly report, ${interim.months} months to ${interim.end}; there is no annual report yet, so it is provisional.`] : [])],
    };
  }
  const recent = revYears.filter((fy) => fy > last - 10);

  // Impairments are excluded as one-off write-downs. When they recur (3+ of the last 10 years), they are a cost of
  // the company's acquisition strategy, so their long-run average is charged every year instead of being ignored.
  const impYearsAll = recent.filter((fy) => oneOffCharge(fy) > 0 && get(revenue, fy) && oneOffCharge(fy) / get(revenue, fy)! > 0.01);
  const recurringImp = impYearsAll.length >= 3;
  const impAvgPct = recurringImp ? recent.reduce((a, fy) => a + oneOffCharge(fy), 0) / recent.reduce((a, fy) => a + (get(revenue, fy) ?? 0), 0) : 0;
  const normOi = (fy: number) => { const o = get(opInc, fy); return o === undefined ? undefined : o + oneOffCharge(fy) - impAvgPct * (get(revenue, fy) ?? 0); };
  const restructuringYears = impYearsAll.filter((fy) => restructuring(fy) > 0);

  // Margins
  const marginHist: YearValue[] = recent
    .filter((fy) => get(opInc, fy) !== undefined)
    .map((fy): YearValue | null => {
      const rev = get(revenue, fy);
      const value = calculateOperatingMarginPct(normOi(fy), rev);
      return value == null ? null : {
        fy, end: revenue.get(fy)!.end, value,
        sources: [...(opInc.get(fy)?.sources ?? []), ...(revenue.get(fy)?.sources ?? [])],
      };
    })
    .filter((row): row is YearValue => row !== null);
  const quarterlyRevenue = quarterlyDuration(cf, REVENUE);
  const quarterlyOi = quarterlyDuration(cf, ["OperatingIncomeLoss"]);
  const quarterlyOperatingMarginHistory: QuarterValue[] = quarterlyRevenue.flatMap((r) => {
    const oi = quarterlyOi.find((x) => x.start === r.start && x.end === r.end);
    return oi && r.value !== 0 ? [{ start: r.start, end: r.end, value: round((oi.value / r.value) * 100)! }] : [];
  }).slice(-20);
  const chargeKind = restructuringYears.length ? "Impairment and restructuring charges" : "Impairment charges";
  if (recurringImp) notes.push(`${chargeKind} recur (${impYearsAll.join(", ")}), so instead of excluding them, their ${recent.length}-year average of ${(impAvgPct * 100).toFixed(1)}% of revenue is charged against every year's operating margin.`);
  else if (impYearsAll.length) notes.push(restructuringYears.length
    ? `Operating margins exclude one-off impairment and restructuring charges in ${impYearsAll.join(", ")} (write-downs and reorganization costs, not ongoing costs).`
    : `Operating margins exclude non-cash impairment charges in ${impYearsAll.join(", ")} (write-downs of past acquisitions or assets, not ongoing costs).`);
  const last5Margins = marginHist.slice(-5).map((m) => m.value);

  // Effective tax rate: 3-year average, clamped to a sustainable range.
  const taxRates = recent.slice(-3)
    .map((fy) => { const p = get(pretax, fy); const t = get(taxExp, fy); return p && p > 0 && t !== undefined ? (t / p) * 100 : null; })
    .filter((x): x is number => x !== null);
  const taxAvg = mean(taxRates);
  const taxHistory: YearValue[] = recent.slice(-3).flatMap((fy) => {
    const p = pretax.get(fy), tax = taxExp.get(fy);
    return p && p.value > 0 && tax ? [{
      fy, end: p.end, value: (tax.value / p.value) * 100,
      sources: [...(tax.sources ?? []), ...(p.sources ?? [])],
    }] : [];
  });
  const effectiveTaxPct = taxAvg === null ? null : Math.min(35, Math.max(5, taxAvg));
  const t = (effectiveTaxPct ?? 21) / 100;
  if (taxAvg !== null && (taxAvg < 5 || taxAvg > 35)) notes.push(`Effective tax rate averaged ${taxAvg.toFixed(1)}%; clamped to ${effectiveTaxPct}% as a sustainable rate.`);

  // Invested capital = equity + debt − cash − non-operating investments (version 5.14).
  // Only capital used in operations counts. Marketable securities (short- and long-term) and stakes in companies that
  // are not consolidated are valued separately in the bridge to share value (they are added with cash, or netted in
  // the other claims), so they are taken out here too. Left in, a company building up (or spending down) a securities
  // pile looked as if it were reinvesting heavily (or not at all), which distorted sales-to-capital, return on
  // capital and the moat evidence. Operating income already excludes the income these assets earn. Lenders and
  // insurers are unchanged: their securities are part of the business.
  const stInvestments = annualInstant(cf, ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"]);
  const ltSecurities = annualInstant(cf, ["MarketableSecuritiesNoncurrent", "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent", "HeldToMaturitySecuritiesNoncurrent"]);
  const equityStakes = annualInstant(cf, ["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"]);
  // Version 5.20: a single "long-term investments" line, less equity-method stakes, as the bridge counts it (sec.ts).
  const ltInvestments = annualInstant(cf, ["LongTermInvestments"]);
  const ltNonOperating = (fy: number) => get(ltSecurities, fy) ?? Math.max(0, (get(ltInvestments, fy) ?? 0) - (get(equityStakes, fy) ?? 0));
  const nonOperatingInvestments = (fy: number) => financial ? 0
    : Math.max(0, get(stInvestments, fy) ?? 0) + Math.max(0, ltNonOperating(fy)) + Math.max(0, get(equityStakes, fy) ?? 0);
  const investedCapital = (fy: number) => {
    const e = get(equity, fy);
    if (e === undefined) return undefined;
    return e + (get(ltDebt, fy) ?? 0) + (get(currentDebt, fy) ?? 0) - (get(cash, fy) ?? 0) - nonOperatingInvestments(fy);
  };
  const roicHist: YearValue[] = recent
    .map((fy) => {
      const oi = normOi(fy);
      const ic = investedCapital(fy - 1) ?? investedCapital(fy);
      return oi !== undefined && ic !== undefined && ic > 0 ? { fy, end: revenue.get(fy)!.end, value: ((oi * (1 - t)) / ic) * 100 } : null;
    })
    .filter((x): x is YearValue => x !== null);
  const nonpositiveInvestedCapitalYears = recent
    .filter((fy) => { const ic = investedCapital(fy); return ic !== undefined && ic <= 0; });
  if (nonpositiveInvestedCapitalYears.length) {
    notes.push(`Book invested capital was zero or negative in FY${nonpositiveInvestedCapitalYears.join(', FY')} and those years are excluded from return on capital. This identifies a denominator issue; it does not by itself establish buybacks as the cause.`);
  }

  // Sales-to-capital: revenue added per dollar of capital added over 3 years.
  let salesToCapital: number | null = null;
  const icNow = investedCapital(last);
  const icThen = investedCapital(last - 3);
  const revNow = get(revenue, last);
  const revThen = get(revenue, last - 3);
  if (icNow !== undefined && icThen !== undefined && revNow !== undefined && revThen !== undefined && icNow - icThen > 0 && revNow - revThen > 0) {
    salesToCapital = (revNow - revThen) / (icNow - icThen);
  } else if (icNow !== undefined && icNow > 0 && revNow !== undefined) {
    salesToCapital = revNow / icNow;
    notes.push("Average revenue ÷ invested capital is descriptive only because capital did not grow over the last 3 years. The valuation uses valid rolling incremental history instead, or leaves the DCF input blank.");
  }
  if (salesToCapital !== null) salesToCapital = Math.min(10, Math.max(0.2, salesToCapital));

  // Rolling 3-year sales-to-capital for each recent year, to show whether the latest figure is typical.
  const s2cAt = (fy: number) => {
    const a = investedCapital(fy), b = investedCapital(fy - 3), r1 = get(revenue, fy), r0 = get(revenue, fy - 3);
    if (a === undefined || b === undefined || r1 === undefined || r0 === undefined || a - b <= 0 || r1 - r0 <= 0) return null;
    return (r1 - r0) / (a - b);
  };
  const salesToCapitalHistory: YearValue[] = recent.slice(-6)
    .map((fy) => { const v = s2cAt(fy); return v === null ? null : { fy, end: revenue.get(fy)!.end, value: round(Math.min(10, v))! }; })
    .filter((x): x is YearValue => x !== null);

  // Acquisitions: cash paid for businesses. Invested capital already includes what was bought,
  // so the reported sales-to-capital counts acquisitions as reinvestment; the ex-acquisitions
  // figure shows how efficiently the business grows on its own spending.
  const acqLast3 = [last, last - 1, last - 2].map((fy) => get(acq, fy) ?? 0);
  const acqSum3 = acqLast3.reduce((a, b) => a + b, 0);
  const revSum3 = [last, last - 1, last - 2].map((fy) => get(revenue, fy) ?? 0).reduce((a, b) => a + b, 0);
  let salesToCapitalExAcquisitions: number | null = null;
  if (acq.size && icNow !== undefined && icThen !== undefined && revNow !== undefined && revThen !== undefined && revNow - revThen > 0) {
    const organicCapital = icNow - icThen - acqSum3;
    if (organicCapital > 0) salesToCapitalExAcquisitions = Math.min(10, (revNow - revThen) / organicCapital);
  }

  // Earnings record
  const epsYears = years(eps);
  const epsLast = epsYears.at(-1);
  const epsAvg = (end: number) => {
    const xs = [end, end - 1, end - 2].map((fy) => get(eps, fy)).filter((x): x is number => x !== undefined);
    return xs.length === 3 ? mean(xs) : null;
  };
  const eps3yrAvg = epsLast !== undefined ? epsAvg(epsLast) : null;
  const eps3yrAvgTenYearsAgo = epsLast !== undefined ? epsAvg(epsLast - 9) : null;
  const niYears = years(netInc).filter((fy) => fy > last - 10);
  const profitableYearsOf10 = niYears.length ? niYears.filter((fy) => get(netInc, fy)! > 0).length : null;
  if (niYears.length && niYears.length < 10) notes.push(`Only ${niYears.length} fiscal years of net income are available in structured SEC data${niYears.length ? ` (FY${niYears[0]}–FY${niYears.at(-1)})` : ''}; no missing years are estimated.`);

  let dividendYears: number | null = null;
  const dpsYears = years(dps);
  if (dpsYears.length) {
    dividendYears = 0;
    for (let fy = dpsYears.at(-1)!; get(dps, fy) !== undefined && get(dps, fy)! > 0; fy -= 1) dividendYears += 1;
    if (dividendYears === dpsYears.length) notes.push(`Dividend record counts the ${dividendYears} years available in SEC data (structured filings start around 2009); the true record may be longer.`);
  }

  // Balance sheet at latest year-end
  const bsYear = years(equity).at(-1);
  const liabilities = bsYear === undefined ? undefined
    : get(liab, bsYear) ?? (get(lse, bsYear) !== undefined && get(equity, bsYear) !== undefined ? get(lse, bsYear)! - get(equity, bsYear)! : undefined);
  const lastInterest = get(interest, last);
  const lastOi = get(opInc, last);

  const billions = (v?: number) => (v === undefined ? null : round(v / 1e9, 3));
  // R18: non-cash working capital at a year end; undefined when current assets or liabilities are not reported. All
  // short-term debt is taken out of current liabilities: the total when it is tagged, else the current portion of
  // long-term debt plus commercial paper plus other short-term borrowings (each tagged separately, so none counts twice).
  const nwc = (fy: number) => {
    const a = get(ca, fy), l = get(cl, fy);
    if (a === undefined || l === undefined) return undefined;
    const total = get(debtCurrentTotal, fy);
    const shortDebt = total !== undefined ? total
      : (get(ltdCurrentPart, fy) ?? 0) + (get(commercialPaper, fy) ?? 0) + (get(otherShortBorrowings, fy) ?? 0);
    return (a - (get(cash, fy) ?? 0) - Math.max(0, get(stInvestments, fy) ?? 0)) - (l - Math.max(0, shortDebt));
  };

  // Cash generation: operating cash flow minus capital spending.
  const fcfAt = (fy: number) => { const o = get(ocf, fy); return o === undefined ? undefined : o - (get(capex, fy) ?? 0); };
  const operatingSources = (fy: number): PeriodSource[] => {
    const dnaRows = get(dna, fy) !== undefined ? [dna] : [depreciationOnly, amort];
    const debtRows = get(debtCurrentTotal, fy) !== undefined ? [debtCurrentTotal] : [ltdCurrentPart, commercialPaper, otherShortBorrowings];
    const rows = [revenue, opInc, ...dnaRows, capex, ca, cl, cash, stInvestments, ...debtRows, acq];
    const all = rows.flatMap((row) => (row.get(fy) as { sources?: PeriodSource[] } | undefined)?.sources ?? []);
    return all.filter((source, index) => all.findIndex((candidate) =>
      candidate.provider === source.provider && candidate.tag === source.tag && candidate.form === source.form
      && candidate.filed === source.filed && candidate.accession === source.accession) === index);
  };
  const fcfYears = recent.slice(-5).filter((fy) => fcfAt(fy) !== undefined);
  const lastOcf = get(ocf, last);
  const lastCapex = get(capex, last);

  // Sector flags for business models this tool does not value well.
  const assetYear = years(assets).at(-1);
  const totalAssets = assetYear === undefined ? undefined : get(assets, assetYear);
  const dep = assetYear === undefined ? undefined : get(deposits, assetYear);
  const ln = assetYear === undefined ? undefined : get(loans, assetYear);
  const re = assetYear === undefined ? undefined : get(realEstate, assetYear);
  let sectorFlag: "bank" | "reit" | null = null;
  if (totalAssets && ((dep ?? 0) > 0.3 * totalAssets || (ln ?? 0) > 0.4 * totalAssets)) sectorFlag = "bank";
  else if (totalAssets && (re ?? 0) > 0.5 * totalAssets) sectorFlag = "reit";
  const totalLiabilitiesB = billions(liabilities);
  const currentLiabilitiesB = bsYear === undefined ? null : billions(get(cl, bsYear));
  const longTermDebtB = bsYear === undefined ? null : billions((get(ltDebt, bsYear) ?? 0) + (get(currentDebt, bsYear) ?? 0));
  const nonCurrentLiabilitiesB = totalLiabilitiesB != null && currentLiabilitiesB != null ? Math.max(0, totalLiabilitiesB - currentLiabilitiesB) : null;
  const instantForBsYear = (tags: string[]) => allInstantFacts(tags)
    .filter((fact) => bsYear !== undefined && fiscalYearOf(fact.end) === bsYear)
    .sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed))
    .at(-1);
  const leaseNoncurrent = instantForBsYear(["OperatingLeaseLiabilityNoncurrent"]);
  const leaseTotal = instantForBsYear(["OperatingLeaseLiability"]);
  const leaseCurrentForYear = instantForBsYear(["OperatingLeaseLiabilityCurrent"]);
  const operatingLeaseNoncurrentB = leaseNoncurrent
    ? leaseNoncurrent.val / 1e9
    : leaseTotal
      ? Math.max(0, leaseTotal.val - (leaseCurrentForYear?.val ?? 0)) / 1e9
      : 0;
  // Operating-lease liabilities are not borrowings: excluding them prevents lease-heavy retailers from being
  // flagged as if a large, current debt balance were missing from the filing.
  const otherNonCurrentLiabilitiesB = nonCurrentLiabilitiesB == null
    ? null
    : Math.max(0, nonCurrentLiabilitiesB - operatingLeaseNoncurrentB);
  const debtUnverified = longTermDebtB != null && otherNonCurrentLiabilitiesB != null
    && otherNonCurrentLiabilitiesB >= 1 && longTermDebtB < otherNonCurrentLiabilitiesB * 0.2;
  if (debtUnverified) {
    notes.push(`Reported long-term borrowings ($${longTermDebtB.toFixed(2)}bn) are unusually small versus non-current liabilities excluding operating leases (about $${otherNonCurrentLiabilitiesB!.toFixed(2)}bn). Verify debt tags in the latest filing; liabilities are not treated as debt.`);
  }
  return {
    historyYears: recent.length,
    revenueHistory: recent.map((fy) => ({ fy, end: revenue.get(fy)!.end, value: round(get(revenue, fy)! / 1e9, 3)!, sources: revenue.get(fy)?.sources })),
    operatingMarginHistory: marginHist.map((m) => ({ ...m, value: round(m.value)! })),
    operatingMarginEstimated: estimatedOiYears.length > 0,
    debtUnverified,
    quarterlyOperatingMarginHistory,
    roicHistory: roicHist.map((m) => ({ ...m, value: round(m.value)! })),
    operatingMarginPct: round(marginHist.at(-1)?.value),
    operatingMarginVolatilityPts: round(marginSpread(last5Margins)),
    grossMarginPct: get(gross, last) !== undefined && revNow ? round((get(gross, last)! / revNow) * 100) : null,
    rdIntensityPct: get(rd, last) !== undefined && revNow ? round((get(rd, last)! / revNow) * 100) : null,
    effectiveTaxPct: round(effectiveTaxPct),
    taxHistory,
    salesToCapital: round(salesToCapital),
    roicPct: round(roicHist.at(-1)?.value),
    roicAvgPct: round(mean(roicHist.slice(-5).map((r) => r.value))),
    revenueCagr5yPct: round(cagr(get(revenue, last - 5), revNow, 5)),
    revenueCagr10yPct: round(cagr(get(revenue, last - 10), revNow, 10)),
    eps3yrAvg: round(eps3yrAvg),
    eps3yrAvgTenYearsAgo: round(eps3yrAvgTenYearsAgo),
    profitableYearsOf10,
    dividendYears,
    bookValuePerShare: bsYear !== undefined && sharesOutstanding && sharesOutstanding > 0 ? round(get(equity, bsYear)! / sharesOutstanding) : null,
    currentAssetsB: bsYear === undefined ? null : billions(get(ca, bsYear)),
    currentLiabilitiesB,
    totalLiabilitiesB,
    longTermDebtB,
    interestCoverage: lastOi !== undefined && lastInterest && lastInterest > 0 ? round(lastOi / lastInterest, 1) : null,
    operatingCashFlowB: billions(lastOcf),
    capexB: billions(lastCapex),
    freeCashFlowB: lastOcf === undefined ? null : billions(lastOcf - (lastCapex ?? 0)),
    fcfPositiveYearsOf5: fcfYears.length ? fcfYears.filter((fy) => fcfAt(fy)! > 0).length : null,
    revenueGrowth1yPct: round(cagr(get(revenue, last - 1), revNow, 1)),
    sectorFlag,
    stockCompB: billions(get(sbc, last)),
    stockCompPctRevenue: get(sbc, last) !== undefined && revNow ? round((get(sbc, last)! / revNow) * 100) : null,
    freeCashFlowAfterStockCompB: lastOcf === undefined ? null : billions(lastOcf - (lastCapex ?? 0) - (get(sbc, last) ?? 0)),
    dilutedSharesCagr3yPct: round(cagr(get(dilShares, last - 3), get(dilShares, last), 3)),
    dilutedShareHistory: years(dilShares).filter((fy) => fy >= last - 3 && fy <= last).map((fy) => ({
      fy, end: dilShares.get(fy)!.end, value: round(dilShares.get(fy)!.value / 1e9, 3)!, sources: dilShares.get(fy)?.sources,
    })),
    operatingMarginAvg10yPct: round(mean(marginHist.map((m) => m.value))),
    amortizationPctRevenue: get(amort, last) !== undefined && revNow ? round((get(amort, last)! / revNow) * 100) : null,
    // Depreciation alone when tagged; otherwise depreciation and amortization less the amortization of intangibles.
    depreciationPctRevenue: (() => {
      const dep = get(depreciationOnly, last) ?? (get(dna, last) !== undefined ? get(dna, last)! - (get(amort, last) ?? 0) : undefined);
      return dep !== undefined && dep > 0 && revNow ? round((dep / revNow) * 100) : null;
    })(),
    depreciableAssetsB: (() => {
      const g = get(ppeGross, last);
      if (g === undefined || g <= 0) return null;
      const inService = g - Math.max(0, get(cip, last) ?? 0) - Math.max(0, get(land, last) ?? 0);
      return inService > 0 ? round(inService / 1e9, 3) : null;
    })(),
    adjustedOperatingMarginPct: get(amort, last) !== undefined && revNow && lastOi !== undefined ? round(((lastOi + get(amort, last)!) / revNow) * 100) : null,
    acquisitionsHistory: recent.slice(-8).filter((fy) => get(acq, fy) !== undefined).map((fy) => ({ fy, end: revenue.get(fy)!.end, value: round(get(acq, fy)! / 1e9, 3)!, sources: acq.get(fy)?.sources })),
    acquisitionsPctRevenue3y: acq.size && revSum3 > 0 ? round((acqSum3 / revSum3) * 100) : null,
    salesToCapitalHistory,
    salesToCapitalExAcquisitions: round(salesToCapitalExAcquisitions),
    operatingHistory: recent.slice(-8).map((fy) => {
      const d = get(dna, fy) ?? (get(depreciationOnly, fy) !== undefined ? get(depreciationOnly, fy)! + (get(amort, fy) ?? 0) : undefined);
      return { fy, end: revenue.get(fy)!.end, revenueB: billions(get(revenue, fy))!, ebitB: billions(get(opInc, fy)), dnaB: billions(d), capexB: billions(get(capex, fy)), nwcB: billions(nwc(fy)), sources: operatingSources(fy) };
    }),
    nwcPctRevenue: (() => { const w = nwc(last); return w !== undefined && revNow ? round((w / revNow) * 100) : null; })(),
    qualityHistory: (() => {
      // The first tag that reports the latest fiscal year, used for every year.
      const oneTag = (tags: string[], instant: boolean): Annual => {
        for (const t of tags) { const m = instant ? annualInstant(cf, [t]) : annualDuration(cf, [t]); if (m.has(last)) return m; }
        return new Map();
      };
      const receivables = oneTag(["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsNotesAndLoansReceivableNetCurrent"], true);
      const inventory = oneTag(["InventoryNet"], true);
      const payables = oneTag(["AccountsPayableCurrent", "AccountsPayableTradeCurrent"], true);
      const cogs = oneTag(["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"], false);
      const ocfOne = oneTag(["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], false);
      const netIncOne = oneTag(["NetIncomeLoss", "ProfitLoss"], false);
      // Depreciation of property: the depreciation tag when it reports the latest year, else total depreciation and
      // amortization less amortization of intangibles; one definition, and one tag per item, for every year.
      const depOne = oneTag(["Depreciation", "DepreciationNonproduction"], false);
      const dnaOne = oneTag(["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"], false);
      const amortOne = oneTag(["AmortizationOfIntangibleAssets", "AmortizationOfAcquiredIntangibleAssets"], false);
      const depreciationOf = (fy: number) => (depOne.size ? get(depOne, fy)
        : get(dnaOne, fy) !== undefined ? get(dnaOne, fy)! - Math.max(0, get(amortOne, fy) ?? 0) : undefined);
      return recent.slice(-5).map((fy) => ({ fy, end: revenue.get(fy)!.end, revenueB: billions(get(revenue, fy))!, cogsB: billions(get(cogs, fy)),
        receivablesB: billions(get(receivables, fy)), inventoryB: billions(get(inventory, fy)), payablesB: billions(get(payables, fy)),
        ocfB: billions(get(ocfOne, fy)), netIncomeB: billions(get(netIncOne, fy)), depreciationB: billions(depreciationOf(fy)),
        ppeInServiceB: (() => { const g = get(ppeGross, fy); if (g === undefined || g <= 0) return null; const v = g - Math.max(0, get(cip, fy) ?? 0) - Math.max(0, get(land, fy) ?? 0); return v > 0 ? billions(v) : null; })() }));
    })(),
    financials: fin, ...claims,
    notes,
  };
}

type Shared = { netInc: Annual; equity: Annual; dps: Annual; ocf: Annual; rd: Annual; assets: Annual; dilShares: Annual };

/** Figures for equity-, property- and cash-based valuation, from filings only. */
export function extractFinancials(cf: CompanyFacts, sharesOutstanding: number | null, x: Shared): FinancialsBlock {
  const notes: string[] = [];
  const preferred = annualInstant(cf, ["PreferredStockValue", "PreferredStockValueOutstanding", "PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount"]);
  const niCommonTagged = annualDuration(cf, ["NetIncomeLossAvailableToCommonStockholdersBasic"]);
  const prefDiv = annualDuration(cf, ["PreferredStockDividendsIncomeStatementImpact", "DividendsPreferredStock", "PreferredStockDividendsAndOtherAdjustments"]);
  const goodwill = annualInstant(cf, ["Goodwill"]);
  const intangibles = annualInstant(cf, ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"]);
  const divPaid = annualDuration(cf, ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"]);
  const buybacks = annualDuration(cf, ["PaymentsForRepurchaseOfCommonStock"]);
  const dep = annualDuration(cf, ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"]);
  const gains = annualDuration(cf, ["GainsLossesOnSalesOfInvestmentRealEstate", "GainLossOnSaleOfProperties", "GainLossOnSaleOfRealEstateInvestmentProperty", "GainLossOnDispositionOfAssets1", "GainLossOnDispositionOfAssets"]);
  const impair = annualDuration(cf, ["ImpairmentOfRealEstate", "RealEstateImpairmentCharges", "AssetImpairmentCharges"]);
  const capImp = annualDuration(cf, ["PaymentsForCapitalImprovements"]);
  const b = (v?: number) => (v === undefined ? null : round(v / 1e9, 3));

  // Common equity = shareholders' equity less preferred stock.
  const eqYears = years(x.equity).slice(-11);
  const commonEq: Annual = new Map();
  for (const fy of eqYears) commonEq.set(fy, { end: x.equity.get(fy)!.end, value: get(x.equity, fy)! - (get(preferred, fy) ?? 0) });
  const niCommon = (fy: number) => get(niCommonTagged, fy) ?? (get(x.netInc, fy) !== undefined ? get(x.netInc, fy)! - (get(prefDiv, fy) ?? 0) : undefined);
  const roe: YearValue[] = [];
  for (const fy of eqYears) {
    const ni = niCommon(fy), e1 = get(commonEq, fy), e0 = get(commonEq, fy - 1);
    const avg = e0 !== undefined && e1 !== undefined ? (e0 + e1) / 2 : e1;
    if (ni !== undefined && avg !== undefined && avg > 0) roe.push({ fy, end: commonEq.get(fy)!.end, value: round((ni / avg) * 100)! });
  }
  const lastEq = eqYears.at(-1);
  const sum3 = (f: (fy: number) => number | undefined, end: number) => {
    const xs = [end, end - 1, end - 2].map(f);
    return xs.every((v) => v !== undefined) ? (xs as number[]).reduce((a, c) => a + c, 0) : undefined;
  };
  const ni3 = lastEq !== undefined ? sum3(niCommon, lastEq) : undefined;
  const div3 = lastEq !== undefined && divPaid.size ? sum3((fy) => get(divPaid, fy) ?? 0, lastEq) : undefined;
  const bb3 = lastEq !== undefined ? sum3((fy) => get(buybacks, fy) ?? 0, lastEq) : undefined;
  const payoutPct3y = ni3 && ni3 > 0 && div3 !== undefined ? Math.min(150, ((div3 + (bb3 ?? 0)) / ni3) * 100) : null;
  const dividendPayoutPct3y = ni3 && ni3 > 0 && div3 !== undefined ? Math.min(150, (div3 / ni3) * 100) : null;
  const eqNow = lastEq !== undefined ? get(commonEq, lastEq) : undefined;
  const eq5 = lastEq !== undefined ? get(commonEq, lastEq - 5) : undefined;
  const gw = lastEq !== undefined ? get(goodwill, lastEq) : undefined;
  const ia = lastEq !== undefined ? get(intangibles, lastEq) : undefined;

  // Funds from operations (the property-income measure REITs report), per share where shares are known.
  const ffo: YearValue[] = [];
  const ffoPs: YearValue[] = [];
  const affoPs: YearValue[] = [];
  const depYears = years(dep);
  for (const fy of depYears.filter((y) => y > (depYears.at(-1) ?? 0) - 10)) {
    const ni = niCommon(fy);
    if (ni === undefined) continue;
    const v = ni + get(dep, fy)! - (get(gains, fy) ?? 0) + (get(impair, fy) ?? 0);
    const end = dep.get(fy)!.end;
    ffo.push({ fy, end, value: round(v / 1e9, 3)! });
    const sh = get(x.dilShares, fy);
    if (sh && sh > 0) {
      ffoPs.push({ fy, end, value: round(v / sh)! });
      if (get(capImp, fy) !== undefined) affoPs.push({ fy, end, value: round((v - get(capImp, fy)!) / sh)! });
    }
  }
  if (!gains.size && dep.size) notes.push("No gains on property sales are tagged in the filings, so funds from operations may include them.");

  const ocfYears = years(x.ocf);
  const lastOcf = ocfYears.at(-1);
  const recentOcf = ocfYears.slice(-2).map((fy) => get(x.ocf, fy)!);
  const avgOcf = recentOcf.length ? recentOcf.reduce((a, c) => a + c, 0) / recentOcf.length : undefined;
  const assetYear = years(x.assets).at(-1);
  const rdYear = years(x.rd).at(-1);
  return {
    years: commonEq.size,
    commonEquityB: [...commonEq].map(([fy, v]) => ({ fy, end: v.end, value: round(v.value / 1e9, 3)! })),
    netIncomeCommonB: eqYears.filter((fy) => niCommon(fy) !== undefined).map((fy) => ({ fy, end: commonEq.get(fy)!.end, value: round(niCommon(fy)! / 1e9, 3)! })),
    roePct: roe,
    preferredB: lastEq !== undefined ? b(get(preferred, lastEq)) : null,
    goodwillB: b(gw),
    intangiblesB: b(ia),
    tangibleCommonB: eqNow !== undefined ? round((eqNow - (gw ?? 0) - (ia ?? 0)) / 1e9, 3) : null,
    payoutPct3y: round(payoutPct3y),
    dividendPayoutPct3y: round(dividendPayoutPct3y),
    dpsHistory: years(x.dps).slice(-10).map((fy) => ({ fy, end: x.dps.get(fy)!.end, value: round(get(x.dps, fy)!, 4)! })),
    bookGrowth5yPct: round(cagr(eq5, eqNow, 5)),
    ffoB: ffo,
    ffoPerShare: ffoPs,
    affoPerShare: affoPs,
    capImprovementsB: lastOcf !== undefined ? b(get(capImp, lastOcf)) : null,
    operatingCashFlowB: lastOcf !== undefined ? b(get(x.ocf, lastOcf)) : null,
    burnB: avgOcf === undefined ? null : avgOcf < 0 ? round(-avgOcf / 1e9, 3) : 0,
    rdB: rdYear !== undefined ? b(get(x.rd, rdYear)) : null,
    totalAssetsB: assetYear !== undefined ? b(get(x.assets, assetYear)) : null,
    notes,
  };
}
