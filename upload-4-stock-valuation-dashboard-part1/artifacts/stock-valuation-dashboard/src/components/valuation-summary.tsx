import type { DataQuality } from '@/lib/data-quality';
import type { Archetype } from '@/lib/archetypes';
import type { MarginRead, AcquisitionRead } from '@/lib/assumptions';
import { KIND_LABEL, type SpecialResult } from '@/lib/special-models';
import type { Call } from '@/components/at-a-glance';

export type SummaryDcf = {
  perShare: number; // probability-weighted across scenarios
  low: number; // bear growth + bear terminal case
  high: number; // bull growth + bull terminal case
  terminalShare: number;
  impliedExitMultiple: number;
  evToFcf: number;
  stableRocPct: number;
  reliability: { score: number; level: 'High' | 'Medium' | 'Low'; checks: { label: string; pass: boolean }[] };
  baseCaseValue: number; // single base-case run, for disagreement checks
  runwayYears: number | null;
  capitalRaisedB: number;
  dilutionPct: number;
  breakevenYear: number | null;
  horizon: number;
  /** Version 5.21: last year's reported cash flow after capital spending, and today's cash and investments ($bn). */
  reportedFcfB?: number | null;
  cashB?: number | null;
};
export type SummaryCompany = {
  cls: 'mature' | 'growth' | 'preprofit' | 'financial' | 'reit';
  label: string;
  framework: string;
  reasons: string[];
  auto: boolean;
  confidence: 'High' | 'Medium' | 'Low' | 'Set by you';
  archetype: Archetype;
  archetypeLabel: string;
  support: 'full' | 'partial' | 'none';
  method: string;
  cautions: string[];
  drivers: string[];
  tags: { label: string; confidence: 'High' | 'Medium' | 'Low'; reason: string }[];
};
export type SummarySafety = { earningsGrowthValue: number; earningsBookCeiling: number; marginOfSafety: number; priceToBook: number };

export type SummaryInputs = {
  price: number;
  dcf: SummaryDcf | null;
  safety: SummarySafety | null;
  revenueMultipleBase: number;
  revenueMultipleWeighted: number;
  revenueMultipleBear: number;
  revenueMultipleBull: number;
  priceImpliedGrowthPct: number;
  startingGrowthPct?: number;
  history?: { revenueCagr5yPct: number | null; revenueGrowthYears?: number; roicAvgPct: number | null; operatingMarginPct: number | null; notes: string[] } | null;
  exitMultiple: number;
  currentEvRevenue: number;
  /** R18: the exit multiple as entered (EV / operating profit), today's EV / EBIT, and the final forecast year's
   *  operating margin that converts between the two. Absent in older callers: wording falls back to EV / revenue. */
  exitEvEbit?: number;
  currentEvEbit?: number;
  exitMarginPct?: number;
  company: SummaryCompany;
  dataQuality: DataQuality;
  marketMultipleWeighted: number;
  peerEvRevenue: { p25: number | null; median: number | null; p75: number | null; count: number } | null;
  sotp?: { perShare: number; reconciled: boolean; count: number; geographic?: boolean } | null;
  impliedMargin: { marginPct: number; breakevenYear: number | null } | null;
  targetMarginPct: number;
  onCompanyOverride?: (archetype: Archetype | 'auto') => void;
  provenance: { loaded: boolean; symbol?: string; name?: string; retrievedAt?: string };
  marginRead?: MarginRead | null;
  acquisitions?: AcquisitionRead | null;
  salesToCapital?: { used: number; target?: number | null; history: number[]; exAcquisitions: number | null; averageCapitalFallback?: boolean } | null;
  segmentDriver?: string | null;
  peerMarginPct?: { median: number | null; p75: number | null } | null;
  histMaxMarginPct?: number | null;
  priceImpliedExitMultiple?: number;
  /** Set when the business is valued with a dedicated model (financials, REITs, pre-revenue, or reserve-owning firms). */
  special?: SpecialResult | null;
  /** Required cash-flow inputs that are blank (not found in the filings). Any one blocks a fair value and a call. */
  missingInputs?: string[];
};

/** R18: exit multiples as shown: on operating profit when the final margin is known, else on revenue. Pure. */
export function shownMultiples(x: Pick<SummaryInputs, 'exitMultiple' | 'currentEvRevenue' | 'exitEvEbit' | 'currentEvEbit' | 'exitMarginPct'>, justifiedEvRevenue: number) {
  const m = x.exitMarginPct;
  if (x.exitEvEbit != null && m != null && m > 0) {
    return { unit: 'EV / EBIT', exit: x.exitEvEbit, today: x.currentEvEbit ?? Number.NaN, justified: justifiedEvRevenue / (m / 100) };
  }
  return { unit: 'EV / revenue', exit: x.exitMultiple, today: x.currentEvRevenue, justified: justifiedEvRevenue };
}

/** A price-implied margin far above anything the company or its better peers have earned says more about the
 *  model's other assumptions (growth, reinvestment, long-run returns) than about margins. Pure. */
export function marginPlausibility(x: Pick<SummaryInputs, 'impliedMargin' | 'peerMarginPct' | 'histMaxMarginPct' | 'targetMarginPct'>) {
  const anchors = [x.peerMarginPct?.p75, x.histMaxMarginPct, x.targetMarginPct].filter((v): v is number => v != null && Number.isFinite(v));
  const ceiling = Math.min(45, (anchors.length ? Math.max(...anchors) : 20) + 15);
  return { ceiling, implausible: !!x.impliedMargin && x.impliedMargin.marginPct > ceiling };
}

export type Level = 'High' | 'Medium' | 'Medium-low' | 'Low';
const LEVELS: Level[] = ['High', 'Medium', 'Medium-low', 'Low'];
const worse = (a: Level, b: Level): Level => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);
export type ConfidencePart = { label: string; level: string; detail: string; tone: 'good' | 'mid' | 'bad' };

type Role = 'Anchor' | 'Cross-check' | 'Supplemental';
type Method = { label: string; value: number; role: Role; weight: number; note: string };

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const money = (v: number, d = 0) => (Number.isFinite(v) ? `$${fmt(v, d)}` : '—');
const ok = (v: number) => Number.isFinite(v) && v > 0;
/** Buy level = base value less this discount (version 5 rule, 16 Oct 2026). It was 33%, which put the buy level at
 *  about the bear case, so large companies with verified data almost never qualified: 0 Buys in 160 backtest
 *  valuations. Editable in the safety lens. */
export const DEFAULT_MARGIN_OF_SAFETY = 0.2;
export const decisionBaseValue = (dcfBase: number, dcfUsable: boolean, blendedBase: number) =>
  dcfUsable && ok(dcfBase) ? dcfBase : blendedBase;
export const summaryBaseValueText = (base: number, dcfBaseCase: number) =>
  Number.isFinite(base) ? money(base, 2) : Number.isFinite(dcfBaseCase) && dcfBaseCase <= 0 ? 'Not supported' : '—';
export const summaryRangeText = (low: number, high: number, dcfBaseCase: number) =>
  Number.isFinite(low) && Number.isFinite(high)
    ? `${money(low)} to ${money(high)}`
    : Number.isFinite(dcfBaseCase) && dcfBaseCase <= 0 ? 'Not supported' : '— to —';

