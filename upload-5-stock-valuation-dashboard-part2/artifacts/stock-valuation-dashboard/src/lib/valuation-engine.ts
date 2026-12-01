import { cholesky, matVec } from './math';
import { effectiveSpot } from './curves';
// Shared valuation engine. Every model on the page draws its growth path, discount
// rate and long-run economics from here so the sections stay consistent.

export type DcfBaseInputs = {
  price: number;
  revenueB: number;
  sharesB: number;
  cashB: number;
  debtB: number;
  /** Net non-debt claims (NCI, preferred, warrants less non-operating investments). Bridge only; excluded from WACC. */
  otherClaimsB?: number;
  years: number;
  growthPct: number;
  exitMultiple: number;
  /** Version 5.16: the Treasury par yield curve on the valuation date (maturity in years, yield in %), if available. */
  rfCurve?: { years: number; pct: number }[] | null;
  /** Curves without an explicit type are treated as par and are not used as spot yields. */
  rfCurveKind?: 'par' | 'spot';
  /** R17: an explicit near-term forecast for years 1..k (k ≤ 3): analyst consensus or the user's own. Revenue growth
   *  and operating margin as fractions; a null margin keeps the model's own margin path for that year. Year-1 growth
   *  always equals growthPct (or its override): the path keeps its shape and shifts with it. */
  nearTerm?: NearTerm | null;
  // Version 5.16, asset-heavy businesses (data-centre, telecom, utility and other infrastructure owners).
  /** Reported depreciation of property and equipment, % of revenue (filings). */
  depreciationPctRevenue?: number | null;
  /** Gross property and equipment in service, $bn (filings; excludes land and construction in progress). */
  depreciableAssetsB?: number | null;
  /** The part of debtB that is non-recourse: secured only on the assets it financed, with no claim on the rest.
   *  Included in the equity bridge whenever the pledged assets are included in operating cash flows. */
  nonRecourseDebtB?: number | null;
  /** Sector for the exit-multiple cross-check of the terminal value (see SECTOR_EXIT_EBITDA). */
  sector?: TerminalSector | null;
};

export type NearTerm = { growth: number[]; margin: (number | null)[]; source: 'consensus' | 'manual' };

/** Version 5.16: sectors for the exit-multiple terminal value. */
export type TerminalSector = 'ai-infrastructure' | 'software' | 'utilities' | 'default';
/** EV / EBITDA exit multiples by sector, as proposed on 17 Oct 2026 (hardware obsolescence caps AI infrastructure;
 *  high-margin software earns more; regulated utilities less). They are not derived from market data or tested, so
 *  the blend weight defaults to 0%: the terminal value stays the growth-and-returns formula until a backtest
 *  supports giving the multiple weight. Editable per company. */
export const SECTOR_EXIT_EBITDA: Record<TerminalSector, number> = { 'ai-infrastructure': 8, software: 22, utilities: 10, default: 15 };

/**
 * Sector for the exit multiple, from the business type and how capital-heavy it is: a software or hardware
 * business that spends 25% or more of revenue on capital equipment is treated as AI / data-centre infrastructure
 * (CoreWeave-type GPU clouds), not as asset-light software. Pure.
 */
export function terminalSectorFor(archetype: string | null | undefined, capexPctRevenue: number | null | undefined): TerminalSector {
  const heavy = capexPctRevenue != null && Number.isFinite(capexPctRevenue) && capexPctRevenue >= 25;
  if (archetype === 'utility') return 'utilities';
  if (archetype === 'infrastructure' || ((archetype === 'software' || archetype === 'hardware') && heavy)) return 'ai-infrastructure';
  if (archetype === 'software') return 'software';
  return 'default';
}

/** Yield at a maturity by straight-line interpolation between curve points; flat beyond the ends. Pure. */
export function curveYieldAt(curve: { years: number; pct: number }[], years: number): number {
  const c = [...curve].filter((p) => Number.isFinite(p.years) && Number.isFinite(p.pct)).sort((a, b) => a.years - b.years);
  if (!c.length) return Number.NaN;
  if (years <= c[0].years) return c[0].pct;
  if (years >= c[c.length - 1].years) return c[c.length - 1].pct;
  const j = c.findIndex((p) => p.years >= years);
  const a = c[j - 1], b = c[j];
  return a.pct + ((b.pct - a.pct) * (years - a.years)) / (b.years - a.years);
}

export type DcfForm = {
  riskFreePct: string;
  erpPct: string;
  beta: string;
  preTaxDebtPct: string;
  taxPct: string;
  marginNowPct: string;
  marginTargetPct: string;
  salesToCapital: string;
  stableGrowthPct: string;
  stableRocPct: string;
  // Path to target economics. Blank years/target = reach it by the end of the forecast / no change.
  yearsToTargetMargin: string;
  marginPath: 'linear' | 's-curve';
  salesToCapitalTarget: string;
  // Funding: keep at least this much cash; raise any shortfall with this equity share.
  minCashPctRevenue: string;
  equityFundingPct: string;
  // Version 5.16, asset-heavy businesses. Blank or default values leave the model as it was.
  /** Economic useful life of property and equipment, years (e.g. 3-4 for GPUs, 15+ for buildings). Blank = as reported. */
  economicLifeYears: string;
  /** Maintenance capital spending as a multiple of depreciation (1 = depreciation covers it; 1.1-1.2 when
   *  replacement costs more than the assets being worn out). */
  maintenanceCapexRatio: string;
  /** Weight of the sector exit multiple in the terminal value, % (0 = growth-and-returns formula only). */
  terminalMultipleWeightPct: string;
  /** EV / EBITDA exit multiple; blank = the sector default. */
  terminalExitEbitda: string;
  /** R16: when cash flows arrive. 'mid-year' (institutional default: cash comes in through the year, so each year's
   *  flow is discounted half a year less) or 'end-year' (every flow on the last day of its year). Missing = mid-year. */
  discounting?: 'mid-year' | 'end-year';
};

/** Conservative nominal terminal-growth baseline; never let it reach the risk-free rate. */
export function defaultStableGrowthPct(riskFreePct: number, nominalGrowthAnchorPct = 2.5): number {
  return Number.isFinite(riskFreePct) ? Math.min(nominalGrowthAnchorPct, riskFreePct - 0.25) : nominalGrowthAnchorPct;
}

// Illustrative starting assumptions, not verified current market observations. Refresh or review before use.
export const dcfDefaults: DcfForm = {
  riskFreePct: '5.24',
  erpPct: '4.23', // Damodaran's implied premium for 1 January 2026; replaced by the market figure for the valuation date
  beta: '1.0',
  preTaxDebtPct: '6.0',
  taxPct: '21',
  marginNowPct: '40',
  marginTargetPct: '38',
  salesToCapital: '1.5',
  stableGrowthPct: '2.5',
  stableRocPct: '',
  yearsToTargetMargin: '',
  marginPath: 'linear',
  salesToCapitalTarget: '',
  minCashPctRevenue: '5',
  equityFundingPct: '70',
  economicLifeYears: '',
  maintenanceCapexRatio: '1',
  terminalMultipleWeightPct: '0',
  terminalExitEbitda: '',
  discounting: 'mid-year',
};

export type DcfOverrides = {
  waccShift?: number;
  stableGrowthPct?: number;
  stableRocPct?: number;
  holdYears?: number;
  growthPct?: number;
  marginTargetPct?: number;
  salesToCapitalScale?: number;
};

const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const blank = (v: string | undefined) => v === undefined || v.trim() === '' || !Number.isFinite(Number(v));
/** Required inputs: a blank or invalid field is missing (NaN), never a silent 0. A blank beta used to become 0,
 *  cutting the discount rate to the risk-free rate; a blank tax rate became 0% tax. Both inflated the value. */
const req = (v: string | undefined) => (blank(v) ? Number.NaN : Number(v));
const smoothstep = (x: number) => x * x * (3 - 2 * x);

/** Years the starting growth rate is held before it fades to stable growth (version 5.2: 1 year, was half the
 *  forecast). Revenue growth rates persist much less than a long hold assumes: on the 2015-2018 backtest dates the
 *  growth-company revenue forecasts missed by 26% against 10% for simply assuming no change, and Chan, Karceski and
 *  Lakonishok (Journal of Finance, 2003) found "scant persistence in growth beyond chance". */
