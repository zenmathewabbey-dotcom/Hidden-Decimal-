// Proposes valuation inputs from the company's own filings, its price history and its
// peer group, with a plain-language basis for each so the user can see and challenge it.

import type { CompanyProfile } from '@workspace/api-client-react';
import { classInfo, dcfDefaults, defaultStableGrowthPct, type CompanyClass } from '@/lib/valuation-engine';
import type { EstimatesResult } from '@/lib/forecasts';

export type Range = { p25: number | null; median: number | null; p75: number | null; count: number };
export type PeerRow = {
  symbol: string; name: string; revenueB: number; revenueGrowth3yPct: number | null;
  operatingMarginPct: number | null; evRevenue: number | null; beta: number | null;
  score?: number; similarityPct?: number | null; sharedTerms?: string[]; sic?: string; industry?: string;
  /** R19: a weak match, admitted because no company passed the business-description test. */
  weak?: boolean;
};
export type ExcludedPeer = { symbol: string; name: string; reason: string; score?: number; similarityPct?: number | null };
/** R19: the peers the model may use. Weak matches are shown in the peer table for reference only: they never set an
 *  input, a peer median, a multiple or a check. Pure. */
export const modelPeers = (market: Pick<MarketContext, 'peers'> | null | undefined): PeerRow[] => (market?.peers ?? []).filter((p) => !p.weak);
export type MarketContext = {
  symbol: string;
  name?: string | null;
  cik?: string | null; sic: string | null; sicDescription: string | null; period: string;
  beta: { raw: number; adjusted: number; months: number } | null;
  peerSource: 'industry' | 'manual' | 'none';
  peers: PeerRow[];
  excluded?: ExcludedPeer[];
  peerMethod?: string;
  summary: { evRevenue: Range; operatingMarginPct: Range; revenueGrowth3yPct: Range; beta: Range };
  segments: SegmentReport | null;
  /** The 10-year Treasury yield; with the par yield curve on the same day when the Treasury source provided it. */
  riskFree?: { pct: number; asOf: string; curve?: { years: number; pct: number }[]; curveKind?: 'par' | 'spot'; source?: string; sourceUrl?: string } | null;
  /** R17: today's analyst consensus (absent for past dates or without a data source). */
  estimates?: EstimatesResult | null;
  /** R18: the market-implied equity risk premium published by the valuation date. */
  erp?: { pct: number; asOf: string; source: string; sourceUrl?: string; method: string; live: boolean; note?: string } | null;
  /** R20: 12-month total return and the latest earnings reaction (8-K Item 2.02), recorded for the forward test only. */
  signals?: { asOf: string | null; return12mPct: number | null; earnings: { filed: string; reactionPct: number; marketPct: number | null; excessPct: number; z: number | null; daysAgo: number } | null } | null;
  filingResearch?: {
    business: string[]; competition: string[]; outlook: string[]; risks: string[];
    annualSource: { form: string; filed: string; periodEnd: string; url: string } | null;
    latestSource: { form: string; filed: string; periodEnd: string; url: string } | null;
  } | null;
  notes: string[];
};
export type SegmentRow = { member: string; name: string; revenueB: number; priorRevenueB: number | null; growthPct: number | null; operatingIncomeB: number | null; operatingMarginPct: number | null };
export type ProductLine = { member: string; name: string; revenueB: number; priorRevenueB: number | null; growthPct: number | null; grossMarginPct: number | null; priorGrossMarginPct: number | null };
export type ProductReport = { lines: ProductLine[]; marginGroups: ProductLine[]; notes: string[] };
export type SegmentReport = { source: { form: string; filed: string; periodEnd: string; url: string } | null; segments: SegmentRow[]; segmentRevenueB: number; segmentOperatingIncomeB: number | null; geographic?: boolean; products?: ProductReport | null; notes: string[] };

export type MixRead = { years: number; deltaPts: number; grossNow: number; grossLater: number; groups: { name: string; grossMarginPct: number; growthPct: number; shareNow: number; shareLater: number }[] };
export function sustainableStableGrowthPct(companyGrowthPct: number | null | undefined, riskFreePct: number | null | undefined) {
  return sustainableStableGrowthPctWithHistory(companyGrowthPct, riskFreePct, 0);
}

export function sustainableStableGrowthPctWithHistory(
  companyGrowthPct: number | null | undefined,
  riskFreePct: number | null | undefined,
  revenueHistoryYears: number,
) {
  // Company history has only a modest influence on a nominal-economy anchor. It is clipped to avoid
  // perpetuating temporary booms or downturns, and only used when at least eight reported years exist.
  const nominalAnchor = 2.5;
  const hasLongRecord = revenueHistoryYears >= 8 && companyGrowthPct != null && Number.isFinite(companyGrowthPct);
  const boundedCompanyGrowth = hasLongRecord ? Math.min(5, Math.max(-2, companyGrowthPct)) : nominalAnchor;
  const blendedGrowth = hasLongRecord
    ? Math.min(3, Math.max(1.5, nominalAnchor + 0.2 * (boundedCompanyGrowth - nominalAnchor)))
    : nominalAnchor;
  const fallbackRiskFreePct = riskFreePct != null && Number.isFinite(riskFreePct)
    ? riskFreePct
    : Number(dcfDefaults.riskFreePct);
  return defaultStableGrowthPct(fallbackRiskFreePct, blendedGrowth);
}
/** Gross-margin effect of the revenue mix shifting between lines with different margins. Each line keeps
 *  its own gross margin; its growth lead over the company average fades to zero by the end of the forecast. */
export function readMix(products: ProductReport | null | undefined, companyGrowthPct: number, years: number): MixRead | null {
  const g = (products?.marginGroups ?? []).filter((x) => x.grossMarginPct != null && x.growthPct != null);
  if (g.length < 2 || years < 1) return null;
  const total = g.reduce((a, x) => a + x.revenueB, 0);
  if (!(total > 0)) return null;
  const avg = g.reduce((a, x) => a + (x.growthPct as number) * x.revenueB, 0) / total;
  const G = companyGrowthPct / 100;
  const later = g.map((x) => {
    const d = Math.max(-0.3, Math.min(0.3, ((x.growthPct as number) - avg) / 100));
    let v = x.revenueB;
    for (let t = 1; t <= years; t += 1) v *= 1 + G + d * (1 - (t - 1) / years);
    return v;
  });
  const lt = later.reduce((a, b) => a + b, 0);
  const grossNow = g.reduce((a, x) => a + (x.grossMarginPct as number) * x.revenueB, 0) / total;
  const grossLater = g.reduce((a, x, i) => a + (x.grossMarginPct as number) * later[i], 0) / lt;
  return { years, deltaPts: grossLater - grossNow, grossNow, grossLater, groups: g.map((x, i) => ({ name: x.name, grossMarginPct: x.grossMarginPct as number, growthPct: x.growthPct as number, shareNow: (x.revenueB / total) * 100, shareLater: (later[i] / lt) * 100 })) };
}