export function buildSummary(x: SummaryInputs) {
  if (x.special) return specialSummary(x, x.special);
  const dcf = x.dcf;
  const dcfBase = dcf?.perShare ?? Number.NaN;
  const revWeighted = ok(x.revenueMultipleWeighted) ? x.revenueMultipleWeighted : x.revenueMultipleBase;

  // Formula methods only count for asset-heavy, lower-return businesses, where book value
  // and earnings capture the economics. For asset-light, high-return firms they get no weight.
  const pb = x.safety?.priceToBook ?? Number.NaN;
  const stableRoc = dcf?.stableRocPct ?? Number.NaN;
  const assetLight = (Number.isFinite(pb) && pb > 3) || (Number.isFinite(stableRoc) && stableRoc >= 15);
  const preprofit = x.company.cls === 'preprofit';
  const unsuited = x.company.support === 'none';
  const partial = x.company.support === 'partial';
  // Earnings and book-value formulas say little about loss-making or asset-light firms.
  const highGrowth = x.startingGrowthPct !== undefined && x.startingGrowthPct > 12;
  const formulaWeight = assetLight || preprofit || highGrowth ? 0 : 0.075;
  // The cash-flow anchor's weight scales with how much the model can be trusted for this company.
  const reliability = dcf?.reliability.score ?? 0;
  const dcfUsable = !!dcf && dcf.reliability.level !== 'Low';
  const anchorWeight = dcfUsable ? (0.7 - formulaWeight) * reliability : 0;
  const peerEvidence = x.peerEvRevenue ? Math.min(1, x.peerEvRevenue.count / 5) : 0;
  const rawCross = ok(revWeighted) ? (0.3 - formulaWeight + (0.7 - formulaWeight) * (1 - (dcfUsable ? reliability : 0))) * peerEvidence : 0;
  // Economic consistency, applied on the optimistic side only: a market-multiple value far ABOVE what the company's
  // own cash flows support is not averaged in at full weight (beyond a third above, its weight shrinks with the square
  // of the gap). A multiple value below the cash flows keeps its weight: it is a caution the cash-flow model may be
  // missing (in stress tests, cutting it made declining businesses look more valuable than they were).
  const ratio = dcfUsable && ok(dcfBase) && ok(revWeighted) ? revWeighted / dcfBase : Number.NaN;
  const consistency = !Number.isFinite(ratio) ? 1 : ratio > 1.33 ? (1.33 / ratio) ** 2 : 1;
  const crossWeight = rawCross * consistency;
  const sotpRatio = x.sotp && ok(x.sotp.perShare) && ok(dcfBase) ? x.sotp.perShare / dcfBase : Number.NaN;
  const sotpConsistency = !Number.isFinite(sotpRatio) ? 1 : sotpRatio > 1.33 ? (1.33 / sotpRatio) ** 2 : 1;

  const methods: Method[] = [
    { label: 'Cash-flow DCF, fundamental scenarios', value: dcfBase, role: 'Anchor', weight: x.sotp && x.sotp.reconciled && ok(x.sotp.perShare) && dcfUsable ? anchorWeight / 2 : anchorWeight, note: 'Intrinsic: cash the business generates across bear / base / bull' },
    // Segments refine the anchor when they reconcile to reported revenue: split the anchor weight.
    ...(x.sotp && x.sotp.reconciled && ok(x.sotp.perShare) && dcfUsable
      ? [{ label: `Sum of the parts (${x.sotp.count} segments)`, value: x.sotp.perShare, role: 'Anchor' as Role, weight: (anchorWeight / 2) * sotpConsistency, note: sotpConsistency < 0.999 ? `Weight cut: it values the company at ${fmt(x.sotp.perShare / dcfBase, 1)}× the consolidated cash-flow value; check segment margins and corporate costs` : 'Each segment valued with its own growth and margins' }]
      : x.sotp ? [{ label: `Sum of the parts (${x.sotp.count} segments)`, value: x.sotp.perShare, role: 'Anchor' as Role, weight: 0, note: x.sotp.geographic ? 'No weight: regional segments repeat the consolidated view' : x.sotp.reconciled ? 'No weight: cash-flow model integrity is low' : 'No weight: segments do not report their own profits or do not reconcile to total revenue' }] : []),
    { label: 'Weighted market-multiple cross-check', value: revWeighted, role: 'Cross-check', weight: crossWeight, note: 'Weighted bear/base/bull exit-multiple scenarios; relative comparison, not cash-flow-supported intrinsic value' },
    { label: 'Earnings-growth formula', value: x.safety?.earningsGrowthValue ?? Number.NaN, role: 'Supplemental', weight: formulaWeight, note: preprofit ? 'No weight: needs a record of profits' : assetLight || highGrowth ? 'No weight: overstates value at high growth' : 'Rough ceiling' },
    { label: 'Earnings × book ceiling', value: x.safety?.earningsBookCeiling ?? Number.NaN, role: 'Supplemental', weight: formulaWeight, note: preprofit ? 'No weight: needs a record of profits' : assetLight ? 'No weight: book value understates asset-light firms' : highGrowth ? 'No weight: earnings formulas do not fit a fast-growing company' : 'Defensive ceiling' },
  ];

  const usable = methods.filter((m) => m.weight > 0 && ok(m.value));
  const wSum = usable.reduce((s, m) => s + m.weight, 0);
  const blendedBase = wSum > 0 ? usable.reduce((s, m) => s + m.value * m.weight, 0) / wSum : Number.NaN;
  const base = decisionBaseValue(dcf?.baseCaseValue ?? dcfBase, dcfUsable, blendedBase);
  // The table describes the decision value, not an unused blend.
  for (const m of methods) {
    if (dcfUsable && ok(dcf?.baseCaseValue ?? dcfBase)) {
      const isDecision = m.label.startsWith('Cash-flow DCF');
      m.weight = isDecision ? 1 : 0;
      if (isDecision) { m.value = base; m.label = 'Cash-flow DCF, decision base case'; m.note = 'Determines the headline value; bear and bull use the same cash-flow model.'; }
      else m.note = `Diagnostic only; excluded from the decision value. ${m.note}`;
    } else {
      m.weight = wSum > 0 && usable.includes(m) ? m.weight / wSum : 0;
    }
  }

  // Disagreement between the core methods lowers confidence in any single value.
  const core = [dcf?.baseCaseValue ?? Number.NaN, dcfBase, revWeighted, x.revenueMultipleBase].filter(Number.isFinite);
  const positive = core.filter((v) => v > 0);
  const spread = positive.length >= 2 ? (Math.max(...positive) - Math.min(...positive)) / (positive.reduce((a, b) => a + b, 0) / positive.length) : 0;
  const anyNegative = core.some((v) => v <= 0);
  let confidence: 'High' | 'Medium' | 'Low' = 'High';
  const confidenceReasons: string[] = [];
  if (unsuited) { confidence = 'Low'; confidenceReasons.push(`${x.company.archetypeLabel}: this model's fair value does not apply. ${x.company.method}`); }
  if (partial && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push(`${x.company.archetypeLabel}: the cash-flow model is only an approximation for this business type.`); }
  if (anyNegative) { confidence = 'Low'; confidenceReasons.push('The cash-flow model gives a negative value: current losses do not connect to the long-term profitability that the exit multiple assumes.'); }
  if (dcf && dcf.reliability.level === 'Low' && !anyNegative) { confidence = 'Low'; confidenceReasons.push('The cash-flow model fails key integrity checks for this company.'); }
  if (spread > 0.5) { confidence = 'Low'; confidenceReasons.push(`Methods differ by ${fmt(spread * 100, 0)}% of their average value.`); }
  else if (spread > 0.25 && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push(`Methods differ by ${fmt(spread * 100, 0)}% of their average value.`); }
  if (dcf && dcf.reliability.level === 'Medium' && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push('The cash-flow model passes most but not all integrity checks.'); }
  if (preprofit && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push('Pre-profit companies depend on a margin path that has not happened yet.'); }
  if (x.history && x.history.revenueCagr5yPct != null && x.history.revenueCagr5yPct > 50) { confidence = 'Low'; confidenceReasons.push(`Revenue grew ${fmt(x.history.revenueCagr5yPct, 0)}% a year over 5 years. Growth this fast rarely lasts and the forecast caps it; check whether acquisitions or a very small starting base explain it.`); }
  const dq = x.dataQuality;
  if (dq.grade === 'D' || dq.grade === 'C') { confidence = 'Low'; confidenceReasons.unshift(`Data quality ${dq.grade}: ${dq.label.toLowerCase()}. ${dq.mode}.`); }
  else if (dq.grade === 'B' && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push(`Data quality B: ${dq.label.toLowerCase()}.`); }
  if (x.company.confidence === 'Low' && !unsuited) confidenceReasons.push('Industry classification confidence is low; review the source industry code and business classification.');

  // Separate what the model computes correctly from how certain the value is.
  const integrity: Level = dcf ? dcf.reliability.level : 'Low';
  let forecast: Level = 'High';
  const forecastWhy: string[] = [];
  if (dq.grade === 'C' || dq.grade === 'D') { forecast = 'Low'; forecastWhy.push(`data quality ${dq.grade}`); }
  else if (dq.grade === 'B') { forecast = worse(forecast, 'Medium'); forecastWhy.push('data quality B'); }
  if (preprofit) { forecast = worse(forecast, 'Medium-low'); forecastWhy.push('profits not yet earned'); }
  if (partial || unsuited) { forecast = worse(forecast, unsuited ? 'Low' : 'Medium'); forecastWhy.push('business type only partly fits the model'); }
  if (x.startingGrowthPct !== undefined && x.startingGrowthPct >= 12) { forecast = worse(forecast, 'Medium'); forecastWhy.push(`${fmt(x.startingGrowthPct)}% starting growth must persist for years`); }
  if (x.marginRead && x.marginRead.direction !== 'stable') { forecast = worse(forecast, 'Medium'); forecastWhy.push(`margins are ${x.marginRead.direction}, so the normalized level is a judgment`); }
  if (x.company.confidence === 'Low') { forecast = worse(forecast, 'Medium'); forecastWhy.push('industry classification confidence is low'); }
  const ts = dcf?.terminalShare ?? Number.NaN;
  const terminalLevel = !Number.isFinite(ts) ? 'Not available' : ts > 0.85 ? 'Very high' : ts > 0.75 ? 'High' : ts > 0.6 ? 'Moderate' : 'Low';
  let overall: Level = confidence;
  overall = worse(overall, forecast === 'High' ? 'High' : forecast);
  if (Number.isFinite(ts) && ts > 0.85) overall = worse(overall, 'Medium-low');
  else if (Number.isFinite(ts) && ts > 0.75) overall = worse(overall, 'Medium');
  if (integrity === 'Low') overall = 'Low';
  const lvlTone = (l: string): 'good' | 'mid' | 'bad' => (l === 'High' || l === 'Low dependence' ? 'good' : l === 'Medium' || l === 'Moderate' ? 'mid' : 'bad');
  const confidenceParts: ConfidencePart[] = [
    { label: 'Model integrity', level: integrity, detail: dcf ? `${dcf.reliability.checks.filter((c) => c.pass).length} of ${dcf.reliability.checks.length} consistency checks pass: the arithmetic and economic links hold.` : 'No cash-flow model.', tone: lvlTone(integrity) },
    { label: 'Forecast confidence', level: forecast, detail: forecastWhy.length ? `Limited by: ${forecastWhy.join('; ')}.` : 'Stable, profitable record with verified data.', tone: lvlTone(forecast) },
    { label: 'Terminal-value dependence', level: terminalLevel, detail: Number.isFinite(ts) ? `${fmt(ts * 100, 0)}% of operating value comes after year ${dcf?.horizon}; small changes in long-run growth or returns move the value a lot.` : '', tone: terminalLevel === 'Low' ? 'good' : terminalLevel === 'Moderate' ? 'mid' : 'bad' },
  ];

  // Explain why the methods disagree, using the exit multiple as the usual culprit.
  const explain: string[] = [];
  const mm = x.marketMultipleWeighted;
  if (Number.isFinite(dcfBase) && Number.isFinite(mm) && (dcfBase <= 0 || Math.abs(mm / dcfBase - 1) > 0.25)) {
    const sm = shownMultiples(x, dcf?.impliedExitMultiple ?? Number.NaN);
    explain.push(`The main disagreement is the exit multiple. Cash-flow fundamentals support about ${fmt(sm.justified)}× ${sm.unit} in year ${dcf?.horizon ?? ''}, while the market-multiple scenarios assume around ${fmt(sm.exit)}× and the stock trades at ${fmt(sm.today)}× today.`);
    explain.push(`The weighted market-multiple cross-check (bear/base/bull cases) gives ${money(mm)} per share; the cash-flow DCF gives ${money(dcfBase)}. The separate single base-case exit-multiple comparison gives ${money(x.revenueMultipleBase)} per share; it is not the weighted scenario result.`);
    if (x.impliedMargin && marginPlausibility(x).implausible) explain.push(`Under the model's other assumptions (growth, capital efficiency and long-run returns), today's price cannot be justified without an implausibly high operating margin of about ${fmt(x.impliedMargin.marginPct)}% (the model assumes ${fmt(x.targetMarginPct)}%). This says the model is far more conservative than the market overall, so check growth, reinvestment and the exit multiple as well as the margin.`);
    else if (x.impliedMargin) explain.push(`For the cash flows to justify today's price, the target operating margin would need to be about ${fmt(x.impliedMargin.marginPct)}% (you assume ${fmt(x.targetMarginPct)}%)${x.impliedMargin.breakevenYear ? `${x.impliedMargin.breakevenYear > 1 ? `, with cash-flow breakeven by year ${x.impliedMargin.breakevenYear}` : ''}` : ''}.`);
    else if (dcfBase < x.price) explain.push('No target margin within a plausible range makes the cash flows worth today\'s price on these other inputs; growth, capital efficiency or long-run returns would also need to be higher.');
    if (x.peerEvRevenue && x.peerEvRevenue.median !== null) explain.push(`Peers trade at a median ${fmt(x.peerEvRevenue.median)}× revenue (middle half ${fmt(x.peerEvRevenue.p25 ?? 0)}× to ${fmt(x.peerEvRevenue.p75 ?? 0)}×).`);
  }


  // Exit multiple: the user's input against what fundamentals and the market support.
  const justified = dcf?.impliedExitMultiple ?? Number.NaN;
  const exitRatio = Number.isFinite(justified) && justified > 0 ? x.exitMultiple / justified : Number.NaN;
  const exitLabel = !Number.isFinite(exitRatio) ? 'Not testable' : exitRatio > 1.3 ? 'Aggressive' : exitRatio < 0.77 ? 'Conservative' : 'Reasonable';

  // The range uses the same consistency test: an inconsistent multiple model contributes less to it.
  const rangeRevShare = 0.3 * consistency;
  const blend = (dcfV: number, revV: number) => (ok(dcfV) && ok(revV) ? (1 - rangeRevShare) * dcfV + rangeRevShare * revV : ok(dcfV) ? dcfV : revV);
  const rawLow = dcfUsable ? dcf!.low : blend(dcf?.low ?? Number.NaN, x.revenueMultipleBear);
  const rawHigh = dcfUsable ? dcf!.high : blend(dcf?.high ?? Number.NaN, x.revenueMultipleBull);
  const conservative = Math.min(rawLow, base);
  const bull = Math.max(rawHigh, base);

  const mos = x.safety?.marginOfSafety ?? DEFAULT_MARGIN_OF_SAFETY;
  const buyBelow = base * (1 - mos);
  const p = x.price;

  const allNonPositive = [dcfBase, revWeighted].filter(Number.isFinite).length > 0 && [dcfBase, revWeighted].filter(Number.isFinite).every((v) => v <= 0);
  let verdict = allNonPositive && p > 0 ? 'No positive value on these inputs: debt or losses outweigh what the business is expected to earn' : 'Not enough inputs';
  let tone: 'good' | 'mid' | 'bad' = allNonPositive ? 'bad' : 'mid';
  if (ok(base) && p > 0) {
    if (p <= buyBelow) { verdict = 'Undervalued, with a full margin of safety'; tone = 'good'; }
    else if (p < conservative) { verdict = 'Moderately undervalued: below the conservative case, but without a full margin of safety'; tone = 'good'; }
    else if (p < base * 0.9) { verdict = 'Modestly undervalued, without a margin of safety'; tone = 'mid'; }
    else if (p <= base * 1.1) { verdict = 'Reasonably priced'; tone = 'mid'; }
    else if (p <= bull) { verdict = 'Fully priced: needs bull-case execution'; tone = 'mid'; }
    else { verdict = 'Priced above the bull case'; tone = 'bad'; }
  }
  if (dq.grade === 'C') {
    verdict = `Indicative valuation only; no recommendation. ${verdict}`;
    tone = 'mid';
  }
  const short: Record<string, string> = {
    'Reasonably priced': 'Price appears reasonable',
    'Priced above the bull case': 'Price looks high',
  };
  const missingInputs = x.missingInputs ?? [];
  const exploratory = dq.grade === 'D' || unsuited || missingInputs.length > 0;
  const indicative = dq.grade === 'C';
  const noFinancials = dq.checks.some((c) => c.label === 'Financial data' && c.status === 'missing');
  // When the price sits above the cash-flow value, say what the price requires instead of a generic label.
  const latestMargin = x.marginRead?.latest ?? x.history?.operatingMarginPct ?? null;
  const needsMargin = !!x.impliedMargin && x.impliedMargin.marginPct > x.targetMarginPct + 0.5;
  const needsGrowth = Number.isFinite(x.priceImpliedGrowthPct) && x.startingGrowthPct !== undefined && x.priceImpliedGrowthPct >= x.startingGrowthPct - 1.5;
  const plaus = marginPlausibility(x);
  const requires = !exploratory && !preprofit && ok(dcf?.baseCaseValue ?? Number.NaN) && p > (dcf?.baseCaseValue ?? 0) * 1.1 && needsMargin && !plaus.implausible;
  const requirement = requires
    ? `Today's valuation looks defensible if margins hold near ${fmt(x.impliedMargin!.marginPct)}%${latestMargin != null ? ` (${fmt(latestMargin)}% today)` : ''} in the cash-flow model${needsGrowth ? `, and the exit-multiple method needs revenue growth starting near ${fmt(x.priceImpliedGrowthPct)}% before fading` : ''}. If margins move toward the model's ${fmt(x.targetMarginPct)}%, intrinsic value is closer to ${money(dcf!.baseCaseValue)}.`
    : null;
  const headline = noFinancials
    ? 'Financial data unavailable: no valuation is shown'
    : unsuited
    ? `${x.company.archetypeLabel}: this model cannot give a valid fair value`
    : missingInputs.length
    ? `Cash-flow inputs missing (${missingInputs.join(', ')}): no fair value is given`
    : exploratory
    ? 'Exploratory only: the data is too incomplete for a fair value'
    : requires
    ? `Price requires ${needsGrowth ? 'sustained growth and ' : ''}margins above the model's normalized assumptions`
    : confidence === 'Low' && ok(base)
    ? `${short[verdict] ?? verdict.split(':')[0].split(',')[0]}, but valuation uncertainty is high`
    : verdict;
  const question = preprofit
    ? `Can the company reach sustainable profits before the capital it needs dilutes today's shareholders too much?${dcf ? ` On these inputs it turns cash-flow positive in year ${dcf.breakevenYear ?? 'beyond the forecast'}${dcf.capitalRaisedB > 0 ? ` and needs about $${fmt(dcf.capitalRaisedB, 1)}bn of new capital first, ${fmt(dcf.dilutionPct, 0)}% more shares if funded as assumed` : ''}.` : ''}`
    : null;

  const flags: { level: 'warn' | 'bad' | 'ok'; text: string }[] = [];
  if (!x.provenance.loaded && !noFinancials) flags.push({ level: 'bad', text: 'Inputs were entered manually, not loaded from company filings. Verify revenue, margins, shares, cash and debt before relying on this result.' });
  if (dcf && dcf.terminalShare > 0.75) flags.push({ level: 'warn', text: `${fmt(dcf.terminalShare * 100, 0)}% of cash-flow value comes from the terminal value. Judge the result by the stress test, not the single number.` });
  if (ok(dcfBase) && ok(revWeighted) && Math.abs(revWeighted / dcfBase - 1) > 0.25) flags.push({ level: 'warn', text: `The weighted market-multiple cross-check (${money(revWeighted)}) differs from the cash-flow anchor (${money(dcfBase)}) by more than 25%.` });
  const h = x.history;
  if (h && h.revenueCagr5yPct !== null && x.startingGrowthPct !== undefined && x.startingGrowthPct > h.revenueCagr5yPct + 3) {
    flags.push({ level: 'warn', text: `Your forecast starts at ${fmt(x.startingGrowthPct)}% growth; reported revenue grew ${fmt(h.revenueCagr5yPct)}% a year over the last 5 years.` });
  }
  if (h) for (const note of h.notes) flags.push({ level: 'warn', text: note });
  if (ok(base) && p > buyBelow) flags.push({ level: 'warn', text: `At ${money(p, 2)} the price is above the ${money(buyBelow, 2)} buy-below level for a ${fmt(mos * 100, 0)}% margin of safety, based on the decision value of ${money(base)}.` });

  if (exitLabel === 'Aggressive') { const sm = shownMultiples(x, justified); flags.push({ level: 'warn', text: `Exit multiple ${fmt(sm.exit)}× ${sm.unit} is aggressive: today ${fmt(sm.today)}×, fundamentals support about ${fmt(sm.justified)}×.` }); }

  if (exploratory) {
    // No method values or fair-value flags when the data cannot support them.
    for (const m of methods) { m.value = Number.NaN; m.weight = 0; m.note = unsuited ? 'Not shown: method does not fit this business type' : missingInputs.length ? 'Not shown: cash-flow inputs missing' : 'Not shown at data quality D'; }
    explain.length = 0;
    for (let i = flags.length - 1; i >= 0; i -= 1) if (/buy-below|cross-check|exit multiple|terminal value/i.test(flags[i].text)) flags.splice(i, 1);
    for (let i = confidenceReasons.length - 1; i >= 0; i -= 1) if (/Methods differ|integrity checks|negative value/i.test(confidenceReasons[i])) confidenceReasons.splice(i, 1);
  }
  return { methods, base: exploratory ? Number.NaN : base, conservative: exploratory ? Number.NaN : conservative, bull: exploratory ? Number.NaN : bull, buyBelow: exploratory ? Number.NaN : buyBelow, exploratory, indicative, unsuited, noFinancials, explain, mos, verdict, headline, tone: confidence === 'Low' ? 'mid' as const : tone, flags, assetLight, confidence, confidenceReasons, spread, justified, exitLabel, question, confidenceParts, overall, requirement, debate: buildDebate(x, exploratory), implausibleMargin: plaus.implausible };
}