export const defaultHoldYears = (years: number) => (Math.max(1, Math.round(years)) >= 2 ? 1 : 0);

/** Very fast growth is the hardest to sustain, so above 15% a year it is held for proportionally fewer
 *  years before fading (e.g. 30% growth is held half as long). A zero hold stays zero. */
export const growthAdjustedHold = (holdYears: number, growthPct: number) => (growthPct > 15 && holdYears > 0 ? Math.max(1, Math.round((holdYears * 15) / growthPct)) : holdYears);

/** Growth for each forecast year: hold the starting rate, then fade linearly toward stable growth. */
export function growthPath(g0: number, gs: number, years: number, holdYears: number, nearTerm?: { growth: number[] } | null): number[] {
  const N = Math.max(1, Math.round(years));
  // R17: with a near-term forecast, years 1..K follow it (shifted so year 1 equals g0), then fade in a straight line.
  if (nearTerm && nearTerm.growth.length) {
    const K = Math.min(nearTerm.growth.length, 3, N);
    const shift = g0 - nearTerm.growth[0];
    const gK = nearTerm.growth[K - 1] + shift;
    return Array.from({ length: N }, (_, i) => (i + 1 <= K ? nearTerm.growth[i] + shift : gK + (gs - gK) * ((i + 1 - K) / (N - K + 1))));
  }
  const hold = Math.min(Math.max(0, Math.round(holdYears)), N);
  const out: number[] = [];
  for (let year = 1; year <= N; year += 1) {
    out.push(year <= hold ? g0 : g0 + (gs - g0) * ((year - hold) / (N - hold + 1)));
  }
  return out;
}

export function revenueAfterPath(revenue: number, g0: number, gs: number, years: number, holdYears: number, nearTerm?: { growth: number[] } | null) {
  return growthPath(g0, gs, years, holdYears, nearTerm).reduce((rev, g) => rev * (1 + g), revenue);
}

/** Average annual growth equivalent to a growth path, for plain-language display. */
export function pathCagr(g0: number, gs: number, years: number, holdYears: number) {
  const N = Math.max(1, Math.round(years));
  return Math.pow(revenueAfterPath(1, g0, gs, years, holdYears), 1 / N) - 1;
}