export type Target = 'form' | 'dcf';
export type Proposal = {
  key: string;
  /** For the target margin: which rule set it (peers, one-off, cyclical, trend, median); used by the backtest's forecast check. */
  method?: 'peers' | 'one-off' | 'cyclical' | 'trend' | 'median';
  target: Target;
  field: string;
  label: string;
  value: string;
  display: string;
  basis: string;
  source: 'Filings' | 'Yahoo Finance (unverified)' | 'Estimated from filings' | 'Peers' | 'Price history' | 'Market' | 'Default' | 'Consensus' | 'Your forecast';
};

/** R17: year-1 growth from the near-term forecast (consensus or your own), which replaces the history-based proposal. */
export type NearTermGrowth = { growthPct: number; source: 'Consensus' | 'Your forecast'; basis: string };

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number, d = 1) => v.toFixed(d);
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
/**
 * Version 5.13: end-of-forecast sales-to-capital = median of the rolling 3-year history (at least 4 figures), or null
 * when there is too little history or the median rounds to the latest figure. Kept within the same 0.2x to 10x
 * bounds as the latest figure. Pure.
 */
export function salesToCapitalTarget(latest: number, history: number[]): number | null {
  const xs = history.filter((x) => Number.isFinite(x));
  if (xs.length < 4 || !Number.isFinite(latest)) return null;
  const m = r2(Math.min(10, Math.max(0.2, median(xs) as number)));
  return Math.abs(m - r2(latest)) < 0.05 ? null : m;
}
const MIN_PEERS = 3;

export type OperatingReinvestment = {
  fromFY: number; toFY: number; revenueAddedB: number;
  netCapexB: number; acquisitionsB: number; workingCapitalB: number; reinvestmentB: number;
  /** Revenue added per dollar reinvested, kept within 0.2× to 10×. */
  salesToCapital: number;
  /** True when growth came with no net reinvestment, so the figure is the 10× ceiling. */
  capped: boolean;
};

/** R18: sales-to-capital from the operating side of the filings, the way an analyst builds reinvestment: capital
 *  spending less depreciation and amortization, plus acquisitions, plus the change in non-cash working capital, over
 *  the last three fiscal years, against the revenue added. Unlike book invested capital (equity + debt − cash), it is
 *  not moved by buybacks or by cash and securities balances. Null without four years of figures or revenue growth. Pure. */
export function operatingReinvestment(profile: (Pick<CompanyProfile, 'operatingHistory' | 'acquisitionsHistory'> & Partial<Pick<CompanyProfile, 'notes'>>) | null | undefined, endOffset = 0): OperatingReinvestment | null {
  if (profile?.notes?.some((note) => note.includes('Yahoo acquisition data do not cover every year in the latest reinvestment window'))) return null;
  const h = [...(profile?.operatingHistory ?? [])].sort((a, b) => a.fy - b.fy);
  const end = h.length - endOffset;
  if (end < 4) return null;
  const w = h.slice(end - 4, end);
  if (w.some((y, i) => i > 0 && y.fy !== w[i - 1].fy + 1)) return null;
  const years = w.slice(1);
  if (years.some((y) => y.capexB == null || y.dnaB == null) || w[0].nwcB == null || w[3].nwcB == null) return null;
  const revenueAddedB = w[3].revenueB - w[0].revenueB;
  if (!(revenueAddedB > 0)) return null;
  const netCapexB = years.reduce((a, y) => a + (y.capexB as number) - (y.dnaB as number), 0);
  const acq = new Map((profile?.acquisitionsHistory ?? []).map((a) => [a.fy, a.value]));
  const acquisitionsB = years.reduce((a, y) => a + Math.max(0, acq.get(y.fy) ?? 0), 0);
  const workingCapitalB = (w[3].nwcB as number) - (w[0].nwcB as number);
  const reinvestmentB = netCapexB + acquisitionsB + workingCapitalB;
  const capped = !(reinvestmentB > 0) || revenueAddedB / reinvestmentB > 10;
  const salesToCapital = capped ? 10 : Math.max(0.2, revenueAddedB / reinvestmentB);
  return { fromFY: w[0].fy, toFY: w[3].fy, revenueAddedB, netCapexB, acquisitionsB, workingCapitalB, reinvestmentB, salesToCapital, capped };
}

/** R19: every rolling three-year window in the operating record, oldest first (windows where revenue did not grow or
 *  a figure is missing are left out). The latest window starts the forecast; the median of all of them is where
 *  capital needs settle by the final year, so one heavy (or light) investment period does not set the whole
 *  forecast. The same rule for every company. Pure. */
export function operatingReinvestmentHistory(profile: Pick<CompanyProfile, 'operatingHistory' | 'acquisitionsHistory'> | null | undefined): OperatingReinvestment[] {
  const n = profile?.operatingHistory?.length ?? 0;
  const out: OperatingReinvestment[] = [];
  for (let off = Math.max(0, n - 4); off >= 0; off -= 1) { const w = operatingReinvestment(profile, off); if (w) out.push(w); }
  return out;
}

/** Least-squares slope in points per year. */
export const slope = (ys: number[]) => {
  const n = ys.length;
  if (n < 3) return null;
  const mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  ys.forEach((y, i) => { num += (i - mx) * (y - my); den += (i - mx) ** 2; });
  return den ? num / den : null;
};

export type MarginRead = { median: number; latest: number; trendPts: number | null; risingYears: number; years: number; direction: 'rising' | 'falling' | 'stable'; adjusted: number | null; amortization: number | null; target: number; weightLatest: number };
/** Reads the margin record: where it has been, where it is now and which way it is moving. */
export function readMargins(profile: CompanyProfile): MarginRead | null {
  const hist = profile.operatingMarginHistory.slice(-5).map((m) => m.value);
  const med = median(hist);
  const latest = profile.operatingMarginPct;
  if (med == null || latest == null) return null;
  const trend = slope(hist);
  let risingYears = 0;
  for (let i = 1; i < hist.length; i++) if (hist[i] > hist[i - 1]) risingYears += 1;
  const steps = Math.max(1, hist.length - 1);
  const rising = latest > med + 1 && trend != null && trend > 0.3 && risingYears / steps >= 0.5;
  const falling = latest < med - 1 && trend != null && trend < -0.3 && risingYears / steps <= 0.5;
  // A consistent move earns more weight on today's margin; a mixed record splits the difference.
  const weightLatest = rising || falling ? (risingYears / steps >= 0.75 || risingYears / steps <= 0.25 ? 0.75 : 0.5) : 0;
  return {
    median: med, latest, trendPts: trend, risingYears, years: hist.length,
    direction: rising ? 'rising' : falling ? 'falling' : 'stable',
    adjusted: profile.adjustedOperatingMarginPct ?? null, amortization: profile.amortizationPctRevenue ?? null,
    target: med + weightLatest * (latest - med), weightLatest,
  };
}