/** Summary for businesses valued with a dedicated model, in the same shape as the cash-flow summary. */
function specialSummary(x: SummaryInputs, sp: SpecialResult) {
  const dq = x.dataQuality;
  const noFinancials = dq.checks.some((c) => c.label === 'Financial data' && c.status === 'missing');
  const methods: Method[] = sp.methods.map((m) => ({ label: m.label, value: m.value, role: m.weight >= 0.5 ? 'Anchor' : 'Cross-check', weight: m.weight, note: m.note }));
  const exploratory = dq.grade === 'D' || !sp.ok;
  const base = exploratory ? Number.NaN : sp.base;
  const conservative = exploratory ? Number.NaN : sp.low;
  const bull = exploratory ? Number.NaN : sp.high;
  const mos = x.safety?.marginOfSafety ?? DEFAULT_MARGIN_OF_SAFETY;
  const buyBelow = base * (1 - mos);
  const p = x.price;
  const pos = methods.filter((m) => m.weight > 0 && ok(m.value)).map((m) => m.value);
  const spread = pos.length >= 2 ? (Math.max(...pos) - Math.min(...pos)) / (pos.reduce((a, b) => a + b, 0) / pos.length) : 0;

  let confidence: 'High' | 'Medium' | 'Low' = sp.kind === 'pipeline' || sp.kind === 'resource' ? 'Low' : 'High';
  const confidenceReasons: string[] = [];
  if (sp.kind === 'pipeline') confidenceReasons.push('No revenue yet: the value rests on product assumptions you set, not on a record.');
  const usesFiledReserveMeasure = sp.kind === 'resource' && sp.methods.some((method) => method.label === 'SEC standardized reserve measure');
  if (sp.kind === 'resource') confidenceReasons.push(usesFiledReserveMeasure
    ? 'The value uses the filed SEC standardized measure as a reserve benchmark, not a current fair-value estimate; its prescribed 10% rate and historical price deck may differ from current conditions.'
    : 'Reserve life, through-cycle cash flow and decline are user inputs; verify them against the current reserve report and price deck.');
  if (sp.recordYears < 5 && sp.kind !== 'pipeline' && sp.kind !== 'resource') { confidence = 'Medium'; confidenceReasons.push(`Only ${sp.recordYears} years of equity history in the filings.`); }
  if (spread > 0.5) { confidence = 'Low'; confidenceReasons.push(`Methods differ by ${fmt(spread * 100, 0)}% of their average value.`); }
  else if (spread > 0.25 && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push(`Methods differ by ${fmt(spread * 100, 0)}% of their average value.`); }
  if (dq.grade === 'D' || dq.grade === 'C') { confidence = 'Low'; confidenceReasons.unshift(`Data quality ${dq.grade}: ${dq.label.toLowerCase()}.`); }
  else if (dq.grade === 'B' && confidence === 'High') { confidence = 'Medium'; confidenceReasons.push(`Data quality B: ${dq.label.toLowerCase()}.`); }
  if (sp.blocker) confidenceReasons.unshift(sp.blocker);
  else if (!sp.ok && sp.missing.length) confidenceReasons.unshift(`Missing inputs for the ${KIND_LABEL[sp.kind].toLowerCase()}: ${sp.missing.join(', ')}.`);
  for (const note of sp.notes) confidenceReasons.push(note);

  const ts = sp.terminalShare;
  const terminalLevel = !Number.isFinite(ts) ? 'Not available' : ts > 0.85 ? 'Very high' : ts > 0.75 ? 'High' : ts > 0.6 ? 'Moderate' : 'Low';
  const forecast: Level = sp.kind === 'pipeline' || sp.kind === 'resource' ? 'Low' : sp.recordYears >= 5 ? (dq.grade === 'A' ? 'High' : 'Medium') : 'Medium-low';
  // A dedicated formula can still be only a proxy when key sector economics are not in the data feed.
  const fit: Level = x.company.support === 'partial' ? 'Medium' : 'High';
  let overall: Level = worse(worse(confidence, forecast), fit);
  if (Number.isFinite(ts) && ts > 0.85) overall = worse(overall, 'Medium-low');
  else if (Number.isFinite(ts) && ts > 0.75) overall = worse(overall, 'Medium');
  const lvlTone = (l: string): 'good' | 'mid' | 'bad' => (l === 'High' ? 'good' : l === 'Medium' || l === 'Moderate' ? 'mid' : 'bad');
  const confidenceParts: ConfidencePart[] = [
    { label: 'Model fit', level: fit, detail: fit === 'High'
      ? `${x.company.archetypeLabel} valued with the ${KIND_LABEL[sp.kind].toLowerCase()}, the method suited to this business.`
      : `${x.company.archetypeLabel} uses a sector-specific proxy; key regulatory or asset-level inputs are not available in the feed.`, tone: lvlTone(fit) },
    { label: 'Forecast confidence', level: forecast, detail: sp.kind === 'pipeline' ? 'Product sales, timing and odds are your assumptions.' : sp.kind === 'resource' ? usesFiledReserveMeasure ? 'Uses the filed SEC standardized measure of proved-reserve cash flows; it is a benchmark, not current fair value.' : 'Finite reserve cash flows rely on documented reserve, decline and price-deck inputs.' : `${sp.recordYears} years of record behind the long-run assumptions.`, tone: lvlTone(forecast) },
    { label: 'Terminal-value dependence', level: terminalLevel, detail: Number.isFinite(ts) ? `${fmt(ts * 100, 0)}% of value comes after the forecast years.` : '', tone: terminalLevel === 'Low' ? 'good' : terminalLevel === 'Moderate' ? 'mid' : 'bad' },
  ];

  let verdict = sp.blocker ? 'No supported price estimate' : sp.ok && Number.isFinite(sp.base) && sp.base <= 0 ? 'No positive value on these inputs: returns have not covered the cost of equity' : 'Not enough inputs';
  let tone: 'good' | 'mid' | 'bad' = sp.ok && sp.base <= 0 ? 'bad' : 'mid';
  if (ok(base) && p > 0) {
    if (p <= buyBelow) { verdict = 'Undervalued, with a full margin of safety'; tone = 'good'; }
    else if (p < conservative) { verdict = 'Moderately undervalued: below the conservative case, but without a full margin of safety'; tone = 'good'; }
    else if (p < base * 0.9) { verdict = 'Modestly undervalued, without a margin of safety'; tone = 'mid'; }
    else if (p <= base * 1.1) { verdict = 'Reasonably priced'; tone = 'mid'; }
    else if (p <= bull) { verdict = 'Fully priced: needs bull-case execution'; tone = 'mid'; }
    else { verdict = 'Priced above the bull case'; tone = 'bad'; }
  }
  const explain: string[] = [];
  if (sp.implied) explain.push(`${sp.implied.label}: ${sp.implied.unit === '%' ? `${fmt(sp.implied.value)}%` : `$${fmt(sp.implied.value, 2)}${sp.implied.unit === '$bn' ? 'bn' : ''}`} (${sp.implied.compare}).`);
  const flags: { level: 'warn' | 'bad' | 'ok'; text: string }[] = [];
  if (!x.provenance.loaded && !noFinancials) flags.push({ level: 'bad', text: 'Inputs were entered manually, not loaded from company filings.' });
  if (sp.blocker) flags.push({ level: 'warn', text: sp.blocker });
  else if (!sp.ok && sp.missing.length) flags.push({ level: 'warn', text: `Fill in ${sp.missing.join(', ')} in the ${KIND_LABEL[sp.kind].toLowerCase()} section to get a value.` });
  if (Number.isFinite(ts) && ts > 0.75) flags.push({ level: 'warn', text: `${fmt(ts * 100, 0)}% of the value comes after the forecast years; judge it by the range, not the single number.` });
  if (ok(base) && p > buyBelow) flags.push({ level: 'warn', text: `At ${money(p, 2)} the price is above the ${money(buyBelow, 2)} buy-below level for a ${fmt(mos * 100, 0)}% margin of safety.` });
  for (const note of sp.notes) flags.push({ level: 'warn', text: note });
  const headline = noFinancials
    ? 'Financial data unavailable: no valuation is shown'
    : !sp.ok
    ? sp.blocker ? 'No supported price estimate' : sp.kind === 'pipeline' ? 'Pre-revenue: add product assumptions for a value' : `${KIND_LABEL[sp.kind]}: inputs needed`
    : confidence === 'Low' && ok(base) ? `${verdict.split(':')[0].split(',')[0]}, but valuation uncertainty is high` : verdict;
  const question = sp.kind === 'resource'
    ? 'Do proved reserves support the normalized cash flow and depletion path entered?'
    : sp.kind === 'pipeline'
    ? 'Will the products succeed, and can the company fund itself until they sell?'
    : sp.kind === 'equity' ? 'Can the business keep earning more on its equity than shareholders require?' : 'Can income per share keep growing without diluting shareholders?';
  return { methods, base, conservative, bull, buyBelow: exploratory ? Number.NaN : buyBelow, exploratory, indicative: dq.grade === 'C', unsuited: false, noFinancials, explain, mos, verdict, headline, tone: confidence === 'Low' ? 'mid' as const : tone, flags, assetLight: false, confidence, confidenceReasons, spread, justified: Number.NaN, exitLabel: 'Not testable', question, confidenceParts, overall, requirement: null as string | null, debate: [] as { topic: string; text: string }[], implausibleMargin: false };
}