export function runDcf(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides = {}) {
  const rf = req(f.riskFreePct) / 100;
  const erp = req(f.erpPct) / 100;
  const beta = req(f.beta);
  const kdPre = req(f.preTaxDebtPct) / 100;
  const t = req(f.taxPct) / 100;
  const m0 = req(f.marginNowPct) / 100;
  const mT = (o.marginTargetPct ?? req(f.marginTargetPct)) / 100;
  const s2cScale = o.salesToCapitalScale ?? 1;
  const s2c0 = req(f.salesToCapital) * s2cScale;
  const s2cT = (blank(f.salesToCapitalTarget) ? req(f.salesToCapital) : n(f.salesToCapitalTarget)) * s2cScale;
  const gs = (o.stableGrowthPct ?? req(f.stableGrowthPct)) / 100;
  const rocInputPct = o.stableRocPct ?? (blank(f.stableRocPct) ? null : req(f.stableRocPct));
  const g0 = (o.growthPct ?? base.growthPct) / 100;
  // Bound computation even for malformed input; validation below withholds its value.
  const N = Number.isFinite(base.years) ? Math.min(100, Math.max(1, Math.round(base.years))) : 1;
  const holdYears = o.holdYears ?? defaultHoldYears(N);
  const yearsToTarget = blank(f.yearsToTargetMargin) ? N : Math.max(1, Math.round(n(f.yearsToTargetMargin)));
  // Version 5.16, asset-heavy businesses.
  // Depreciation: with an economic useful life, depreciation is the assets in service spread over that life
  // (straight line on gross cost). A life shorter than the one in the accounts, as for GPUs that become obsolete in
  // 3-4 years but are depreciated over 6, is accelerated depreciation: the extra charge comes off the operating
  // margin every year, so margins and the terminal value reflect what the assets really cost to keep.
  const reportedDepPct = base.depreciationPctRevenue != null && Number.isFinite(base.depreciationPctRevenue) && base.depreciationPctRevenue >= 0 ? base.depreciationPctRevenue / 100 : Number.NaN;
  const life = blank(f.economicLifeYears) ? Number.NaN : n(f.economicLifeYears);
  const economicDepPct = Number.isFinite(life) && life >= 1 && (base.depreciableAssetsB ?? 0) > 0 && base.revenueB > 0 ? (base.depreciableAssetsB! / life) / base.revenueB : Number.NaN;
  const depPct = Number.isFinite(economicDepPct) ? economicDepPct : reportedDepPct;
  const depAdj = Number.isFinite(economicDepPct) && Number.isFinite(reportedDepPct) ? economicDepPct - reportedDepPct : 0;
  // Maintenance capital spending: depreciation (already inside operating profit) covers keeping the existing assets
  // running when the ratio is 1. Above 1, the extra is a cash cost too. It is never assumed below depreciation.
  const maintRatio = blank(f.maintenanceCapexRatio) ? 1 : Math.min(3, Math.max(1, n(f.maintenanceCapexRatio)));
  const extraMaintPct = Number.isFinite(depPct) ? (maintRatio - 1) * depPct : 0;
  // R17 near-term forecast: years 1..K come from it; afterwards growth fades to stable growth and margins move to target.
  const near = base.nearTerm && base.nearTerm.growth.length ? base.nearTerm : null;
  const K = near ? Math.min(near.growth.length, 3, N) : 0;
  let Km = 0;
  while (near && Km < K && near.margin[Km] != null && Number.isFinite(near.margin[Km] as number)) Km += 1;
  const marginAt = (year: number) => {
    if (Km > 0 && year <= Km) return (near!.margin[year - 1] as number) - depAdj;
    if (Km > 0) {
      const start = near!.margin[Km - 1] as number;
      const reach = Math.max(yearsToTarget, Km + 1);
      const x = Math.min(1, (year - Km) / (reach - Km));
      return start + (mT - start) * (f.marginPath === 's-curve' ? smoothstep(x) : x) - depAdj;
    }
    const x = Math.min(1, year / yearsToTarget);
    return m0 + (mT - m0) * (f.marginPath === 's-curve' ? smoothstep(x) : x) - depAdj;
  };
  const mTe = mT - depAdj;
  const s2cAt = (year: number) => s2c0 + (s2cT - s2c0) * (year / N);
  const minCashPct = Math.max(0, n(f.minCashPctRevenue)) / 100;
  const equityShare = Math.min(1, Math.max(0, n(f.equityFundingPct) / 100));

  const equityMkt = base.price * base.sharesB;
  const debt = base.debtB;
  const wE = equityMkt + debt > 0 ? equityMkt / (equityMkt + debt) : 1;
  const wD = 1 - wE;
  const costEquity = rf + beta * erp;
  const costDebtAfterTax = kdPre * (1 - t);
  const wacc = costEquity * wE + costDebtAfterTax * wD + (o.waccShift ?? 0);
  // Version 5.16: term structure. A cash flow arriving in year t is discounted at a cost of capital built on the
  // t-year zero-coupon yield instead of the 10-year yield for every year. The curve keeps its shape but is shifted so
  // its 10-year point equals the risk-free input, so editing that input still moves every rate. Only explicitly identified annual-effective spot curves are accepted.
  // A par-only source falls back to the flat risk-free input, never silently treated as a spot curve.
  const curve = base.rfCurveKind === 'spot' && base.rfCurve && base.rfCurve.every(p=>Number.isFinite(p.years)&&p.years>0&&Number.isFinite(p.pct)&&p.pct>-100) && new Set(base.rfCurve.map(p=>p.years)).size===base.rfCurve.length && base.rfCurve.length >= 2 && base.rfCurve.some((p) => p.years <= 1) ? base.rfCurve : null;
  const curve10 = curve ? effectiveSpot(curve.map(p => ({years:p.years,rate:p.pct/100})), 10) * 100 : Number.NaN;
  const rfAt = (t: number) => (curve && Number.isFinite(curve10) ? rf + (effectiveSpot(curve.map(p => ({years:p.years,rate:p.pct/100})), t) * 100 - curve10) / 100 : rf);
  // Computed once per forecast year (the Monte Carlo calls runDcf 10,000 times).
  const waccYears = Array.from({ length: N }, (_, i) => (rfAt(i + 1) + beta * erp) * wE + costDebtAfterTax * wD + (o.waccShift ?? 0));
  const waccAt = (t: number) => waccYears[t - 1] ?? ((rfAt(t) + beta * erp) * wE + costDebtAfterTax * wD + (o.waccShift ?? 0));
  // Stable period: beta drifts to 1.
  const stableCostEquity = rf + 1 * erp;
  const stableWacc = stableCostEquity * wE + costDebtAfterTax * wD + (o.waccShift ?? 0);
  // A blank form field defaults to cost of capital; the App can override this with the filing-based return.
  const rocS = (rocInputPct ?? stableWacc * 100) / 100;

  const path = growthPath(g0, gs, N, holdYears, near);
  // Revenue contraction does not prove capital can be liquidated at book value: no automatic cash release.
  // reinvestment is the growth capital (revenue added ÷ sales-to-capital); maintenanceCapex is what keeps the
  // existing assets running; normalizedFcff is operating profit after tax less maintenance only (the cash the assets
  // in place produce with no growth), shown for comparison and not used in the value.
  const rows: { year: number; growth: number; revenue: number; margin: number; nopat: number; reinvestment: number; fcff: number; pv: number; cash: number; raised: number; newShares: number; newDebt: number; depreciation: number; maintenanceCapex: number; normalizedFcff: number }[] = [];
  let prevRev = base.revenueB;
  // R16: mid-year convention. Year t's cash flow is discounted for t - 0.5 years; the terminal value is a year-end
  // figure (value at the end of year N of the flows after it) and is discounted for N years.
  const midYear = f.discounting !== 'end-year';
  let discount = 1;
  let cash = base.cashB;
  let unfundedCash = base.cashB;
  let runwayYears: number | null = null;
  let capitalRaised = 0;
  let newSharesB = 0;
  for (const [i, growth] of path.entries()) {
    const year = i + 1;
    const revenue = prevRev * (1 + growth);
    const margin = marginAt(year);
    // Taxes apply only to profits; losses are not given a tax credit here.
    const nopat = revenue * margin * (margin > 0 ? 1 - t : 1);
    const s2c = s2cAt(year);
    const reinvestment = !Number.isFinite(s2c) ? Number.NaN : s2c > 0 ? Math.max(0, revenue - prevRev) / s2c : Number.NaN;
    const depreciation = Number.isFinite(depPct) ? depPct * revenue : Number.NaN;
    const maintenanceCapex = Number.isFinite(depPct) ? maintRatio * depreciation : Number.NaN;
    const normalizedFcff = nopat - extraMaintPct * revenue;
    const fcff = normalizedFcff - reinvestment;
    discount = Math.pow(1 + waccAt(year), year);
    const flowDiscount = midYear ? Math.pow(1 + waccAt(year), year - 0.5) : discount;
    // Runway: how long current cash lasts with no new funding.
    const before = unfundedCash;
    unfundedCash += fcff;
    if (runwayYears === null && unfundedCash < 0) runwayYears = year - 1 + (fcff < 0 ? before / -fcff : 0);
    // Funding: top cash back up to the minimum; the equity share is issued at the projected market price.
    cash += fcff;
    let raised = 0;
    let issued = 0;
    let newDebt = 0;
    const floor = minCashPct * revenue;
    if (cash < floor) {
      raised = floor - cash;
      cash = floor;
      const equity = raised * equityShare;
      newDebt = raised - equity;
      const issuePrice = base.price * Math.pow(1 + costEquity, year);
      issued = issuePrice > 0 ? equity / issuePrice : 0;
      newSharesB += issued;
      capitalRaised += raised;
    }
    rows.push({ year, growth, revenue, margin, nopat, reinvestment, fcff, pv: fcff / flowDiscount, cash, raised, newShares: issued, newDebt, depreciation, maintenanceCapex, normalizedFcff });
    prevRev = revenue;
  }

  const revN = prevRev;
  const nopatN1 = revN * (1 + gs) * mTe * (mTe > 0 ? 1 - t : 1);
  const stableReinvestRate = rocS > 0 ? Math.max(0, gs) / rocS : Number.NaN;
  const fcffN1 = nopatN1 * (1 - stableReinvestRate) - extraMaintPct * revN * (1 + gs);
  const gordonTerminalValue = stableWacc > gs ? fcffN1 / (stableWacc - gs) : Number.NaN;
  // With mid-year timing the perpetuity's flows arrive half a year earlier than the formula assumes. The exit-multiple
  // value is a year-end sale price and is not adjusted.
  const midYearFactor = midYear ? Math.sqrt(1 + stableWacc) : 1;
  const gordonAtN = gordonTerminalValue * midYearFactor;
  // Version 5.16: optional blend with a sector exit multiple on final-year EBITDA (operating profit + depreciation).
  const sector: TerminalSector = base.sector ?? 'default';
  const terminalMultiple = blank(f.terminalExitEbitda) ? SECTOR_EXIT_EBITDA[sector] : n(f.terminalExitEbitda);
  const terminalMultipleWeight = Math.min(1, Math.max(0, n(f.terminalMultipleWeightPct) / 100));
  const ebitdaN = revN * (marginAt(N) + (Number.isFinite(depPct) ? depPct : 0));
  const exitTerminalValue = terminalMultiple > 0 ? terminalMultiple * ebitdaN : Number.NaN;
  const terminalValue = terminalMultipleWeight >= 1 && Number.isFinite(exitTerminalValue) ? exitTerminalValue
    : terminalMultipleWeight > 0 && Number.isFinite(exitTerminalValue)
      ? (1 - terminalMultipleWeight) * gordonAtN + terminalMultipleWeight * exitTerminalValue
      : gordonAtN;
  const pvTerminal = terminalValue / discount;
  const pvExplicit = rows.reduce((s, r) => s + r.pv, 0);
  const operatingValue = pvExplicit + pvTerminal;
  // Consolidated FCFF includes the assets pledged to non-recourse lenders.
  // Those lenders must be paid before common shareholders; recourse status does not erase the claim.
  const nonRecourseDebtB = recourseSplit(debt, base.nonRecourseDebtB);
  const recourseDebtB = debt - nonRecourseDebtB;
  const otherClaimsB = base.otherClaimsB ?? 0;
  const equityValue = operatingValue + base.cashB - debt - otherClaimsB;
  // Financing scenarios are diagnostic: a company that needs outside money gets a funding review, not a call.
  const perShareBeforeDilution = base.sharesB > 0 ? equityValue / base.sharesB : Number.NaN;
  const validationErrors: string[] = [];
  const requireInput = (ok: boolean, reason: string) => { if (!ok) validationErrors.push(reason); };
  requireInput([base.price, base.revenueB, base.sharesB].every(v => Number.isFinite(v) && v > 0), 'Price, revenue and shares must be positive and finite.');
  requireInput([base.cashB, debt].every(v => Number.isFinite(v) && v >= 0) && Number.isFinite(otherClaimsB), 'Cash and debt must be finite and nonnegative; other claims must be finite.');
  requireInput(Number.isInteger(base.years) && base.years >= 1 && base.years <= 100, 'Forecast horizon must be an integer from 1 to 100 years.');
  requireInput(Number.isFinite(t) && t >= 0 && t <= 1, 'Tax rate must be between 0% and 100%.');
  requireInput([m0, mT].every(v => Number.isFinite(v) && v <= 1), 'Operating margins must be finite and at most 100%.');
  requireInput([g0, gs].every(v => Number.isFinite(v) && v > -1), 'Growth rates must be finite and greater than -100%.');
  requireInput([s2c0, s2cT].every(v => Number.isFinite(v) && v > 0), 'Sales-to-capital ratios must be positive and finite.');
  requireInput(waccYears.every(v => Number.isFinite(v) && v > 0) && Number.isFinite(stableWacc) && stableWacc > 0, 'Discount rates must be positive and finite.');
  if (terminalMultipleWeight < 1) {
    requireInput(stableWacc > gs, 'Terminal discount rate must exceed perpetual growth.');
    requireInput(Number.isFinite(rocS) && rocS > 0 && (gs <= 0 || gs <= rocS), 'Positive perpetual growth requires a positive return on capital at least as large as growth.');
  }
  const optionalNumber = (value: string | undefined, valid: (x: number) => boolean, label: string) => {
    if (value !== undefined && value.trim() !== '') requireInput(Number.isFinite(Number(value)) && valid(Number(value)), label);
  };
  optionalNumber(f.salesToCapitalTarget, x => x > 0, 'Target sales-to-capital must be positive.');
  optionalNumber(f.yearsToTargetMargin, x => Number.isInteger(x) && x >= 1 && x <= N, 'Margin transition must be an integer within the forecast horizon.');
  optionalNumber(f.minCashPctRevenue, x => x >= 0 && x <= 100, 'Minimum cash must be between 0% and 100% of revenue.');
  optionalNumber(f.equityFundingPct, x => x >= 0 && x <= 100, 'Equity funding share must be between 0% and 100%.');
  optionalNumber(f.maintenanceCapexRatio, x => x >= 1 && x <= 3, 'Maintenance ratio must be between 1 and 3; unsupported ratios need an explicit capital schedule.');
  optionalNumber(f.economicLifeYears, x => x >= 1 && x <= 100, 'Economic useful life must be between 1 and 100 years.');
  optionalNumber(f.terminalMultipleWeightPct, x => x >= 0 && x <= 100, 'Terminal multiple weight must be between 0% and 100%.');
  optionalNumber(f.terminalExitEbitda, x => x > 0, 'Exit EBITDA multiple must be positive.');
  requireInput(Number.isFinite(holdYears) && holdYears >= 0 && holdYears <= N, 'Growth hold period must be within the forecast horizon.');
  requireInput(erp >= 0 && kdPre >= 0 && Number.isFinite(erp) && Number.isFinite(kdPre), 'Equity risk premium and debt cost must be finite and nonnegative.');
  requireInput(base.nonRecourseDebtB == null || (Number.isFinite(base.nonRecourseDebtB) && base.nonRecourseDebtB >= 0 && base.nonRecourseDebtB <= debt), 'Non-recourse debt must be a reconciled subset of total debt.');
  if (f.economicLifeYears?.trim()) requireInput(Number.isFinite(economicDepPct) && Number.isFinite(reportedDepPct), 'Economic depreciation requires gross depreciable assets and reported depreciation.');
  if (maintRatio > 1) requireInput(Number.isFinite(depPct), 'Maintenance above depreciation requires a supported depreciation input.');
  if (terminalMultipleWeight > 0) requireInput(Number.isFinite(depPct) && ebitdaN > 0 && Number.isFinite(exitTerminalValue), 'An EBITDA exit value requires reported depreciation and positive terminal EBITDA.');
  if (terminalMultipleWeight < 1) requireInput(fcffN1 > 0, 'A continuing-business perpetuity requires positive sustainable cash flow; use a finite-life or distress model otherwise.');
  if (near) {
    requireInput(near.growth.slice(0, K).every((g) => Number.isFinite(g) && g > -1), 'Near-term revenue growth must be finite and above -100%.');
    requireInput(near.margin.slice(0, K).every((m) => m == null || (Number.isFinite(m) && m <= 1)), 'Near-term operating margins must be finite and at most 100%.');
  }
  requireInput(Number.isFinite(equityValue), 'Model did not produce a finite equity value.');
  // FCFF already deducts operating investment/funding needs. The old mix of discounted
  // equity proceeds and undiscounted future share issuance was not a consistent ownership model.
  // Keep the funding scenario as a warning (fundingReview below); the value is per share outstanding today.
  const perShare = validationErrors.length ? Number.NaN : perShareBeforeDilution;
  const breakevenYear = rows.find((r) => r.fcff > 0)?.year ?? null;
  const impliedExitMultiple = revN > 0 ? terminalValue / revN : Number.NaN;
  const terminalShare = operatingValue > 0 ? pvTerminal / operatingValue : Number.NaN;
  // After-tax return earned on each new dollar reinvested during the forecast.
  const incrementalRoc = s2cT * mTe * (mTe > 0 ? 1 - t : 1);
  // Version 5.19: the same return measured on capital at the start of the year, which is how the long-run formula
  // (reinvestment = growth / return) and the filings' return on capital measure it. With it, a business already in
  // steady state has the same value whatever the forecast length. Without the (1 + growth), the forecast cap on the
  // long-run return sat 2-3% (relative) too low.
  const steadyStateRoc = incrementalRoc * (1 + gs);
  // Version 5.16: the business as it is today with no growth: this year's operating profit after tax and
  // maintenance, forever, at today's cost of capital. No growth means no growth capital, so this is the one place a
  // free cash flow without growth spending is consistent. The gap to the full value is what growth adds.
  const nopat0 = base.revenueB * (m0 - depAdj) * (m0 - depAdj > 0 ? 1 - t : 1) - extraMaintPct * base.revenueB;
  const noGrowthPerShare = wacc > 0 && base.sharesB > 0 ? ((nopat0 / wacc) * (midYear ? Math.sqrt(1 + wacc) : 1) + base.cashB - debt - otherClaimsB) / base.sharesB : Number.NaN;
  const enterpriseValue = base.price * base.sharesB + base.debtB + otherClaimsB - base.cashB;
  const nextFcf = rows[0]?.fcff ?? Number.NaN;
  const evToFcf = nextFcf > 0 ? enterpriseValue / nextFcf : Number.NaN;

  const waccByYear = path.map((_, i) => waccAt(i + 1));
  const result = {
    rf, erp, beta, costEquity, costDebtAfterTax, wE, wD, wacc, stableWacc, gs, rocS, t, g0, holdYears, waccByYear, termStructure: !!curve,
    rows, revN, terminalValue, pvTerminal, pvExplicit, operatingValue, equityValue, perShare,
    impliedExitMultiple, terminalShare, stableReinvestRate, incrementalRoc, steadyStateRoc, evToFcf,
    m0, mT, yearsToTarget, fcffN1, runwayYears, capitalRaised, newSharesB, dilutionPct: base.sharesB > 0 ? (newSharesB / base.sharesB) * 100 : 0,
    perShareBeforeDilution, breakevenYear, N,
    depPct, reportedDepPct, economicDepPct, depAdj, maintRatio, mTe,
    gordonTerminalValue, exitTerminalValue, terminalMultiple, terminalMultipleWeight, sector, ebitdaN,
    nonRecourseDebtB, recourseDebtB, otherClaimsB, noGrowthPerShare, validationErrors, midYear, midYearFactor,
    nearTermYears: K, nearTermMarginYears: Km, nearTermSource: near?.source ?? null,
  };
  return { ...result, fundingReview: capitalRaised > 1e-8 };
}