/**
 * Version 5.20: margins that swing (spread over 5 pts) without a lasting trend. A steady rise or fall to levels the
 * company has never been at before is a trend, handled by the trend rule (readMargins), not a cycle: Vertiv's margin
 * rose most years from about 5% to 18%, and the cyclical rule valued it on its 7-year median of 5.6%. A rise that only
 * gets back to where margins were earlier is a recovery within a cycle, so it stays cyclical, as does a record too
 * short to tell (5 years or fewer). Industries classified as cyclical by their code always stay on mid-cycle margins.
 * Returns the spread when margins swing, otherwise null. Pure.
 */
export function cyclicalMarginSpread(profile: CompanyProfile | null | undefined): number | null {
  const v = profile?.operatingMarginVolatilityPts;
  if (v == null || !(v > 5)) return null;
  const mr = readMargins(profile!);
  if (!mr || mr.direction === 'stable') return v;
  const earlier = profile!.operatingMarginHistory.slice(0, -mr.years).map((m) => m.value);
  if (!earlier.length) return v;
  const newLevel = mr.direction === 'rising' ? Math.max(...earlier) < mr.median : Math.min(...earlier) > mr.median;
  return newLevel ? null : v;
}

export type AcquisitionRead = { avgPerYearB: number; pctRevenue3y: number; growthPtsLow: number; growthPtsHigh: number };
/** Rough range for how much reported growth acquisitions could explain: spending ÷ a purchase price of 4–8× revenue.
 *  Shown as a check, not applied, because the real acquired revenue is in the filing text, not the tagged data. */
export function readAcquisitions(profile: CompanyProfile): AcquisitionRead | null {
  // The last three fiscal years only (R19: the history now runs to eight years, and years without acquisitions are
  // not listed, so the last three entries could be years apart).
  const revs = profile.revenueHistory;
  const lastFy = revs.at(-1)?.fy;
  const hist = lastFy == null ? [] : (profile.acquisitionsHistory ?? []).filter((a) => a.fy > lastFy - 3 && a.fy <= lastFy);
  const pct = profile.acquisitionsPctRevenue3y;
  if (!hist.length || pct == null || pct < 3 || revs.length < 2) return null;
  const avg = hist.reduce((a, b) => a + b.value, 0) / 3;
  const prev = revs[revs.length - 2].value;
  if (!(prev > 0)) return null;
  return { avgPerYearB: avg, pctRevenue3y: pct, growthPtsLow: (avg / 8 / prev) * 100, growthPtsHigh: (avg / 4 / prev) * 100 };
}

export type RevenueContractionAdjustment = {
  growthPct: number; peakFY: number; dropFY: number; latestFY: number; yoyDropPct: number;
};

/** After any annual revenue drop greater than 20%, measure recovery from the prior revenue peak to latest year. */
export function crashAdjustedRevenueGrowth(history: { fy: number; value: number }[]): RevenueContractionAdjustment | null {
  const h = [...history]
    .filter((x) => Number.isFinite(x.fy) && Number.isFinite(x.value) && x.value > 0)
    .sort((a, b) => a.fy - b.fy);
  let dropAt = -1;
  let yoyDropPct = 0;
  for (let i = 1; i < h.length; i++) {
    if (h[i].fy !== h[i - 1].fy + 1) continue;
    const drop = (h[i].value / h[i - 1].value - 1) * 100;
    if (drop < -20) { dropAt = i; yoyDropPct = drop; }
  }
  if (dropAt < 1) return null;

  // Use the highest reported revenue before the contraction as the pre-drop peak.
  // On ties, keep the latest peak so the annualization period is not overstated.
  let peakAt = 0;
  for (let i = 1; i < dropAt; i++) {
    if (h[i].value >= h[peakAt].value) peakAt = i;
  }
  const peak = h[peakAt];
  const latest = h[h.length - 1];
  const years = latest.fy - peak.fy;
  if (years < 1 || !(latest.value > 0)) return null;
  const growthPct = (Math.pow(latest.value / peak.value, 1 / years) - 1) * 100;
  return Number.isFinite(growthPct)
    ? { growthPct, peakFY: peak.fy, dropFY: h[dropAt].fy, latestFY: latest.fy, yoyDropPct }
    : null;
}

/** Revenue growth through a whole cycle, for cyclical and commodity businesses: their revenue follows prices and
 *  demand up and down, so neither a boom year nor a bust year says where it goes next. Uses the unbroken run of annual
 *  revenue ending at the latest year (at least 6 years) and fits a trend through every year, so the first and last
 *  years do not set the rate on their own. Returns null when revenue never fell in that run: a business that only
 *  grows is not following a cycle, whatever its margins do. When the latest year is itself a drop of more than 20%,
 *  a negative trend is not extrapolated from that trough (floored at 0). Pure. */
export function throughCycleGrowth(history: { fy: number; value: number }[]): { growthPct: number; fromFY: number; toFY: number; flooredAfterDrop: boolean } | null {
  const h = [...history].filter((x) => Number.isFinite(x.fy) && Number.isFinite(x.value) && x.value > 0).sort((a, b) => a.fy - b.fy);
  if (!h.length) return null;
  let i = h.length - 1;
  while (i > 0 && h[i - 1].fy === h[i].fy - 1) i -= 1;
  const run = h.slice(i);
  if (run.length < 6) return null;
  const fell = run.some((x, k) => k > 0 && x.value < run[k - 1].value);
  if (!fell) return null;
  const xs = run.map((x) => x.fy);
  const ys = run.map((x) => Math.log(x.value));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, k) => { num += (x - mx) * (ys[k] - my); den += (x - mx) ** 2; });
  let growthPct = (Math.exp(num / den) - 1) * 100;
  const last = run[run.length - 1];
  const prev = run[run.length - 2];
  const crashYear = last.value / prev.value - 1 < -0.2;
  const flooredAfterDrop = crashYear && growthPct < 0;
  if (flooredAfterDrop) growthPct = 0;
  return Number.isFinite(growthPct) ? { growthPct, fromFY: run[0].fy, toFY: last.fy, flooredAfterDrop } : null;
}

export type OneOff = { latest: number; normal: number; years: number; growthLatest: number | null; growthNormal: number | null };
/** A single bad year against a steady, profitable record (a write-down, a strike, a pandemic year). The forecast
 *  should start from the company's normal level, not extrapolate the outlier. Only drops count: a sudden jump
 *  can be a real change in the business and is left alone. Pure. */