/** The few assumptions that decide the call, each set against the evidence behind it. */
function buildDebate(x: SummaryInputs, exploratory: boolean) {
  if (exploratory || x.company.support === 'none') return [];
  const out: { topic: string; text: string }[] = [];
  const mr = x.marginRead;
  if (x.impliedMargin || mr) {
    const implausible = marginPlausibility(x).implausible;
    const parts = [x.impliedMargin ? (implausible ? `on the model's other inputs the price would need ${fmt(x.impliedMargin.marginPct)}%, implausibly high, so the gap lies mainly in growth, reinvestment or the exit multiple` : `the price implies ${fmt(x.impliedMargin.marginPct)}%`) : null, `the model assumes ${fmt(x.targetMarginPct)}%`,
      mr ? `${mr.years}-year median ${fmt(mr.median)}%, today ${fmt(mr.latest)}%${mr.direction !== 'stable' ? `, ${mr.direction} about ${fmt(Math.abs(mr.trendPts ?? 0))} pts a year` : ''}` : null,
      mr?.adjusted != null && (mr.amortization ?? 0) >= 1 ? `${fmt(mr.adjusted)}% before amortization of acquired intangibles` : null].filter(Boolean);
    out.push({ topic: 'Normalized margin', text: `${parts.join('; ')}. The question to research: what margin the current product mix, scale, pricing and cost structure can sustain.` });
  }
  if (Number.isFinite(x.priceImpliedGrowthPct) && x.startingGrowthPct !== undefined) {
    out.push({ topic: 'Growth durability', text: `The price implies starting growth of ${fmt(x.priceImpliedGrowthPct)}%, fading to stable growth, at a ${fmt(shownMultiples(x, Number.NaN).exit)}× ${shownMultiples(x, Number.NaN).unit} exit; the forecast starts at ${fmt(x.startingGrowthPct)}%${x.history?.revenueCagr5yPct != null ? ` against a 5-year trend of ${fmt(x.history.revenueCagr5yPct)}%` : ''} and fades to stable growth.${x.segmentDriver ? ` ${x.segmentDriver}` : ''}` });
  }
  if (x.acquisitions) {
    const a = x.acquisitions;
    out.push({ topic: 'Acquisitions', text: `Acquisitions averaged $${fmt(a.avgPerYearB, 2)}bn a year (${fmt(a.pctRevenue3y)}% of revenue over 3 years). At typical prices of 4–8× revenue they could explain roughly ${fmt(a.growthPtsLow)} to ${fmt(a.growthPtsHigh)} pts of reported growth a year, so check organic growth in the annual report before relying on the starting rate.` });
  }
  const s2c = x.salesToCapital;
  if (s2c && Number.isFinite(s2c.used) && s2c.used > 0) {
    const h = s2c.history;
    const basis = s2c.averageCapitalFallback
      ? `The ${fmt(s2c.used, 2)}× starting figure is revenue ÷ invested capital (an average-capital proxy), not incremental revenue per dollar of new capital`
      : `Each dollar of new capital is assumed to add $${fmt(s2c.used, 2)} of revenue`;
    out.push({ topic: 'Reinvestment', text: `${basis}${s2c.target != null && Number.isFinite(s2c.target) && Math.abs(s2c.target - s2c.used) >= 0.005 ? `, moving to $${fmt(s2c.target, 2)} per dollar by the final year` : ''}${h.length >= 2 ? `; rolling 3-year incremental figures ranged ${fmt(Math.min(...h), 2)}× to ${fmt(Math.max(...h), 2)}×` : ''}${s2c.exAcquisitions != null ? `; ${fmt(s2c.exAcquisitions, 2)}× excluding acquisitions` : ''}. Higher means less reinvestment and more free cash flow.` });
  }
  return out;
}