export type DcfRun = ReturnType<typeof runDcf>;

/** Version 5.17: the non-recourse part of total debt, between 0 and the total. Pure. */
export function recourseSplit(totalDebtB: number, nonRecourseDebtB: number | null | undefined): number {
  const nr = nonRecourseDebtB ?? 0;
  return Number.isFinite(nr) && Number.isFinite(totalDebtB) ? Math.min(Math.max(0, totalDebtB), Math.max(0, nr)) : 0;
}

/** R16: the standard banker's sensitivity table. Value per share for each cost-of-capital shift (columns, in points)
 *  and each perpetual growth rate (rows, around the one in use). A cell the model cannot value is NaN. Pure. */
export function waccGrowthGrid(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides = {}, shiftsPts = [-1, -0.5, 0, 0.5, 1], growthOffsetsPts = [-1, -0.5, 0, 0.5, 1]) {
  const centre = runDcf(base, f, o);
  const g0 = centre.gs * 100;
  const growths = growthOffsetsPts.map((d) => Math.round((g0 + d) * 100) / 100);
  const cells = growths.map((g) => shiftsPts.map((s) => runDcf(base, f, { ...o, stableGrowthPct: g, waccShift: (o.waccShift ?? 0) + s / 100 }).perShare));
  return { shiftsPts, growths, cells, waccPct: centre.wacc * 100, growthPct: g0 };
}