export function readOneOff(profile: CompanyProfile): OneOff | null {
  const h = profile.operatingMarginHistory.map((m) => m.value);
  if (h.length < 4) return null;
  const prior = h.slice(0, -1);
  const latest = h[h.length - 1];
  const m = median(prior) as number;
  const mean = prior.reduce((a, b) => a + b, 0) / prior.length;
  const sd = Math.sqrt(prior.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, prior.length - 1));
  const profitableShare = prior.filter((v) => v > 0).length / prior.length;
  if (!(latest < m - Math.max(10, 3 * sd)) || profitableShare < 0.8) return null;
  // Revenue in the same year: if growth also broke sharply from its record, start from the usual growth.
  const rev = profile.revenueHistory.map((r) => r.value);
  const gr = rev.slice(1).map((v, i) => (rev[i] > 0 ? (v / rev[i] - 1) * 100 : Number.NaN)).filter(Number.isFinite);
  let growthLatest: number | null = null, growthNormal: number | null = null;
  if (gr.length >= 3) {
    const gp = gr.slice(0, -1), gl = gr[gr.length - 1];
    const gm = median(gp) as number;
    const gmean = gp.reduce((a, b) => a + b, 0) / gp.length;
    const gsd = Math.sqrt(gp.reduce((a, b) => a + (b - gmean) ** 2, 0) / Math.max(1, gp.length - 1));
    if (Math.abs(gl - gm) > Math.max(15, 3 * gsd)) { growthLatest = gl; growthNormal = gm; }
  }
  return { latest, normal: m, years: prior.length, growthLatest, growthNormal };
}