const toneColor = { good: 'hsl(145 47% 38%)', mid: 'hsl(38 80% 42%)', bad: 'hsl(var(--destructive))' };

function RangeBar({ low, base, high, price, buy }: { low: number; base: number; high: number; price: number; buy: number }) {
  const vals = [low, base, high, price, buy].filter((v) => Number.isFinite(v));
  if (vals.length < 4) return null;
  const min = Math.min(...vals) * 0.92;
  const max = Math.max(...vals) * 1.05;
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const pos = (v: number) => `${pct(v)}%`;
  const shift = (v: number) => (pct(v) < 12 ? 'translate-x-0' : pct(v) > 88 ? '-translate-x-full' : '-translate-x-1/2');
  return (
    <div className="relative mt-8 mb-14 h-3" aria-hidden="true">
      <div className="absolute inset-0 rounded-full bg-[hsl(var(--muted))]" />
      <div className="absolute top-0 h-3 rounded-full" style={{ left: pos(low), width: `calc(${pos(high)} - ${pos(low)})`, background: 'hsl(145 47% 40% / .35)' }} />
      <div className="absolute -top-1 h-5 w-0.5 bg-[hsl(var(--foreground))]" style={{ left: pos(base) }} />
      <div className={`absolute -top-6 ${shift(base)} whitespace-nowrap font-data text-[10px]`} style={{ left: pos(base) }}>Base {money(base)}</div>
      <div className="absolute top-0 h-3 w-0.5 bg-[hsl(var(--muted-foreground))]" style={{ left: pos(buy) }} />
      <div className={`absolute top-9 ${shift(buy)} whitespace-nowrap font-data text-[10px] text-[hsl(var(--muted-foreground))]`} style={{ left: pos(buy) }}>Buy below {money(buy)}</div>
      <div className="absolute -top-1.5 h-6 w-1.5 -translate-x-1/2 rounded-sm" style={{ left: pos(price), background: 'hsl(var(--accent))' }} />
      <div className={`absolute top-5 ${shift(price)} whitespace-nowrap font-data text-[10px] font-semibold text-[hsl(var(--accent))]`} style={{ left: pos(price) }}>Price {money(price, 2)}</div>
    </div>
  );
}