export function terminalCases(stableGrowthPct: number, stableRocPct: number, stableWaccPct: number) {
  // A downside case cannot assume a higher terminal return than the base case. R19: when the base case earns at least
  // the cost of capital, the bear case loses up to 4 points of excess return but not more: its return does not go below
  // the base case's cost of capital (the bear case also adds half a point to the cost of capital, so it then earns half
  // a point less than its own). The 0.05-point tolerance keeps rounding (a return of 7.3% against 7.300000000000001%)
  // from switching the floor off. A base case below the cost of capital (only possible when the return is typed in by
  // hand: the moat link never sets one) keeps the 4-point cut. Keep a small positive floor for the stable
  // reinvestment formula.
  const bearRoc = stableRocPct >= stableWaccPct - 0.05
    ? Math.min(stableRocPct, Math.max(stableWaccPct, stableRocPct - 4))
    : Math.min(stableRocPct, Math.max(0.1, stableRocPct - 4));
  return {
    bear: { label: 'Bear', growth: Math.max(0, stableGrowthPct - 0.75), roc: bearRoc, waccShift: 0.005 },
    base: { label: 'Base', growth: stableGrowthPct, roc: stableRocPct, waccShift: 0 },
    bull: { label: 'Bull', growth: stableGrowthPct, roc: stableRocPct + 4, waccShift: 0 },
  };
}

export type MoatLink = {
  score: number; rating: string; stableRocPct: number; holdYears: number; spreadPts: number; evidenceOnly: boolean;
  /** Spread the score alone would give, before the caps below. */
  scoreSpreadPts: number;
  /** What limited the spread, if anything: the company's own record, or the return the forecast earns on new capital. */
  cappedBy: 'record' | 'forecast' | null;
  /** R19: why the record rule gives what it gives: too few years (or none), a median at or below the cost of capital,
   *  an excess too small to round to half a point, or a premium. */
  recordBasis: 'none' | 'short' | 'below' | 'small' | 'premium';
  /** R19: the record rule's premium, points, before the caps (0 unless 'premium'). */
  recordSpreadPts: number;
  /** R19: share of the premium that comes from the record (100 with no factors scored, 0 with all seven). */
  recordSharePct: number;
};

/** Limits on the long-run return, from the company's own numbers (version 5.13). */
export type MoatBounds = {
  /** Average after-tax return on invested capital over recent years, from filings. */
  recordRocPct?: number | null;
  /** After-tax return the forecast itself earns on new capital, on start-of-year capital like the record
   *  (sales-to-capital x margin x (1 - tax) x (1 + long-run growth); runDcf's steadyStateRoc). */
  forecastRocPct?: number | null;
  /** R19: median after-tax return on invested capital over the record, and how many years it covers. With no moat
   *  factors scored, half the median's excess over the cost of capital persists (at most 10 pts, 3+ years). */
  recordMedianRocPct?: number | null;
  recordYears?: number;
};

/** R19: median return on invested capital over the last ten reported years, and how many years there are. A median,
 *  not an average, so one year on near-zero or negative capital (a buyback-heavy balance sheet) does not set it. Pure. */