export function proposeAssumptions(profile: CompanyProfile | null | undefined, market: MarketContext | null, cls: CompanyClass, currentEvRevenue: number, near: NearTermGrowth | null = null): Proposal[] {
  const out: Proposal[] = [];
  const profileSource = profile?.notes?.some((note) => note.startsWith("Yahoo Finance annual history"))
    ? "Yahoo Finance (unverified)"
    : "Filings";
  const sic = Number(market?.sic);
  const industryText = `${market?.sicDescription ?? ''}`.toLowerCase();
  const cyclicalIndustry = [2011, 2015, 4512].includes(sic)
    || (sic >= 3310 && sic <= 3399)
    || (sic >= 3710 && sic <= 3716)
    || (sic >= 100 && sic <= 299)
    || (sic >= 1000 && sic <= 1499) // mining, oil and gas production
    || (sic >= 2900 && sic <= 2999) // petroleum refining
    || (sic >= 2800 && sic <= 2829)
    || (sic >= 2860 && sic <= 2899)
    || /poultry|meat pack|steel|airline|farm|commodity chemical|fertili[sz]er|petrochemical|automobile/.test(industryText);
  const peers = market && market.summary.evRevenue.count >= MIN_PEERS ? market.summary : null;
  const peerCount = modelPeers(market).length;

  if (profile) {
    // Starting growth: blend the latest year with the 5-year trend so one year does not dominate.
    const g1 = profile.revenueGrowth1yPct;
    const g5 = profile.revenueCagr5yPct;
    const contraction = crashAdjustedRevenueGrowth(profile.revenueHistory);
    const parts = [g1, g5].filter((v): v is number => typeof v === 'number');
    const acqRead = readAcquisitions(profile);
    const oneOff = readOneOff(profile);
    // Pre-profit companies are valued on their ramp to scale, not on a cycle.
    const swingPts = cyclicalMarginSpread(profile);
    const cyclicalBusiness = cls !== 'preprofit' && (cyclicalIndustry || swingPts != null);
    const cycle = cyclicalBusiness ? throughCycleGrowth(profile.revenueHistory) : null;
    if (cycle) {
      const g = Math.min(10, Math.max(-5, cycle.growthPct));
      const held = g !== cycle.growthPct;
      out.push({
        key: 'growth', target: 'form', field: 'growthPct', label: 'Starting revenue growth', value: String(r1(g)), display: `${fmt(g)}%`, source: profileSource,
        basis: `Cyclical business: revenue rises and falls with the cycle, so starting growth is the ${cycle.fromFY}-to-${cycle.toFY} trend through every year of the record (${fmt(cycle.growthPct)}% a year${held ? ', held within −5% to 10%' : ''}${cycle.flooredAfterDrop ? '; the latest year was a drop of more than 20%, so a falling trend is not extended from that trough' : ''}), not last year's rate or the trend since a peak; fades to stable growth.${acqRead ? ` The record includes acquired revenue: acquisitions averaged $${fmt(acqRead.avgPerYearB, 2)}bn a year (${fmt(acqRead.pctRevenue3y)}% of revenue); check organic growth in the annual report.` : ''}`,
      });
    } else if (contraction) {
      const g = Math.min(40, Math.max(-10, contraction.growthPct));
      const capped = g !== contraction.growthPct;
      out.push({
        key: 'growth', target: 'form', field: 'growthPct', label: 'Starting revenue growth', value: String(r1(g)), display: `${fmt(g)}%`, source: profileSource,
        basis: `Revenue fell ${fmt(Math.abs(contraction.yoyDropPct))}% in ${contraction.dropFY}. The ${contraction.peakFY}-to-${contraction.latestFY} annualized rate is ${fmt(contraction.growthPct)}%${capped ? `, held within −10% to 40% at ${fmt(g)}%` : ''}; rebound years do not set the forecast rate. This assumes comparable business scope, so divestitures, spin-offs or reporting changes need a continuing-operations recast before relying on it; fades to stable growth.`,
      });
    } else if (oneOff && oneOff.growthNormal != null) {
      const g = Math.min(40, Math.max(-10, oneOff.growthNormal));
      out.push({ key: 'growth', target: 'form', field: 'growthPct', label: 'Starting revenue growth', value: String(r1(g)), display: `${fmt(g)}%`, source: profileSource,
        basis: `Last year's ${fmt(oneOff.growthLatest!)}% broke sharply from the record, in the same year as a one-off drop in margins, so the usual yearly growth before it (median ${fmt(oneOff.growthNormal)}%) is used; fades to stable growth over the forecast. A rebound would mean faster growth at first.` });
    } else if (parts.length) {
      const avg = parts.reduce((a, b) => a + b, 0) / parts.length;
      // An early, fast-growing trend from a small base should not dominate: stay within 10 pts of last year.
      const capped = g1 != null && avg > g1 + 10;
      const g = Math.min(40, Math.max(-10, capped ? g1! + 10 : avg));
      const base = parts.length === 2
        ? `Average of last year (${fmt(g1!)}%) and the 5-year trend (${fmt(g5!)}% a year)${capped ? ', capped at last year + 10 pts because the trend reflects a much smaller base' : ''}`
        : `Reported revenue growth of ${fmt(parts[0])}%`;
      out.push({
        key: 'growth', target: 'form', field: 'growthPct', label: 'Starting revenue growth', value: String(r1(g)), display: `${fmt(g)}%`, source: profileSource,
        basis: `${base}; fades to stable growth over the forecast.${acqRead ? ` Includes acquired revenue: acquisitions averaged $${fmt(acqRead.avgPerYearB, 2)}bn a year (${fmt(acqRead.pctRevenue3y)}% of revenue), which at typical prices of 4–8× revenue could explain roughly ${fmt(acqRead.growthPtsLow)} to ${fmt(acqRead.growthPtsHigh)} pts of growth a year. Check organic growth in the annual report.` : ''}`,
      });
    }

    if (near && Number.isFinite(near.growthPct)) {
      const i = out.findIndex((x) => x.key === 'growth');
      const history = i >= 0 ? out[i] : null;
      const p: Proposal = { key: 'growth', target: 'form', field: 'growthPct', label: 'Starting revenue growth', value: String(r1(near.growthPct)), display: `${fmt(near.growthPct)}%`, source: near.source,
        basis: `${near.basis}${history ? ` The company's own record alone gives ${history.display}.` : ''}` };
      if (i >= 0) out[i] = p; else out.push(p);
    }

    if (profile.operatingMarginPct != null) {
      const sbcNote = profile.stockCompPctRevenue != null && profile.stockCompPctRevenue > 0 ? ` It already counts stock compensation (${fmt(profile.stockCompPctRevenue)}% of revenue) as a cost.` : '';
      const marginSource = profile.operatingMarginEstimated ? 'Estimated from filings' : profileSource;
      const estimateNote = profile.operatingMarginEstimated ? ' The filing does not report standard operating income; this margin is estimated from pre-tax income and interest items.' : '';
      if (oneOff) out.push({ key: 'marginNow', target: 'dcf', field: 'marginNowPct', label: 'Operating margin today', value: String(r1(oneOff.normal)), display: `${fmt(oneOff.normal)}%`, source: marginSource, basis: `${estimateNote} The latest year's ${fmt(oneOff.latest)}% is a one-year drop against ${oneOff.years} prior years with a median of ${fmt(oneOff.normal)}%, so it is treated as non-recurring (a write-down, strike, pandemic year or similar) and the forecast starts from the normal level. If the drop is lasting, enter the latest margin instead.${sbcNote}` });
      else out.push({ key: 'marginNow', target: 'dcf', field: 'marginNowPct', label: 'Operating margin today', value: String(r1(profile.operatingMarginPct)), display: `${fmt(profile.operatingMarginPct)}%`, source: marginSource, basis: profile.operatingMarginEstimated ? `Estimated operating income proxy ÷ revenue; the filing has no standard operating-income line.${sbcNote}` : profile.operatingMarginHistory.length === 0 ? `Year-to-date GAAP operating income ÷ revenue from the latest quarterly report; there is no annual report yet, so treat it as provisional.${sbcNote}` : `Latest fiscal year GAAP operating income ÷ revenue.${sbcNote}` });
    }

    // Target margin: what the business has shown it can sustain, or peers for loss-makers.
    const hist = profile.operatingMarginHistory.slice(-5).map((m) => m.value);
    const histMedian = median(hist);
    const peerMargin = market && market.summary.operatingMarginPct.count >= MIN_PEERS ? market.summary.operatingMarginPct.median : null;
    if (cls === 'preprofit') {
      // A loss-maker is valued on reaching scale, so it is benchmarked on peers that already earn a profit:
      // the upper quartile of profitable peers (closer matches count more), with the all-peer median shown for contrast.
      const profitable = modelPeers(market).filter((x) => x.operatingMarginPct != null && x.operatingMarginPct > 0)
        .map((x) => [x.operatingMarginPct as number, Math.max(1, x.score ?? 1)] as [number, number]).sort((a, b) => a[0] - b[0]);
      const wp = (pp: number) => { const t = profitable.reduce((a, [, w]) => a + w, 0); let acc = 0; for (const [v, w] of profitable) { acc += w; if (acc / t >= pp) return v; } return null; };
      // The typical (median) profitable peer, not the best: most companies that reach profit end up near the middle
      // of their industry. The upper quartile is shown as the strong case.
      const upper = profitable.length >= 2 ? wp(0.5) : null;
      const top = profitable.length >= 2 ? wp(0.75) : null;
      const m = upper != null ? upper : peerMargin != null && peerMargin > 0 ? peerMargin : 10;
      out.push({
        key: 'marginTarget', method: 'peers', target: 'dcf', field: 'marginTargetPct', label: 'Target operating margin', value: String(r1(m)), display: `${fmt(m)}%`,
        source: upper != null || (peerMargin != null && peerMargin > 0) ? 'Peers' : 'Default',
        basis: upper != null
          ? `Median of the ${profitable.length} profitable peers (closer matches count more): a company that is still losing money is valued on reaching a typical profitable peer's margin. The upper quartile, ${fmt(top ?? Number.NaN)}%, is the strong case; the median of all peers is ${peerMargin != null ? `${fmt(peerMargin)}%` : 'not available'}. Your own view of the business at scale matters most here.`
          : peerMargin != null && peerMargin > 0 ? `Median operating margin of ${market!.summary.operatingMarginPct.count} peers (too few profitable peers for an upper quartile).` : 'Placeholder 10%: no profitable history and no peer margin available. Set your own view.',
      });
      out.push({ key: 'yearsToTarget', target: 'dcf', field: 'yearsToTargetMargin', label: 'Years to target margin', value: '7', display: '7 years', source: 'Default', basis: 'Starting assumption for a pre-profit company; the price-implied breakeven in the summary shows what the market expects.' });
      out.push({ key: 'marginPath', target: 'dcf', field: 'marginPath', label: 'Margin path', value: 's-curve', display: 'S-curve', source: 'Default', basis: 'Scale benefits usually arrive slowly, then quickly, then level off.' });
      } else if (oneOff && !cyclicalIndustry) {
      const prior = profile.operatingMarginHistory.slice(0, -1).map((x) => x.value);
      out.push({ key: 'marginTarget', method: 'one-off', target: 'dcf', field: 'marginTargetPct', label: 'Target operating margin', value: String(r1(oneOff.normal)), display: `${fmt(oneOff.normal)}%`, source: profile.operatingMarginEstimated ? 'Estimated from filings' : profileSource,
        basis: `${profile.operatingMarginEstimated ? 'Historical margins are estimated because the filing has no standard operating-income line. ' : ''}Median of the ${prior.length} years before the one-off drop (range ${fmt(Math.min(...prior))}% to ${fmt(Math.max(...prior))}%)${peerMargin != null ? `; peer median ${fmt(peerMargin)}%` : ''}.` });
       out.push({ key: 'yearsToTarget', target: 'dcf', field: 'yearsToTargetMargin', label: 'Years to target margin', value: '', display: 'End of forecast', source: 'Default', basis: 'The latest year is treated as a one-off, so the forecast starts from the prior-period normal margin. No additional turnaround premium is included; if the decline is structural or a turnaround is expected, review the margins and model it as a separate case.' });
       out.push({ key: 'marginPath', target: 'dcf', field: 'marginPath', label: 'Margin path', value: 'linear', display: 'Straight line', source: 'Default', basis: 'Straight-line path to the stated target; no additional turnaround premium is included. Use a separate recovery case if you expect a faster or higher margin rebound.' });
    } else if ((cyclicalIndustry || swingPts != null) && profile.operatingMarginHistory.length >= 3) {
      // Cyclical business: value it on a mid-cycle margin, not the latest year. The median of the record is used
      // rather than the average, so one extreme year (a pandemic, a price spike) does not set the target.
      const all = profile.operatingMarginHistory.map((x) => x.value);
      const m = median(all) as number;
      out.push({
        key: 'marginTarget', method: 'cyclical', target: 'dcf', field: 'marginTargetPct', label: 'Target operating margin', value: String(r1(m)), display: `${fmt(m)}%`, source: profile.operatingMarginEstimated ? 'Estimated from filings' : profileSource,
        basis: `${profile.operatingMarginEstimated ? 'These historical margins are estimated because the filing has no standard operating-income line. ' : ''}${cyclicalIndustry ? 'Industry classified as cyclical' : `Margins have moved by about ±${fmt(profile.operatingMarginVolatilityPts ?? 0)} pts a year`}; the median of the ${profile.operatingMarginHistory.length}-year record (mid-cycle) is used instead of the latest year, so a peak year does not set the target${peerMargin != null ? `. Peer median ${fmt(peerMargin)}%` : ''}.`,
      });
      out.push({ key: 'yearsToTarget', target: 'dcf', field: 'yearsToTargetMargin', label: 'Years to target margin', value: '3', display: '3 years', source: 'Default', basis: 'Margins revert toward mid-cycle over a few years.' });
      out.push({ key: 'marginPath', target: 'dcf', field: 'marginPath', label: 'Margin path', value: 'linear', display: 'Straight line', source: 'Default', basis: 'Gradual reversion to the mid-cycle margin.' });
    } else if (hist.length < 3 && profile.operatingMarginPct != null) {
      const provisional = r1(profile.operatingMarginPct);
      out.push({
        key: 'marginTarget', method: 'median', target: 'dcf', field: 'marginTargetPct', label: 'Target operating margin',
        value: String(provisional), display: `${fmt(provisional)}%`, source: profileSource,
        basis: `Only ${hist.length} annual operating-margin observation${hist.length === 1 ? '' : 's'} are available. The latest GAAP margin is shown as a provisional input, not a normalized target; peer margins are not substituted. Treat the fair value as indicative until at least 3 annual observations can be verified.`,
      });
    } else if (histMedian != null) {
      const lo = Math.min(...hist);
      const hi = Math.max(...hist);
      const mr = readMargins(profile);
      const gStart = out.find((x) => x.key === 'growth');
      const mix = readMix(market?.segments?.products, gStart ? Number(gStart.value) : profile.revenueGrowth1yPct ?? 0, classInfo[cls].horizon);
      const mixAdj = mix && Math.abs(mix.deltaPts) >= 0.3 ? mix.deltaPts : 0;
      const m = (mr ? mr.target : histMedian) + mixAdj;
      const lead = mix ? [...mix.groups].sort((a, b) => (b.shareLater - b.shareNow) - (a.shareLater - a.shareNow))[0] : null;
      const mixNote = mixAdj && lead ? ` Mix shift: ${lead.name} (${fmt(lead.grossMarginPct)}% gross margin, growing ${fmt(lead.growthPct)}%) moves from ${fmt(lead.shareNow, 0)}% to about ${fmt(lead.shareLater, 0)}% of revenue by year ${mix!.years}, ${mixAdj > 0 ? 'lifting' : 'lowering'} gross margin by about ${fmt(Math.abs(mixAdj))} pts (operating costs held at the same share of revenue), so ${fmt(Math.abs(mixAdj))} pts ${mixAdj > 0 ? 'are added' : 'are taken off'}.` : '';
      const adj = mr?.adjusted != null && mr.amortization != null && mr.amortization >= 1 ? ` Before amortization of acquired intangibles (${fmt(mr.amortization)}% of revenue), today's margin is ${fmt(mr.adjusted)}%; that amortization is non-cash but reflects real acquisition spending, so it stays in.` : '';
      const peer = peerMargin != null ? ` Peer median ${fmt(peerMargin)}%.` : '';
      out.push({
        key: 'marginTarget', method: mr && mr.direction !== 'stable' ? 'trend' : 'median', target: 'dcf', field: 'marginTargetPct', label: 'Target operating margin', value: String(r1(m)), display: `${fmt(m)}%`, source: profile.operatingMarginEstimated ? 'Estimated from filings' : profileSource,
        basis: mr && mr.direction !== 'stable'
          ? `${profile.operatingMarginEstimated ? 'Historical margins are estimated because the filing has no standard operating-income line. ' : ''}Margins have been ${mr.direction} (about ${mr.trendPts! > 0 ? '+' : ''}${fmt(mr.trendPts!)} pts a year, ${mr.risingYears} of the last ${mr.years - 1} years up), so the target blends the ${mr.years}-year median (${fmt(mr.median)}%) with today's ${fmt(mr.latest)}%, ${Math.round(mr.weightLatest * 100)}% weight on today. Range ${fmt(lo)}% to ${fmt(hi)}%.${mixNote}${adj}${peer}`
          : `${profile.operatingMarginEstimated ? 'Historical margins are estimated because the filing has no standard operating-income line. ' : ''}Median of the last ${hist.length} years (range ${fmt(lo)}% to ${fmt(hi)}%); no consistent trend, so today's ${fmt(profile.operatingMarginPct ?? histMedian)}% is not extrapolated.${mixNote}${adj}${peer}`,
      });
      out.push({ key: 'yearsToTarget', target: 'dcf', field: 'yearsToTargetMargin', label: 'Years to target margin', value: '', display: 'End of forecast', source: 'Default', basis: 'Profitable company: margin moves gradually to its sustainable level.' });
        out.push({ key: 'marginPath', target: 'dcf', field: 'marginPath', label: 'Margin path', value: 'linear', display: 'Straight line', source: 'Default', basis: 'Straight-line path to the stated target; no additional turnaround premium is included. Use a separate recovery case if you expect a faster or higher margin rebound.' });
    }

    if (profile.dilutedSharesCagr3yPct != null) {
      const d = Math.min(10, Math.max(-3, profile.dilutedSharesCagr3yPct));
      out.push({ key: 'dilution', target: 'form', field: 'annualDilutionPct', label: 'Annual share dilution', value: '0', display: '0.0%', source: 'Default', basis: `The 3-year diluted-share change was ${fmt(d)}% a year${d < 0 ? ' (net buybacks)' : d > 0 ? ' (net issuance)' : ''}, but it is historical and may not reflect the current repurchase or issuance plan. Use 0% until a current run-rate is confirmed; then enter an explicit estimate. Used by the exit-multiple model; the cash-flow model already counts stock pay as a cost.` });
    }
    const sh = (profile.salesToCapitalHistory ?? []).map((h) => h.value);
    const averageCapitalFallback = (profile.notes ?? []).some((note) => note.startsWith('Average revenue ÷ invested capital is descriptive only'));
    const observedIncrementalS2c = averageCapitalFallback ? sh.at(-1) ?? null : profile.salesToCapital;
    const op = operatingReinvestment(profile);
    if (op) {
      // R18: explicit drivers first. Book invested capital moves with buybacks and cash balances, which says nothing
      // about the capital the business needs to grow; capital spending, acquisitions and working capital do.
      const bn = (v: number) => `${v < 0 ? '−' : ''}$${fmt(Math.abs(v), 1)}bn`;
      const parts = `capital spending less depreciation ${bn(op.netCapexB)}${op.acquisitionsB > 0 ? `, acquisitions ${bn(op.acquisitionsB)}` : ''}, change in working capital ${bn(op.workingCapitalB)}`;
      out.push({
        key: 's2c', target: 'dcf', field: 'salesToCapital', label: 'Sales-to-capital', value: String(r2(op.salesToCapital)), display: `${fmt(op.salesToCapital, 2)}×`, source: profileSource,
        basis: op.capped
          ? `FY${op.fromFY}–FY${op.toFY}: revenue grew ${bn(op.revenueAddedB)} with ${op.reinvestmentB > 0 ? `only ${bn(op.reinvestmentB)}` : 'no net'} reinvestment (${parts}), so the 10× ceiling applies: growth needs little new capital. The terminal value still reinvests growth ÷ return on capital.`
          : `FY${op.fromFY}–FY${op.toFY}: ${bn(op.revenueAddedB)} of revenue added for ${bn(op.reinvestmentB)} reinvested (${parts}). Measured on the operating side, so buybacks and cash balances do not distort it.${observedIncrementalS2c != null ? ` On book invested capital it was ${fmt(observedIncrementalS2c, 2)}×.` : ''}`,
      });
      // R19: the forecast starts at the latest window and moves in a straight line to the median of the company's
      // rolling windows by the final year (at least four windows), the same rule as on book capital before R18.
      const windows = operatingReinvestmentHistory(profile);
      const target = salesToCapitalTarget(op.salesToCapital, windows.map((x) => x.salesToCapital));
      if (target !== null) {
        out.push({
          key: 's2cTarget', target: 'dcf', field: 'salesToCapitalTarget', label: 'Target sales-to-capital', value: String(target), display: `${fmt(target, 2)}×`, source: profileSource,
          basis: `Median of ${windows.length} rolling three-year windows on the operating side (FY${windows[0].fromFY}–FY${windows.at(-1)!.toFY}; range ${fmt(Math.min(...windows.map((x) => x.salesToCapital)), 2)}× to ${fmt(Math.max(...windows.map((x) => x.salesToCapital)), 2)}×). The forecast starts at the latest ${fmt(op.salesToCapital, 2)}× and moves to ${fmt(target, 2)}× by the final year, so one ${target > op.salesToCapital ? 'heavy' : 'light'} investment period does not set the whole forecast.`,
        });
      }
    } else if (observedIncrementalS2c != null) {
      const range = sh.length >= 2 ? ` Rolling 3-year figures ranged ${fmt(Math.min(...sh), 2)}× to ${fmt(Math.max(...sh), 2)}× over the last ${sh.length} years.` : '';
      const exAcq = profile.salesToCapitalExAcquisitions;
      const organic = !!acqRead && exAcq != null;
      // Growth includes acquired revenue, so reinvestment includes acquisitions too.
      const v = observedIncrementalS2c;
      out.push({
        key: 's2c', target: 'dcf', field: 'salesToCapital', label: 'Sales-to-capital', value: String(r2(v)), display: `${fmt(v, 2)}×`, source: profileSource,
        basis: organic
          ? `Revenue added per dollar of capital added over 3 years, acquisitions included, to match growth that includes acquired revenue. Excluding acquisitions it was ${fmt(exAcq!, 2)}×; use that only with an organic growth rate.${range}`
          : `Revenue added per dollar of capital added over a rolling 3-year period${profile.acquisitionsPctRevenue3y ? ', acquisitions included' : ''}.${range}`,
      });
      // Version 5.13: one heavy (or light) investment period should not set capital efficiency for the whole
      // forecast. With at least 4 rolling figures, the forecast starts at the latest one and moves in a straight
      // line to the company's own median by the final year. Symmetric: a latest figure above the median moves down.
      const target = salesToCapitalTarget(v, sh);
      if (target !== null) {
        out.push({
          key: 's2cTarget', target: 'dcf', field: 'salesToCapitalTarget', label: 'Target sales-to-capital', value: String(target), display: `${fmt(target, 2)}×`, source: profileSource,
          basis: `Median of the last ${sh.length} rolling 3-year figures. The forecast starts at the latest ${fmt(v, 2)}× and moves to ${fmt(target, 2)}× by the final year, so one ${target > v ? 'heavy' : 'light'} investment period does not set the whole forecast.`,
        });
      }
    }
    if (profile.effectiveTaxPct != null) {
      out.push({ key: 'tax', target: 'dcf', field: 'taxPct', label: 'Tax rate', value: String(r1(profile.effectiveTaxPct)), display: `${fmt(profile.effectiveTaxPct)}%`, source: profileSource, basis: '3-year average effective tax rate, kept within a sustainable range.' });
    }
  }

  // Only a long annual record can modestly tilt the conservative nominal baseline; near-term and rebound growth
  // remain separate forecast inputs and never become the terminal rate.
  const revenueHistory = (profile?.revenueHistory ?? [])
    .filter((row) => Number.isFinite(row.fy) && Number.isFinite(row.value) && row.value > 0)
    .sort((a, b) => a.fy - b.fy);
  const hasContinuousLongHistory = revenueHistory.length >= 8
    && revenueHistory.slice(1).every((row, index) => row.fy === revenueHistory[index].fy + 1);
  const revenueHistoryYears = hasContinuousLongHistory ? revenueHistory.length : 0;
  const ownLongRunGrowth = revenueHistoryYears >= 8
    ? profile?.revenueCagr10yPct ?? (
      (Math.pow(revenueHistory[revenueHistory.length - 1].value / revenueHistory[0].value, 1 / (revenueHistoryYears - 1)) - 1) * 100
    )
    : null;
  const stableCap = sustainableStableGrowthPctWithHistory(ownLongRunGrowth, market?.riskFree?.pct, revenueHistoryYears);
  const stableGrowthBasis = revenueHistoryYears >= 8 && ownLongRunGrowth != null && Number.isFinite(ownLongRunGrowth)
    ? `Starts at a 2.5% nominal-economy anchor. The ${revenueHistoryYears}-year revenue CAGR (${fmt(ownLongRunGrowth)}%) gets only 20% weight, after clipping it to −2% to 5%; this keeps one company's history from becoming its permanent growth forecast. The result is bounded to 1.5%–3.0% and kept at least 0.25 percentage points below the ${market?.riskFree ? 'current 10-year Treasury yield' : 'risk-free-rate input'}. Review the terminal-growth sensitivity.`
    : `Uses a 2.5% nominal-economy anchor because fewer than eight reliable annual revenue years are available for a company-specific adjustment. Kept at least 0.25 percentage points below the ${market?.riskFree ? 'current 10-year Treasury yield' : 'risk-free-rate input'}. Review the terminal-growth sensitivity.`;
  {
    out.push({
      key: 'stableGrowth', target: 'dcf', field: 'stableGrowthPct', label: 'Stable growth',
      value: String(r2(stableCap)), display: `${fmt(stableCap, 2)}%`,
      source: 'Default',
      basis: stableGrowthBasis,
    });
  }

  // R18: equity risk premium: the market-implied premium published by the valuation date (never a later one).
  if (market?.erp && market.erp.pct > 0) {
    out.push({ key: 'erp', target: 'dcf', field: 'erpPct', label: 'Equity risk premium', value: String(r2(market.erp.pct)), display: `${fmt(market.erp.pct, 2)}%`, source: 'Market',
      basis: `Market-implied premium for the S&P 500 on ${market.erp.asOf} (Damodaran${market.erp.live ? '' : '; latest published figure held in the app'}): the return investors price in above Treasuries. This is separate from the conservative 2.5% terminal-growth baseline.` });
  }

  // Risk-free rate: today's 10-year Treasury yield.
  if (market?.riskFree && market.riskFree.pct > 0) {
    out.push({ key: 'riskFree', target: 'dcf', field: 'riskFreePct', label: 'Risk-free rate', value: String(r2(market.riskFree.pct)), display: `${fmt(market.riskFree.pct, 2)}%`, source: 'Market', basis: `10-year US Treasury yield on ${market.riskFree.asOf}.` });
  }

  // Beta: peer median (less noisy than one stock), else the company's own adjusted beta.
  if (market) {
    const peerBeta = market.summary.beta.count >= MIN_PEERS ? market.summary.beta.median : null;
    const own = market.beta?.adjusted ?? null;
    if (peerBeta != null || own != null) {
      const b = peerBeta ?? own!;
      out.push({
        key: 'beta', target: 'dcf', field: 'beta', label: 'Beta', value: String(r2(b)), display: fmt(b, 2), source: peerBeta != null ? 'Peers' : 'Price history',
        basis: peerBeta != null
          ? `Median adjusted beta of ${market.summary.beta.count} peers${own != null ? `; the company's own is ${fmt(own, 2)} over ${market.beta!.months} months` : ''}. A peer median is less noisy than one stock's history.`
          : `Company's monthly returns against the S&P 500 over ${market.beta!.months} months, adjusted toward 1.`,
      });
    }
  }

  // R18: exit multiple on operating profit (EV / EBIT), the way analysts quote it, applied to the final forecast
  // year's operating profit. From profitable peers only (loss-makers' multiples price hope and have no profit to divide
  // by), closer matches count more; multiples above 100× (near-zero profit) are left out.
  // Today's multiple uses the same starting margin as the forecast (one-off years adjusted), and only when it is a
  // real profit: below a 3% margin, or above 50×, today's EV / EBIT says more about a depressed year than about value.
  const ownMargin = Number(out.find((x) => x.key === 'marginNow')?.value ?? profile?.operatingMarginPct ?? Number.NaN);
  const rawEvEbit = Number.isFinite(currentEvRevenue) && currentEvRevenue > 0 && ownMargin > 0 ? currentEvRevenue / (ownMargin / 100) : Number.NaN;
  const currentEvEbit = ownMargin >= 3 && rawEvEbit <= 50 ? rawEvEbit : Number.NaN;
  const todayText = Number.isFinite(rawEvEbit) ? `The company trades at ${fmt(rawEvEbit)}× operating profit today.` : 'The company has no operating profit today.';
  const profitablePeers = modelPeers(market)
    .filter((x) => x.evRevenue != null && x.evRevenue > 0 && x.operatingMarginPct != null && x.operatingMarginPct >= 3)
    .map((x) => ({ m: (x.evRevenue as number) / ((x.operatingMarginPct as number) / 100), w: Math.max(1, x.score ?? 1) }))
    .filter((x) => x.m <= 100);
  const wMedian = (pairs: [number, number][]) => {
    const v = [...pairs].sort((a, b) => a[0] - b[0]);
    const t = v.reduce((a, [, w]) => a + w, 0);
    let acc = 0;
    for (const [x, w] of v) { acc += w; if (acc / t >= 0.5) return x; }
    return v[v.length - 1][0];
  };
  if (profitablePeers.length >= MIN_PEERS) {
    const evEbit = wMedian(profitablePeers.map((x) => [x.m, x.w]));
    out.push({
      key: 'exit', target: 'form', field: 'exitMultiple', label: 'Exit EV / EBIT', value: String(r1(evEbit)), display: `${fmt(evEbit)}×`, source: 'Peers',
      basis: `Median EV / operating profit of ${profitablePeers.length} profitable peers (closer matches count more), applied to the final forecast year's operating profit. ${todayText}`,
    });
  } else if (Number.isFinite(currentEvEbit) && profile) {
    out.push({ key: 'exit', target: 'form', field: 'exitMultiple', label: 'Exit EV / EBIT', value: String(r1(currentEvEbit)), display: `${fmt(currentEvEbit)}×`, source: profileSource,
      basis: `Today's multiple of operating profit, because fewer than ${MIN_PEERS} profitable peers were available${peerCount ? ` (${peerCount} found)` : ''}.` });
  }

  return out;
}