type ValuationSummaryProps = SummaryInputs & { decision?: Call;
  /** Version 5.15: the value card above already states the call and its reason. */
  hideVerdict?: boolean };

export default function ValuationSummary(props: ValuationSummaryProps) {
  const s = buildSummary(props);
  const hideCf = s.unsuited || !!props.special;
  const sp = props.special;
  const pv = props.provenance;
  const dcfBaseCase = props.dcf?.baseCaseValue ?? Number.NaN;
  const unsupportedBase = !Number.isFinite(s.base) && Number.isFinite(dcfBaseCase) && dcfBaseCase <= 0;
  const flagColor = { ok: 'hsl(145 47% 40%)', warn: 'hsl(38 80% 45%)', bad: 'hsl(var(--destructive))' };

  return (
    <div>
      <div className="grid gap-6 px-5 py-5 sm:px-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2" data-report-company>
            <span className="rounded-full border border-[hsl(var(--card-border))] bg-[hsl(var(--secondary))] px-2.5 py-1 text-xs font-semibold">{props.company.auto ? 'Industry classification: ' : ''}{props.company.archetypeLabel}{props.company.auto ? ` · ${props.company.confidence.toLowerCase()} classification confidence` : ''}</span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${props.dataQuality.grade === 'A' ? 'bg-[hsl(145_47%_40%/.12)] text-[hsl(145_47%_30%)]' : props.dataQuality.grade === 'B' ? 'bg-[hsl(38_80%_50%/.14)] text-[hsl(38_80%_32%)]' : 'bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]'}`} data-testid="summary-data-grade">Data {props.dataQuality.grade}</span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.overall === 'High' ? 'bg-[hsl(145_47%_40%/.12)] text-[hsl(145_47%_30%)]' : s.overall === 'Medium' ? 'bg-[hsl(38_80%_50%/.14)] text-[hsl(38_80%_32%)]' : 'bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]'}`} data-testid="summary-confidence">Intrinsic-value confidence: {s.overall.toLowerCase()}</span>
            {props.onCompanyOverride && (
              <select id="company-type" data-report-exclude aria-label="Business type" className="rounded-md border border-[hsl(var(--input))] bg-[hsl(var(--card))] px-2 py-1 text-xs"
                value={props.company.auto ? 'auto' : props.company.archetype} onChange={(e) => props.onCompanyOverride?.(e.target.value as Archetype | 'auto')}>
                <option value="auto">Business type: automatic</option>
                <option value="mature">Mature operating business</option>
                <option value="software">Software / platform</option>
                <option value="infrastructure">Cloud / data-centre infrastructure</option>
                <option value="consumer">Consumer / retail</option>
                <option value="industrial">Industrial / manufacturing</option>
                <option value="preprofit">Pre-profit / high-growth</option>
                <option value="commodity">Commodity / resources</option>
                <option value="bank">Bank / lender</option>
                <option value="insurance">Insurance</option>
                <option value="reit">REIT</option>
                <option value="biotech">Biotech / pharma</option>
              </select>
            )}
          </div>
          {!props.hideVerdict && (<>
          <div className="text-2xl font-semibold tracking-[-0.03em]" style={{ color: toneColor[props.decision?.tone === 'none' ? 'mid' : props.decision?.tone ?? s.tone] }} data-testid="summary-verdict">
            {props.decision ? `${props.decision.action.toUpperCase()}${props.decision.lean ? ` · ${props.decision.lean}` : ''}` : s.headline}
          </div>
          {props.decision && <p className="mt-2 text-sm leading-6" data-testid="summary-decision-why">{props.decision.why}</p>}
          </>)}
          {s.requirement && <p className="mt-2 text-sm font-medium leading-6" data-testid="sum-reqs">{s.requirement}</p>}
          {!s.exploratory && sp && (
            <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-4" data-testid="sum-figures">
              {[
                ['Price', money(props.price, 2)],
                ['Base value', summaryBaseValueText(s.base, dcfBaseCase)],
                ['Range', summaryRangeText(s.conservative, s.bull, dcfBaseCase)],
                [sp.implied ? sp.implied.label.replace(/^Price-implied /, 'Price implies ') : 'Price implies', sp.implied ? (sp.implied.unit === '%' ? `${fmt(sp.implied.value)}%` : `$${fmt(sp.implied.value, 2)}${sp.implied.unit === '$bn' ? 'bn' : ''}`) : '—'],
              ].map(([l, v]) => (
                <div key={l} className="bg-[hsl(var(--card))] px-3 py-2"><div className="section-label">{l}</div><div className="mt-0.5 font-data text-sm font-semibold">{v}</div></div>
              ))}
            </div>
          )}
          {unsupportedBase && !s.exploratory && (
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="unsupported-base-note">
              The cash-flow forecast computes a non-positive equity value. Current assumptions do not support a positive model value or price range.
            </p>
          )}
          {!s.exploratory && !hideCf && props.dcf && (
            <div className={`mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] ${props.hideVerdict ? 'sm:grid-cols-4' : 'sm:grid-cols-5'}`} data-testid="sum-figures">
              {[
                ...(props.hideVerdict ? [] : [['Price', money(props.price, 2)]]),
                // Version 5.21: below zero is not a price; and with no supported cash-flow value the exit-multiple
                // figure is a market comparison only, so it is labelled that way rather than sitting beside it as a value.
                ['Fundamental DCF', props.dcf.baseCaseValue > 0 || !Number.isFinite(props.dcf.baseCaseValue) ? money(props.dcf.baseCaseValue, 2) : 'Not supported'],
                [props.dcf.baseCaseValue > 0 ? 'Weighted market-multiple cases' : 'Weighted market comparison (not a value)', money(props.marketMultipleWeighted, 2)],
                ['Price-implied revenue growth', Number.isFinite(props.priceImpliedGrowthPct) ? `${fmt(props.priceImpliedGrowthPct)}%` : '—'],
                ['Price-implied margin', props.impliedMargin ? `${fmt(props.impliedMargin.marginPct)}%${s.implausibleMargin ? ' (implausible)' : ''}` : '—'],
              ].map(([l, v]) => (
                <div key={l} className="bg-[hsl(var(--card))] px-3 py-2"><div className="section-label">{l}</div><div className="mt-0.5 font-data text-sm font-semibold">{v}</div></div>
              ))}
            </div>
          )}
          {!s.exploratory && !hideCf && props.dcf && (
            <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              The exit-multiple cross-check includes the present value of forecast free cash flows and an exit value at a multiple of final-year operating profit; it is separate from the primary DCF.
            </p>
          )}
          {!s.exploratory && (
            <div className="mt-3" data-testid="sum-conf">
              <div className="mb-2 flex items-center justify-between rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] px-3 py-2 text-sm">
                <span className="font-semibold">Overall valuation confidence</span>
                <span className="font-semibold" style={{ color: toneColor[s.tone] }}>{s.confidence}</span>
              </div>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-3">
              {s.confidenceParts.map((c) => (
                <div key={c.label} className="bg-[hsl(var(--card))] px-3 py-2">
                  <div className="section-label">{c.label}</div>
                  <div className="mt-0.5 text-sm font-semibold" style={{ color: toneColor[c.tone] }}>{c.level}</div>
                  <div className="mt-0.5 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">{c.detail}</div>
                </div>
              ))}
              </div>
            </div>
          )}
          {!s.exploratory && !hideCf && props.dcf && props.company.cls === 'preprofit' && (
            <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--accent)/.4)] bg-[hsl(var(--card-border))] sm:grid-cols-4" data-testid="sum-funding">
              {[
                ['Cash runway', props.dcf.runwayYears == null ? 'Self-funding' : `${fmt(props.dcf.runwayYears)} yrs`],
                ['Cash-flow breakeven', props.dcf.breakevenYear ? `Year ${props.dcf.breakevenYear}` : 'Beyond forecast'],
                ['Capital to raise', `$${fmt(props.dcf.capitalRaisedB)}bn`],
                ['Dilution', `+${fmt(props.dcf.dilutionPct, 0)}% shares`],
              ].map(([l, v]) => (
                <div key={l} className="bg-[hsl(var(--card))] px-3 py-2"><div className="section-label">{l}</div><div className="mt-0.5 font-data text-sm font-semibold">{v}</div></div>
              ))}
            </div>
          )}
          {!s.exploratory && !hideCf && props.dcf && (
            <div className="mt-3 overflow-hidden rounded-lg border border-[hsl(var(--card-border))]" data-testid="sum-lenses">
              <table className="w-full font-data text-[11px] tabular-nums">
                <thead className="bg-[hsl(var(--secondary)/.6)] text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="px-3 py-1.5 text-left font-normal">Four views</th><th className="px-3 font-normal">Operating margin</th><th className="px-3 font-normal">EV / revenue</th></tr></thead>
                <tbody>
                  {[
                    ['Industry peers (median)', props.peerMarginPct?.median, props.peerEvRevenue?.median ?? null],
                    ['Fundamental model', props.targetMarginPct, props.dcf.impliedExitMultiple],
                    ['Market today', props.history?.operatingMarginPct ?? null, props.currentEvRevenue],
                    ['Price-implied', props.impliedMargin?.marginPct ?? null, props.priceImpliedExitMultiple ?? null],
                  ].map(([l, m, e]) => (
                    <tr key={l as string} className="border-t border-[hsl(var(--card-border))] text-right">
                      <td className="px-3 py-1.5 text-left font-sans">{l as string}</td>
                      <td className="px-3">{m == null || !Number.isFinite(m as number) ? '—' : `${fmt(m as number)}%`}{l === 'Price-implied' && s.implausibleMargin ? ' *' : ''}</td>
                      <td className="px-3">{e == null || !Number.isFinite(e as number) ? '—' : `${fmt(e as number)}×`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-[hsl(var(--card-border))] px-3 py-1.5 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Fundamental: the model's target margin and the year-{props.dcf.horizon} multiple its cash flows support. Price-implied: the margin the cash flows need, and the exit multiple needed at your growth rate.{s.implausibleMargin ? ' * Implausibly high: the gap lies mainly in the other assumptions.' : ''} Peer figures are context, not truth.</p>
            </div>
          )}
          {s.question && <p className="mt-2 rounded-md border-l-2 border-[hsl(var(--accent))] bg-[hsl(var(--secondary)/.6)] px-3 py-2 text-sm leading-6" data-testid="summary-question"><span className="font-semibold">Investment question: </span>{s.question}</p>}
          <p className="mt-2 text-sm leading-6 text-[hsl(var(--muted-foreground))]">
            {s.exploratory && sp && !s.noFinancials ? <>{sp.ok ? 'Data quality is too low for a fair value.' : `Needed for a value: ${sp.missing.join(', ')}. Fill these in the valuation section below.`}</> : null}
            {s.exploratory && !(sp && !s.noFinancials)
              ? s.noFinancials ? <>The company and its industry are identified, but its financial figures could not be loaded, so every value would be a guess. Look it up again, or enter verified figures in Inputs.</> : s.unsuited ? <>{props.company.method} The cash-flow and multiple results are not shown because they would be misleading for this business.</> : <>No fair value is given at data quality D. {props.dataQuality.checks.some((c) => c.label === 'Revenue' && c.status === 'missing') ? 'Revenue was not found in filings: enter a verified figure in Inputs to see what today\'s price requires.' : <>The reverse valuation below shows what today&apos;s price of {money(props.price, 2)} requires.</>}</>
              : !s.exploratory ? <>{s.indicative ? 'Indicative only: ' : ''}Value range {money(s.conservative)} to {money(s.bull)}, base case {money(s.base)}, against a price of {money(props.price, 2)}.</> : null}
            {!hideCf && Number.isFinite(props.priceImpliedGrowthPct) && <> Today&apos;s price needs starting revenue growth of about {fmt(props.priceImpliedGrowthPct)}%, fading to stable growth, at a {fmt(shownMultiples(props, Number.NaN).exit)}× {shownMultiples(props, Number.NaN).unit} exit.</>}
            {!hideCf && props.history && props.history.revenueCagr5yPct !== null && <> Reported revenue grew {fmt(props.history.revenueCagr5yPct)}% a year over 5 years{props.history.roicAvgPct !== null ? `, with a ${fmt(props.history.roicAvgPct)}% average return on capital` : ''}.</>}
            {!hideCf && props.dcf && Number.isFinite(props.dcf.evToFcf) && <> Enterprise value is {fmt(props.dcf.evToFcf)}× next year&apos;s free cash flow ({fmt(100 / props.dcf.evToFcf, 1)}% yield).</>}
          </p>
          {s.debate.length > 0 && (
            <div className="mt-4 rounded-md border border-[hsl(var(--accent)/.35)] bg-[hsl(var(--accent)/.05)] px-3 py-2.5 text-xs leading-5" data-testid="sum-drivers">
              <div className="section-label mb-1">Key debate: the assumptions that decide the call</div>
              <ul className="space-y-1">
                {s.debate.map((d) => <li key={d.topic}><span className="font-semibold">{d.topic}: </span>{d.text}</li>)}
              </ul>
            </div>
          )}
          {(() => {
            const rangePart = (
              <div>
          <RangeBar low={s.conservative} base={s.base} high={s.bull} price={props.price} buy={s.buyBelow} />
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))]">
            {[['Conservative', s.conservative], ['Base', s.base], ['Bull', s.bull]].map(([label, v]) => (
              <div key={label as string} className="bg-[hsl(var(--card))] px-4 py-3">
                <div className="section-label">{label as string}</div>
                <div className="mt-1 font-data text-xl font-semibold">{money(v as number)}</div>
                <div className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">{props.price > 0 && Number.isFinite(v as number) ? `${(v as number) >= props.price ? '+' : ''}${fmt(((v as number) / props.price - 1) * 100)}% vs price` : ''}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 font-data text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{props.dcf && props.dcf.reliability.level !== 'Low' ? 'The decision value and bear/bull range use the cash-flow model. Other methods are separate diagnostics, not blended into this range.' : 'No reliable cash-flow anchor: the displayed range uses available cross-check scenarios and is indicative only.'}</p>

              </div>
            );
            const impliedPart = (
              <div className={s.exploratory || s.indicative ? 'mt-4' : ''}>
          <div className="mt-5 section-label border-b border-[hsl(var(--card-border))] pb-2">What today&apos;s price implies</div>
          <div className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-4" data-testid="summary-implied">
            {[
              ['Revenue growth', Number.isFinite(props.priceImpliedGrowthPct) ? `${fmt(props.priceImpliedGrowthPct)}% to start` : '—', `at ${fmt(shownMultiples(props, Number.NaN).exit)}× ${shownMultiples(props, Number.NaN).unit} exit`],
              ['Target margin', props.impliedMargin ? `${fmt(props.impliedMargin.marginPct)}%` : '—', `you assume ${fmt(props.targetMarginPct)}%`],
              props.impliedMargin?.breakevenYear === 1 && props.dcf?.breakevenYear === 1
                ? ['Free cash flow', 'Positive', 'self-funding from year 1']
                : ['Cash breakeven', props.impliedMargin?.breakevenYear ? `Year ${props.impliedMargin.breakevenYear}` : props.impliedMargin ? 'Beyond forecast' : '—', props.dcf ? `you: ${props.dcf.breakevenYear ? `year ${props.dcf.breakevenYear}` : 'beyond forecast'}` : ''],
              ['Exit multiple', `${fmt(props.currentEvRevenue)}× today`, `fundamentals ${fmt(s.justified)}×${props.peerEvRevenue?.median != null ? ` · peers ${fmt(props.peerEvRevenue.median)}×` : ''} · yours ${s.exitLabel.toLowerCase()}`],
            ].map(([label, value, sub]) => (
              <div key={label} className="bg-[hsl(var(--card))] px-3 py-2.5">
                <div className="section-label">{label}</div>
                <div className="mt-1 font-data text-base font-semibold">{value}</div>
                <div className="font-data text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{sub}</div>
              </div>
            ))}
          </div>
              </div>
            );
            if (s.unsuited || s.noFinancials) return null;
            return s.exploratory || s.indicative ? <>{impliedPart}{rangePart}</> : <>{rangePart}{impliedPart}</>;
          })()}
        </div>

        <div className="min-w-0">
          <div className="section-label border-b border-[hsl(var(--card-border))] pb-2">Decision value and diagnostic methods</div>
          <table className="mt-1 w-full font-data text-[11px] tabular-nums">
            <tbody>
              {s.methods.map((m) => (
                <tr key={m.label} className="border-b border-[hsl(var(--card-border))] align-top">
                  <td className="py-2 pr-2">
                    <div className="font-sans text-sm font-semibold">{m.label}</div>
                    <div className="text-[10px] text-[hsl(var(--muted-foreground))]">{m.role} · {m.note}</div>
                  </td>
                  <td className="py-2 text-right">{money(m.value)}</td>
                  <td className="py-2 pl-3 text-right font-semibold">{fmt(m.weight * 100, 0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {s.explain.length > 0 && (
            <div className="mt-4 rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/.5)] px-3 py-2.5 text-xs leading-5" data-testid="summary-disagreement">
              <div className="section-label mb-1">Why the methods disagree</div>
              {s.explain.map((t, i) => <p key={i} className={i ? 'mt-1' : ''}>{t}</p>)}
            </div>
          )}
          <div className="mt-4 rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5 text-xs leading-5" data-testid="summary-data-quality">
            <div className="flex items-baseline justify-between gap-2"><span className="section-label">Data confidence: grade {props.dataQuality.grade}</span><span className="text-[11px] text-[hsl(var(--muted-foreground))]">{props.dataQuality.mode}</span></div>
            <ul className="mt-1.5 space-y-0.5">
              {props.dataQuality.checks.map((c) => (
                <li key={c.label} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: c.status === 'ok' ? 'hsl(145 47% 40%)' : c.status === 'warn' ? 'hsl(38 80% 45%)' : 'hsl(var(--destructive))' }} /><span><span className="font-semibold">{c.label}:</span> {c.detail}</span></li>
              ))}
            </ul>
          </div>
          <div className="mt-4 rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5 text-xs leading-5" data-testid="summary-archetype">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="section-label">Business type: {props.company.archetypeLabel}</span>
              {s.noFinancials ? <span className="text-[11px] font-semibold text-[hsl(var(--muted-foreground))]">Industry identified · profit stage unknown</span> : <span className={`text-[11px] font-semibold ${props.company.support === 'full' ? 'text-[hsl(145_47%_32%)]' : props.company.support === 'partial' ? 'text-[hsl(38_80%_34%)]' : 'text-[hsl(var(--destructive))]'}`}>{props.company.support === 'full' ? 'Model fits' : props.company.support === 'partial' ? 'Model fits approximately' : 'Model does not fit'}</span>}
            </div>
            <p className="mt-1">{s.noFinancials ? 'Identified from the company\'s industry code. Whether it is profitable, growing or burning cash, and therefore which valuation method fits, is decided once its financial data loads.' : props.company.method}</p>
            {props.company.cautions.length > 0 && <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[hsl(var(--muted-foreground))]">{props.company.cautions.map((c) => <li key={c}>{c}</li>)}</ul>}
            <p className="mt-1.5"><span className="font-semibold">Drivers to check:</span> <span className="text-[hsl(var(--muted-foreground))]">{props.company.drivers.join(' · ')}</span></p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {props.company.tags.map((t) => <span key={t.label} title={t.reason} className="rounded-full bg-[hsl(var(--secondary))] px-2 py-0.5 text-[10px]">{t.label} · {t.confidence.toLowerCase()}</span>)}
            </div>
            <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">{props.company.tags.map((t) => t.reason).filter(Boolean).join(' ')}</p>
          </div>
          <div className="mt-4 rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5 text-xs leading-5" data-testid="summary-framework">
            <span className="section-label mr-2">Framework</span>{s.noFinancials ? 'Not selected: the forecast length and methods depend on financial data that has not loaded.' : <>{props.company.framework}.</>}
            {!s.noFinancials && <span className="mt-1 block text-[11px] text-[hsl(var(--muted-foreground))]">{props.company.auto ? `Chosen automatically (classification confidence ${props.company.confidence.toLowerCase()}): ` : 'Set by you. Data shows: '}{props.company.reasons.join(' ')}</span>}
          </div>
          <div className="mt-3 rounded-md border border-[hsl(var(--card-border))] px-3 py-2.5 text-xs leading-5" data-testid="summary-provenance">
            <span className="section-label mr-2">Data</span>
            {pv.loaded
              ? <>Loaded for {pv.symbol}{pv.name ? ` (${pv.name})` : ''} from public filings{pv.retrievedAt ? `, retrieved ${new Date(pv.retrievedAt).toLocaleString()}` : ''}. Assumptions are your own.</>
              : s.noFinancials ? <>Financial data could not be loaded. No figures from a previous lookup are used.</> : <>Entered manually. Not loaded from company filings.</>}
          </div>
        </div>
      </div>

      {(s.flags.length > 0 || s.confidenceReasons.length > 0) && (
        <div className="border-t border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
          <div className="section-label">Confidence notes</div>
          <ul className="mt-2 space-y-1.5">
            {s.confidenceReasons.map((r, i) => (
              <li key={`c${i}`} className="flex gap-3 text-sm font-medium leading-5"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: s.confidence === 'Low' ? flagColor.bad : flagColor.warn }} /><span>{r}</span></li>
            ))}
            {s.flags.map((f, i) => (
              <li key={i} className="flex gap-3 text-sm leading-5"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: flagColor[f.level] }} /><span>{f.text}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