export function roicRecord(history: { value: number }[] | null | undefined): { medianPct: number | null; years: number } {
  const v = (history ?? []).slice(-10).map((r) => r.value).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { medianPct: null, years: 0 };
  return { medianPct: (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2, years: v.length };
}

/** Share of the company's median excess return assumed to persist after the forecast when no moat is scored. */
export const RECORD_PREMIUM_SHARE = 0.5;
/** Fewest years of return-on-capital record before it can set a premium. */
export const RECORD_PREMIUM_MIN_YEARS = 3;

/**
 * Translate the moat score into valuation inputs.
 * Long-run return on capital: the score can add up to 10 pts. R19: with no factors scored the company's record sets the
 * premium (below); scoring factors moves it toward the score in proportion to the factors scored. A partial
 * assessment cannot receive a full moat rating or extend the growth hold. Never above (a) the company's
 * own average return on capital or (b) the return
 * the forecast already assumes on new capital, and never below the cost of capital. Excess returns are allowed to
 * persist only as far as the company's own numbers show them; with no record, the score alone sets them.
 * Growth hold (version 5.8, unchanged): an evidence-only score does not extend it; a manual rating may, by up to 2 years.
 */
export function moatLink(score: number, stableWaccPct: number, years: number, evidenceOnly = false, bounds: MoatBounds = {}, scoredFactors = 7): MoatLink {
  const N = Math.max(1, Math.round(years));
  // Financial evidence is a check on a user's moat assessment, not a substitute for one: with no factors scored, the
  // score does not create a premium (R19: the company's own record does, below).
  const assessedScore = evidenceOnly ? 30 : score;
  const strength = Math.min(1, Math.max(0, (assessedScore - 30) / 70));
  const coverage = evidenceOnly ? 0 : Math.min(1, Math.max(0, scoredFactors / 7));
  // R19: with no factors scored, the company's own record sets the premium instead of assuming none: half its median
  // excess return over the cost of capital persists after the forecast, at most 10 pts, from at least three years of
  // record. A record at or below the cost of capital gives none. The same rule for every company; scoring factors moves
  // the premium toward the score in proportion to the factors scored (all seven: the score alone).
  const med = bounds.recordMedianRocPct;
  const recordYears = bounds.recordYears ?? 0;
  const hasRecord = med != null && Number.isFinite(med) && recordYears > 0;
  const recordSpread = hasRecord && recordYears >= RECORD_PREMIUM_MIN_YEARS
    ? Math.round(Math.min(10, Math.max(0, RECORD_PREMIUM_SHARE * (med - stableWaccPct))) * 2) / 2 : 0;
  const recordBasis: MoatLink['recordBasis'] = !hasRecord ? 'none' : recordYears < RECORD_PREMIUM_MIN_YEARS ? 'short'
    : med <= stableWaccPct ? 'below' : recordSpread === 0 ? 'small' : 'premium';
  // Scoring factors moves the premium from the record to the analyst's judgment in proportion to the factors scored:
  // none scored, the record; all seven, the score alone. A partial assessment therefore never wipes out a record.
  const scoreSpreadPts = Math.round(((1 - coverage) * recordSpread + coverage * strength * 10) * 2) / 2;
  const rating = evidenceOnly ? (recordSpread > 0 ? 'From the record' : 'Not assessed') : scoredFactors < 4 ? 'Partial assessment' : score >= 70 ? 'Wide moat' : score >= 40 ? 'Narrow moat' : 'No moat';
  let upper = stableWaccPct + scoreSpreadPts;
  let cappedBy: MoatLink['cappedBy'] = null;
  const caps: [number | null | undefined, 'record' | 'forecast'][] = [[bounds.recordRocPct, 'record'], [bounds.forecastRocPct, 'forecast']];
  for (const [roc, label] of caps) {
    if (roc == null || !Number.isFinite(roc)) continue;
    if (roc < upper) { upper = roc; cappedBy = label; }
  }
  // Rounded down to 0.1 pt so it never exceeds a cap, but never below the cost of capital (rounded up): a
  // rounded-down 9.2% against a 9.22% rate made the terminal period destroy value and printed "9.2% is below 9.2%".
  const stableRocPct = Math.max(Math.floor(upper * 10 + 1e-9) / 10, Math.ceil(stableWaccPct * 10 - 1e-9) / 10);
  const spreadPts = Math.max(0, Math.round((stableRocPct - stableWaccPct) * 100) / 100);
  const holdYears = evidenceOnly || scoredFactors < 4 ? defaultHoldYears(N) : score >= 70 ? Math.min(2, Math.max(0, N - 1)) : score >= 40 ? defaultHoldYears(N) : 0;
  return { score, rating, spreadPts, scoreSpreadPts, cappedBy, stableRocPct, holdYears, evidenceOnly, recordBasis, recordSpreadPts: recordSpread, recordSharePct: Math.round((1 - coverage) * 100) };
}

/** Automatic filing-record terminal return. No subjective score or growth-period extension is applied. */
export function recordBasedStableRoc(stableWaccPct: number, years: number, bounds: MoatBounds = {}): MoatLink {
  return moatLink(30, stableWaccPct, years, true, bounds, 0);
}

export type ScenarioInput = { key: 'bear' | 'base' | 'bull'; label: string; growthPct: number; weight: number };

/** Blend only a fully valid probability-weighted set. Invalid zero-weight cases do not contribute. */
export function weightedScenarioValue(rows: { value: number; weight: number }[]) {
  if (!rows.length || rows.some((r) => !Number.isFinite(r.weight) || r.weight < 0)) return Number.NaN;
  const active = rows.filter((r) => r.weight > 0);
  const totalWeight = active.reduce((sum, r) => sum + r.weight, 0);
  if (!(totalWeight > 0) || active.some((r) => !Number.isFinite(r.value))) return Number.NaN;
  const weightedSum = active.reduce((sum, r) => sum + r.value * r.weight, 0);
  return Number.isFinite(weightedSum) ? weightedSum / totalWeight : Number.NaN;
}

/** Run the cash-flow model for each scenario and blend by probability. */
export function scenarioDcf(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides, scenarios: ScenarioInput[]) {
  const rows = scenarios.map((s) => ({ ...s, value: runDcf(base, f, { ...o, growthPct: s.growthPct }).perShare }));
  const weighted = weightedScenarioValue(rows);
  return { rows, weighted };
}

// ---------------------------------------------------------------------------
// Company type: decides forecast length and which methods deserve weight.

export type CompanyClass = 'mature' | 'growth' | 'preprofit' | 'financial' | 'reit';

export const classInfo: Record<CompanyClass, { label: string; horizon: number; framework: string }> = {
  mature: { label: 'Mature, profitable', horizon: 5, framework: '5-year cash-flow forecast with multiples as a cross-check' },
  growth: { label: 'Growing, profitable', horizon: 7, framework: '7-year cash-flow forecast; growth must be funded by returns on capital' },
  preprofit: { label: 'Pre-profit / high-growth', horizon: 10, framework: '10-year transition forecast: margin path, cash runway, funding and dilution' },
  financial: { label: 'Bank or financial', horizon: 5, framework: 'Not suited to this model: banks need an excess-return or dividend model' },
  reit: { label: 'Real estate investment trust', horizon: 5, framework: 'Not suited to this model: REITs need an AFFO / net-asset-value model' },
};

export type ClassifyInput = {
  operatingMarginPct: number;
  startingGrowthPct: number;
  revenueCagr5yPct?: number | null;
  profitableYearsOf10?: number | null;
  historyYears?: number | null;
  freeCashFlowB?: number | null;
  freeCashFlowAfterStockCompB?: number | null;
  stockCompPctRevenue?: number | null;
  marginVolatilityPts?: number | null;
  sectorFlag?: string | null;
};

export function classifyCompany(x: ClassifyInput): { cls: CompanyClass; reasons: string[] } {
  const reasons: string[] = [];
  if (x.sectorFlag === 'bank') return { cls: 'financial', reasons: ['Filings report deposits or loan books, the signature of a bank or lender.'] };
  if (x.sectorFlag === 'reit') return { cls: 'reit', reasons: ['Investment property makes up most of the balance sheet.'] };
  // Use the forward starting rate the model actually proposes. A stale five-year CAGR can be
  // much higher than current growth after a company matures; using max(5y CAGR, current) would
  // incorrectly keep former hyper-growth companies on the longer growth-company horizon.
  const growth = Number.isFinite(x.startingGrowthPct) ? x.startingGrowthPct : (x.revenueCagr5yPct ?? 0);
  reasons.push(Number.isFinite(x.operatingMarginPct) ? `Operating margin ${x.operatingMarginPct.toFixed(1)}%.` : 'Operating margin not available in the filings.');
  // Stock compensation is a real cost: judge cash generation after it.
  const fcf = x.freeCashFlowAfterStockCompB ?? x.freeCashFlowB;
  if (fcf !== null && fcf !== undefined) reasons.push(`Free cash flow ${x.freeCashFlowAfterStockCompB !== null && x.freeCashFlowAfterStockCompB !== undefined ? 'after stock compensation ' : ''}${fcf >= 0 ? 'positive' : 'negative'} ($${fcf.toFixed(2)}bn last year).`);
  if (x.stockCompPctRevenue && x.stockCompPctRevenue >= 5) reasons.push(`Stock compensation is ${x.stockCompPctRevenue.toFixed(1)}% of revenue.`);
  // Version 5.20: the cyclical note is added below, once it is known whether the company is a loss-maker.
  const cyclicalAt = reasons.length;
  if (x.profitableYearsOf10 !== null && x.profitableYearsOf10 !== undefined) { const yrs = Math.min(10, x.historyYears ?? 10); reasons.push(`Profitable in ${Math.min(x.profitableYearsOf10, yrs)} of the last ${yrs} years.`); }
  reasons.push(`Revenue growth about ${growth.toFixed(1)}% a year.`);
  const lossNow = x.operatingMarginPct <= 2 || (fcf !== null && fcf !== undefined && fcf < 0 && x.operatingMarginPct < 8);
  // A long profitable record with a recent loss is a cyclical or one-off trough (a pandemic, a commodity bust,
  // a write-down), not a company that has never earned money: value it on its own normal margins, not as a start-up.
  const provenEarner = (x.historyYears ?? 0) >= 5 && (x.profitableYearsOf10 ?? 0) >= Math.min(6, Math.ceil((x.historyYears ?? 10) * 0.6));
  if (x.marginVolatilityPts && x.marginVolatilityPts > 5 && (!lossNow || provenEarner)) reasons.splice(cyclicalAt, 0, `Margins are cyclical (±${x.marginVolatilityPts.toFixed(1)} pts), so a mid-cycle margin is proposed.`);
  if (lossNow && provenEarner) {
    reasons.push('Currently loss-making after a long profitable record, so treated as a temporary trough and valued on its normal margins.');
    return { cls: 'mature', reasons };
  }
  if (lossNow) return { cls: 'preprofit', reasons };
  // Growth company: fast growth, or a thin margin while still growing quickly toward scale. A thin margin on its
  // own is not growth: retailers, airlines and cyclicals at a trough have low margins without a growth runway.
  if (growth >= 15 || (x.operatingMarginPct < 10 && growth >= 8)) return { cls: 'growth', reasons };
  return { cls: 'mature', reasons };
}

/** Solve for the target operating margin (and breakeven year) that makes the cash-flow value equal the price. */
/** R18: the equity risk premium at which the cash-flow value equals today's price, everything else unchanged (a
 *  reverse valuation on the discount rate). Compared with the market-implied premium it shows whether a forecast is
 *  more cautious (lower) or more generous (higher) than the market's. Null when no premium up to 15% gets there. Pure. */
export function impliedErpPct(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides = {}): number | null {
  if (!(base.price > 0)) return null;
  const value = (e: number) => runDcf(base, { ...f, erpPct: String(e) }, o).perShare;
  // Very low premiums can put the long-run discount rate at or below long-run growth (no value): start where it exists.
  let lo = Number.NaN;
  for (let e = 0.25; e <= 15; e += 0.25) { if (Number.isFinite(value(e))) { lo = e; break; } }
  const hi = 15;
  if (!Number.isFinite(lo)) return null;
  const vLo = value(lo), vHi = value(hi);
  if (!Number.isFinite(vHi) || base.price > vLo || base.price < vHi) return null;
  let a = lo, b = hi;
  for (let i = 0; i < 40; i += 1) {
    const mid = (a + b) / 2;
    if (value(mid) > base.price) a = mid; else b = mid;
  }
  return (a + b) / 2;
}

export function impliedTargetMargin(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides) {
  const value = (m: number) => runDcf(base, f, { ...o, marginTargetPct: m }).perShare;
  let lo = -40;
  let hi = 70;
  const vLo = value(lo);
  const vHi = value(hi);
  if (!Number.isFinite(vLo) || !Number.isFinite(vHi) || base.price < vLo || base.price > vHi) return null;
  for (let i = 0; i < 50; i += 1) {
    const mid = (lo + hi) / 2;
    if (value(mid) < base.price) lo = mid; else hi = mid;
  }
  const m = (lo + hi) / 2;
  return { marginPct: m, breakevenYear: runDcf(base, f, { ...o, marginTargetPct: m }).breakevenYear };
}

/** How far the cash-flow model can be trusted for this company, with the checks behind the score. */
export function dcfReliability(r: DcfRun) {
  const checks = [
    { label: 'Cash flow positive by the terminal year', pass: r.fcffN1 > 0 },
    { label: 'Value per share is positive', pass: Number.isFinite(r.perShare) && r.perShare > 0 },
    { label: 'Margin reaches its target within the forecast', pass: r.yearsToTarget <= r.N },
    { label: 'Terminal value under 85% of operating value', pass: r.terminalShare > 0 && r.terminalShare < 0.85 },
    { label: 'Return on new capital at least the cost of capital', pass: r.incrementalRoc >= r.wacc },
  ];
  const score = checks.filter((c) => c.pass).length / checks.length;
  const level: 'High' | 'Medium' | 'Low' = !checks[0].pass || !checks[1].pass ? 'Low' : score >= 0.8 ? 'High' : score >= 0.6 ? 'Medium' : 'Low';
  return { score, level, checks };
}

// ---------------------------------------------------------------------------
// Fundamental scenarios: bear / base / bull change the business, not the multiple.

export type FundamentalScenario = {
  key: 'bear' | 'base' | 'bull';
  label: string;
  weight: number;
  growthPct: number;
  targetMarginPct: number;
  salesToCapital: number;
  /** End-of-forecast sales-to-capital (same as salesToCapital when no target is set). */
  salesToCapitalEnd: number;
  stableRocPct: number;
  stableGrowthPct: number;
  waccShiftPts: number;
  value: number;
};

export function fundamentalScenarios(
  base: DcfBaseInputs,
  f: DcfForm,
  o: DcfOverrides,
  growth: { bear: number; base: number; bull: number },
  weights: { bear: number; base: number; bull: number },
  preprofit: boolean,
) {
  const r = runDcf(base, f, o);
  const tc = terminalCases(r.gs * 100, r.rocS * 100, r.stableWacc * 100);
  const mT = r.mT * 100;
  const s2c = n(f.salesToCapital);
  const s2cEnd = blank(f.salesToCapitalTarget) ? s2c : n(f.salesToCapitalTarget);
  const specs = [
    { key: 'bear' as const, label: 'Bear', g: growth.bear, m: mT - (preprofit ? 5 : 3), scale: 0.85, t: tc.bear },
    { key: 'base' as const, label: 'Base', g: growth.base, m: mT, scale: 1, t: tc.base },
    { key: 'bull' as const, label: 'Bull', g: growth.bull, m: mT + 2, scale: 1.15, t: tc.bull },
  ];
  const rows: FundamentalScenario[] = specs.map((sp) => ({
    key: sp.key,
    label: sp.label,
    weight: weights[sp.key],
    growthPct: sp.g,
    targetMarginPct: sp.m,
    salesToCapital: s2c * sp.scale,
    salesToCapitalEnd: s2cEnd * sp.scale,
    stableRocPct: sp.t.roc,
    stableGrowthPct: sp.t.growth,
    waccShiftPts: sp.t.waccShift * 100,
    value: runDcf(base, f, { ...o, growthPct: sp.g, marginTargetPct: sp.m, salesToCapitalScale: sp.scale, stableGrowthPct: sp.t.growth, stableRocPct: sp.t.roc, waccShift: sp.t.waccShift }).perShare,
  }));
  const weighted = weightedScenarioValue(rows);
  return { rows, weighted };
}

// ---------------------------------------------------------------------------
// Sum of the parts: value each reported segment with its own growth and margins.

export type SegmentInput = { key: string; name: string; revenueB: number; growthPct: number; marginNowPct: number; marginTargetPct: number };

export function sumOfParts(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides, segments: SegmentInput[], corporateMarginPct: number) {
  // Same cost of capital as the consolidated model: keep market value of equity and debt, drop per-share effects.
  // Version 5.16: each segment carries its share (by revenue) of the depreciable assets. Debt is bridged once, below.
  const segBase = (revenueB: number, growthPct: number): DcfBaseInputs => ({
    ...base, revenueB, growthPct, price: base.price * base.sharesB, sharesB: 1, cashB: 0, nonRecourseDebtB: 0, nearTerm: null,
    depreciableAssetsB: base.depreciableAssetsB != null && base.revenueB > 0 ? (base.depreciableAssetsB * revenueB) / base.revenueB : base.depreciableAssetsB,
  });
  const rows = segments.map((s) => {
    const r = runDcf(segBase(s.revenueB, s.growthPct), { ...f, marginNowPct: String(s.marginNowPct), marginTargetPct: String(s.marginTargetPct) }, { ...o, growthPct: s.growthPct, marginTargetPct: s.marginTargetPct });
    return { ...s, operatingValueB: r.operatingValue, revenueYearNB: r.revN, forecastRevenue: r.rows.map(row => row.revenue) };
  });
  const totalRevenue = segments.reduce((a, s) => a + s.revenueB, 0);
  const weightedGrowth = totalRevenue > 0 ? segments.reduce((a, s) => a + s.growthPct * s.revenueB, 0) / totalRevenue : 0;
  // Corporate overhead is a cost stream, not another revenue-generating business.
  // Segment DCFs already pay for growth. Do not charge their reinvestment a second time.
  // Conservatively assume no tax credit on negative overhead cash flows.
  const economics = runDcf(base, f, o);
  const cm = corporateMarginPct / 100;
  const afterTax = cm > 0 ? 1 - n(f.taxPct) / 100 : 1;
  // Overhead follows the same cash-flow timing as the segments.
  const segMidYear = f.discounting !== 'end-year';
  const half = segMidYear ? 0.5 : 0;
  const overheadFactor = segMidYear ? Math.sqrt(1 + economics.stableWacc) : 1;
  const explicitCorporate = rows[0]?.forecastRevenue.reduce((pv, _, i) =>
    pv + rows.reduce((sum, row) => sum + row.forecastRevenue[i], 0) * cm * afterTax
      / Math.pow(1 + economics.waccByYear[i], i + 1 - half), 0) ?? 0;
  const terminalCorporate = cm === 0 ? 0 : economics.stableWacc > economics.gs
    ? rows.reduce((sum, row) => sum + row.revenueYearNB, 0) * (1 + economics.gs) * cm * afterTax
      / (economics.stableWacc - economics.gs) * overheadFactor / Math.pow(1 + economics.waccByYear[economics.N - 1], economics.N)
    : Number.NaN;
  const corporate = explicitCorporate + terminalCorporate;
  const operatingValueB = rows.reduce((a, r) => a + r.operatingValueB, 0) + corporate;
  // Same consolidated equity bridge as the main model; no debt is forgiven.
  const equityB = operatingValueB + base.cashB - base.debtB - (base.otherClaimsB ?? 0);
  const perShare = base.sharesB > 0 ? equityB / base.sharesB : Number.NaN;
  return { rows, corporateValueB: corporate, operatingValueB, equityB, perShare, weightedGrowth };
}

// ---------------------------------------------------------------------------
// Version 5.16: range of outcomes (Monte Carlo). The same cash-flow model is run thousands of times with the inputs
// that matter most drawn at random around the values used, with spreads taken from the company's own record where it
// has one. The result is a distribution of value per share: the 10th, 50th and 90th percentiles and the share of
// runs worth more than the price. It describes uncertainty in the estimate; it does not change the value or the call.

export type MonteCarloSpreads = {
  /** Starting revenue growth, percentage points (one standard deviation). */
  growthSdPts: number;
  /** Target operating margin, percentage points. */
  marginSdPts: number;
  /** Sales-to-capital, as a standard deviation of its logarithm (0.3 is roughly ±30%). */
  s2cLogSd: number;
  /** Long-run return on capital, percentage points. */
  rocSdPts: number;
  /** Long-run growth, percentage points. */
  stableGrowthSdPts: number;
  /** Cost of capital, percentage points. */
  waccSdPts: number;
  /** Version 5.17: exit EV / EBITDA multiple, as a standard deviation of its logarithm (0.25 is roughly ±25%).
   *  Used only when the terminal value gives the exit multiple some weight. */
  exitMultipleLogSd?: number;
};

const sdOf = (xs: number[]) => {
  const v = xs.filter((x) => Number.isFinite(x));
  if (v.length < 3) return Number.NaN;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
};
const clampTo = (x: number, lo: number, hi: number, fallback: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback);

/**
 * Spreads for the simulation from the company's record. Starting growth: half the year-to-year spread of its revenue
 * growth (the starting rate is an average, which moves less than single years), 2 to 8 points. Target margin: the
 * spread of its operating margins, 1 to 6 points. Sales-to-capital: the spread of the logarithm of its rolling
 * figures, 0.1 to 0.6. Long-run return: half its premium over the cost of capital, 1 to 5 points. Long-run growth
 * and the cost of capital: half a point each. Without a record the middle of each range is used. Pure.
 */
export function monteCarloSpreads(h: { revenueHistory?: number[]; marginHistoryPct?: number[]; s2cHistory?: number[]; stableRocPct: number; stableWaccPct: number }): MonteCarloSpreads {
  const rev = (h.revenueHistory ?? []).filter((x) => Number.isFinite(x) && x > 0);
  const growth = rev.slice(1).map((r, i) => (r / rev[i] - 1) * 100);
  const logS2c = (h.s2cHistory ?? []).filter((x) => Number.isFinite(x) && x > 0).map((x) => Math.log(x));
  return {
    growthSdPts: clampTo(0.5 * sdOf(growth), 2, 8, 4),
    marginSdPts: clampTo(sdOf(h.marginHistoryPct ?? []), 1, 6, 3),
    s2cLogSd: clampTo(sdOf(logS2c), 0.1, 0.6, 0.3),
    rocSdPts: clampTo(0.5 * (h.stableRocPct - h.stableWaccPct), 1, 5, 1),
    stableGrowthSdPts: 0.5,
    waccSdPts: 0.5,
    exitMultipleLogSd: 0.25,
  };
}

/** Scenario factor exposures, not empirically estimated correlations. Order:
 * growth, margin, sales/capital, terminal ROIC, terminal growth, discount rate. */
export const DEFAULT_SCENARIO_LOADINGS = [0.6, 0.6, 0.25, 0.4, 0.3, -0.4];
export const DEFAULT_SCENARIO_CORRELATION = DEFAULT_SCENARIO_LOADINGS.map((a,i)=>DEFAULT_SCENARIO_LOADINGS.map((b,j)=>i===j?1:a*b));
export type MonteCarloResult = {
  correlation?: number[][];
  rejected?: number;
  warnings?: string[];
  runs: number;
  /** Runs that produced a finite value. */
  valid: number;
  p10: number;
  p50: number;
  p90: number;
  mean: number;
  /** Share of valid runs worth at least the price (0 to 1), when a price is given. */
  probAbovePrice: number | null;
  /** Histogram of value per share between the 1st and 99th percentiles (runs outside go in the end bins). */
  bins: { lo: number; hi: number; count: number }[];
  spreads: MonteCarloSpreads;
  /** Whether the exit multiple was varied too (only when the terminal value gives it weight). */
  exitMultipleVaried: boolean;
};

/** Small seeded generator (mulberry32), so the same inputs always give the same distribution. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/**
 * Runs the cash-flow model `runs` times (10,000 by default). Each run draws correlated normal factors with scenario-defined dependence and
 * distributions centred on the values in use: starting growth, target margin, sales-to-capital (log-normal),
 * long-run return on capital, long-run growth and a shift in the cost of capital. Draws are kept within sensible
 * bounds (long-run growth stays below the risk-free rate and the cost of capital, the long-run return no more than
 * 1 point under the cost of capital, margins within ±3 standard deviations). Pure and deterministic.
 */
export function monteCarloDcf(base: DcfBaseInputs, f: DcfForm, o: DcfOverrides, spreads: MonteCarloSpreads, opts: { runs?: number; price?: number; seed?: number; binCount?: number; correlation?: number[][] } = {}): MonteCarloResult {
  const runs = Number.isFinite(opts.runs ?? 10000) ? Math.min(50000,Math.max(100, Math.round(opts.runs ?? 10000))) : 100;
  const correlation = opts.correlation ?? DEFAULT_SCENARIO_CORRELATION;
  if(correlation.length!==6 || correlation.some((r,i)=>Math.abs(r[i]-1)>1e-10))throw new Error('Six-factor correlation matrix must have unit diagonal.');
  const correlationRoot = cholesky(correlation);
  const centre = runDcf(base, f, o);
  const rnd = seeded(opts.seed ?? 20261017);
  const normal = () => { let u = 0; while (u === 0) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
  const g0 = centre.g0 * 100, mT0 = centre.mT * 100, roc0 = centre.rocS * 100, gs0 = centre.gs * 100;
  const sw = centre.stableWacc * 100;
  const values: number[] = [];
  if (Number.isFinite(centre.perShare)) {
    for (let i = 0; i < runs; i += 1) {
      // Correlated draws are bounded by the explicit economic constraints below.
      const factors = matVec(correlationRoot, Array.from({length:6},normal));
      // Joint normal draws; economic constraints are applied below and rejected runs are counted.
      const waccShiftPts = factors[5] * spreads.waccSdPts;
      const gsTop = sw + waccShiftPts - 0.5;
      const draw = {
        growthPct: Math.max(-50, g0 + factors[0] * spreads.growthSdPts),
        marginTargetPct: mT0 + factors[1] * spreads.marginSdPts,
        salesToCapitalScale: (o.salesToCapitalScale ?? 1) * Math.exp(factors[2] * spreads.s2cLogSd),
        stableRocPct: Math.max(Math.min(roc0, sw - 1), roc0 + factors[3] * spreads.rocSdPts),
        stableGrowthPct: Math.min(gsTop, Math.max(Math.min(0, gs0), gs0 + factors[4] * spreads.stableGrowthSdPts)),
        waccShift: (o.waccShift ?? 0) + waccShiftPts / 100,
      };
      // Version 5.17: with weight on the sector exit multiple, the multiple is uncertain too.
      const fDraw = centre.terminalMultipleWeight > 0 && centre.terminalMultiple > 0
        ? { ...f, terminalExitEbitda: String(centre.terminalMultiple * Math.exp(normal() * (spreads.exitMultipleLogSd ?? 0.25))) }
        : f;
      const v = runDcf(base, fDraw, { ...o, ...draw }).perShare;
      if (Number.isFinite(v)) values.push(v);
    }
  }
  values.sort((a, b) => a - b);
  const p = (q: number) => quantile(values, q);
  const price = opts.price;
  const binCount = Math.max(5, opts.binCount ?? 24);
  const lo = p(0.01), hi = p(0.99);
  const bins: MonteCarloResult['bins'] = [];
  if (values.length && Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
    const w = (hi - lo) / binCount;
    for (let b = 0; b < binCount; b += 1) bins.push({ lo: lo + b * w, hi: lo + (b + 1) * w, count: 0 });
    for (const v of values) bins[Math.min(binCount - 1, Math.max(0, Math.floor((v - lo) / w)))].count += 1;
  }
  return {
    runs, correlation, rejected:runs-values.length, warnings: ['Scenario correlation is illustrative, not fitted or calibrated.', ...(values.length < runs ? ['Quantiles are conditional on valid runs; rejected cases are not zero-loss outcomes.'] : [])],
    valid: values.length,
    p10: p(0.1),
    p50: p(0.5),
    p90: p(0.9),
    mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : Number.NaN,
    probAbovePrice: price != null && price > 0 && values.length ? values.filter((v) => v >= price).length / values.length : null,
    bins,
    spreads,
    exitMultipleVaried: centre.terminalMultipleWeight > 0 && centre.terminalMultiple > 0,
  };
}
