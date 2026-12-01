import { buildSummary, shownMultiples, type SummaryInputs } from '@/components/valuation-summary';
import { reportedRunway } from '@/lib/funding';
import { EXTREME_GAP, extremeGapReason, isExtremeGap } from '@/lib/valuation-diagnostics';
import type { Quality } from '@/lib/quality';
import type { Mismatch } from '@/lib/mismatch';
import type { ExpectedReturn } from '@/lib/expected-return';

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const money = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${fmt(Math.abs(v), v >= 100 || v <= -100 ? 0 : 2)}` : '—');
const pct = (v: number, base: number) => (Number.isFinite(v) && base > 0 ? `${v >= base ? '+' : '−'}${fmt(Math.abs((v / base - 1) * 100), 0)}%` : '');

type Line = { label: string; text: string };

const PLAIN: Record<string, string> = {
  'Pre-profit / high-growth': 'not-yet-profitable', 'Industrial / manufacturing': 'manufacturing', 'Software / platform': 'software', 'Cloud / data-centre infrastructure': 'cloud and data-centre infrastructure',
  'Consumer / retail': 'consumer and retail', 'Telecom / connectivity': 'telecom', 'Regulated utility': 'regulated utility', 'Mature operating business': 'established', 'Commodity / resources': 'commodity',
  'Bank / lender': 'banking', Insurance: 'insurance', 'Real estate investment trust': 'real-estate (REIT)', 'Biotech / pharma': 'biotech and pharma',
  'Classification unavailable': 'unclassified',
};
const plainKind = (label: string) => label.split(' · ').map((p) => PLAIN[p] ?? p.toLowerCase()).join(' ');
const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/** Plain-language summary of the analysis: no jargon, no recommendation. */
export function glanceLines(x: SummaryInputs): { title: string; lines: Line[] } {
  const s = buildSummary(x);
  const who = x.provenance.name ? `${x.provenance.name}${x.provenance.symbol ? ` (${x.provenance.symbol})` : ''}` : x.provenance.symbol ?? 'This company';
  const kind = plainKind(x.company.archetypeLabel);
  const aKind = `${article(kind)} ${kind}`;

  if (s.noFinancials) {
    return { title: 'Financial data unavailable', lines: [
      { label: 'What it is', text: `${who}, identified as ${aKind} business.` },
      { label: 'Result', text: 'Its financial figures could not be loaded, so no value is estimated. Try the lookup again.' },
    ] };
  }
  if (s.unsuited) {
    return { title: 'This model does not fit this kind of business', lines: [
      { label: 'What it is', text: `${who}, ${aKind} business.` },
      { label: 'Result', text: `Its value depends on things this cash-flow model does not capture, so no estimate is shown. ${({ bank: 'Banks are valued on their book value and the returns they earn on it.', insurance: 'Insurers are valued on their book value, underwriting results and investment income.', reit: 'Real-estate trusts are valued on rental income and property values.', biotech: 'Drug developers are valued on the odds and size of each drug in development.' } as Record<string, string>)[x.company.archetype] ?? ''}`.trim() },
    ] };
  }
  const sp = x.special;
  if (sp) {
    const lines: Line[] = [{ label: 'What it is', text: `${who}, ${aKind} business, valued ${({ equity: 'on its book value and the return it earns on that equity, against what shareholders require', reit: 'on the cash its properties generate after recurring spending (AFFO)', pipeline: 'on its cash and the risk-weighted value of the products it is developing', resource: 'on a finite stream of normalized cash flows from proved reserves, without a perpetual-growth terminal value' } as Record<string, string>)[sp.kind]}.` }];
    const im = sp.implied;
    const imText = im ? `${im.label} ${im.unit === '%' ? `${fmt(im.value)}%` : `$${fmt(im.value, 2)}${im.unit === '$bn' ? 'bn' : ''}`} (${im.compare}).` : '';
    if (!sp.ok || s.exploratory) {
      lines.push({ label: 'Result', text: sp.kind === 'pipeline'
        ? `It has no meaningful revenue yet, so the filings cannot set a value. ${sp.rows.map((r) => `${r.label}: ${r.value}`).join(' · ')}. Add peak sales, timing and odds of success in the pre-revenue section to get a value.`
        : sp.kind === 'resource'
        ? `No value is shown until normalized cash flow, proved reserve life, decline and the discount rate are entered. ${sp.rows.map((r) => `${r.label}: ${r.value}`).join(' · ')}.`
        : `Some inputs are missing (${sp.missing.join(', ') || 'data quality too low'}), so no value is shown yet.` });
      if (imText) lines.push({ label: 'What the price assumes', text: imText });
      return { title: sp.kind === 'pipeline' ? 'The price is a bet on products that are not selling yet' : 'More inputs are needed for an estimate', lines };
    }
    const p = x.price;
    lines.push({ label: 'Price vs. value', text: `The shares trade at ${money(p)}. The model's base value is about ${money(s.base)} (${pct(s.base, p)} vs. price), within a range of ${money(s.conservative)} to ${money(s.bull)}.` });
    if (imText) lines.push({ label: 'What the price assumes', text: imText });
    if (sp.rows.length) lines.push({ label: 'Key figures', text: sp.rows.map((r) => `${r.label} ${r.value}`).join(' · ') });
    lines.push({ label: 'How sure is this', text: `${s.overall === 'High' ? 'Fairly confident' : s.overall === 'Medium' ? 'Moderately confident' : 'Not very confident'}.${sp.kind === 'pipeline' ? ' The value depends entirely on the product assumptions entered.' : ''}${x.dataQuality.grade !== 'A' ? ` Data quality is ${x.dataQuality.grade}, so check the figures.` : ''}` });
    const v = s.base;
    const title = p > v * 1.1 ? 'The price assumes more than the business has shown it can sustain' : p < v * 0.9 ? 'The price assumes less than the business looks able to deliver' : 'The price is roughly in line with what the business is worth on these assumptions';
    return { title, lines };
  }
  if (s.exploratory) {
    return { title: 'Not enough verified data for an estimate', lines: [
      { label: 'What it is', text: `${who}, ${aKind} business.` },
      { label: 'Result', text: 'Key figures are missing or unverified, so the numbers below are exploratory only.' },
    ] };
  }

  const p = x.price;
  const dcf = x.dcf;
  const cf = dcf?.baseCaseValue ?? Number.NaN;
  const lines: Line[] = [];
  lines.push({ label: 'What it is', text: `${who}, ${aKind} business${x.history?.revenueCagr5yPct != null ? ` whose sales grew about ${fmt(x.history.revenueCagr5yPct, 0)}% a year over ${x.history.revenueGrowthYears ?? 5} years` : ''}.` });
  lines.push({
    label: 'Price vs. value',
    text: Number.isFinite(cf) && cf > 0
      ? `The shares trade at ${money(p)}. The model's base value is about ${money(s.base)} (${pct(s.base, p)} vs. price), within a range of ${money(s.conservative)} to ${money(s.bull)}.${Math.abs(cf / s.base - 1) > 0.15 ? ` The cash-flow estimate alone is ${money(cf)}; the rest of the gap comes from how the market values similar companies.` : ''}`
      : `The shares trade at ${money(p)}. On these assumptions, the cash the business is expected to generate does not yet support a positive value; comparisons with how the market values similar companies put it at ${money(s.conservative)} to ${money(s.bull)}.`,
  });
  // Version 5.13: the price-implied growth comes from the exit-multiple method and the price-implied margin from the
  // cash-flow model, so each is named. Presenting both as "this model" read as a contradiction when the multiple
  // method needed no more growth than the forecast already had (GOOG, 16 Oct 2026).
  const sm = shownMultiples(x, Number.NaN);
  const exitText = Number.isFinite(sm.exit) && sm.exit > 0 ? ` at a ${fmt(sm.exit, 1)}× ${sm.unit} exit` : '';
  const growthNeeded = Number.isFinite(x.priceImpliedGrowthPct) ? `sales growth starting near ${fmt(x.priceImpliedGrowthPct, 0)}% a year and fading (exit-multiple method${exitText})` : null;
  const growthAlreadyForecast = Number.isFinite(x.priceImpliedGrowthPct) && x.startingGrowthPct !== undefined && Number.isFinite(x.startingGrowthPct) && Math.abs(x.priceImpliedGrowthPct - x.startingGrowthPct) <= 1.5;
  const marginNeeded = x.impliedMargin ? `profit margins near ${fmt(x.impliedMargin.marginPct, 0)}%${x.history?.operatingMarginPct != null ? ` (${x.history.operatingMarginPct < 0 ? '−' : ''}${fmt(Math.abs(x.history.operatingMarginPct), 0)}% today)` : ''} (cash-flow model)` : null;
  if (s.implausibleMargin && x.impliedMargin) {
    const growthPart = growthNeeded
      ? growthAlreadyForecast
        ? ` The exit-multiple method${exitText} needs sales growth starting near ${fmt(x.priceImpliedGrowthPct, 0)}% a year, about what the forecast already assumes. So the two methods disagree on long-run returns, reinvestment and the exit multiple, not on growth.`
        : ` The exit-multiple method${exitText} needs sales growth starting near ${fmt(x.priceImpliedGrowthPct, 0)}% a year and fading.`
      : '';
    const closing = growthAlreadyForecast ? '' : " The market's expectations differ from the cash-flow model's assumptions about growth, reinvestment or long-run returns, not just the margin.";
    lines.push({ label: 'What the price assumes', text: `In the cash-flow model, today's price would need an implausibly high profit margin of about ${fmt(x.impliedMargin.marginPct, 0)}%.${growthPart}${closing}` });
  }
  else if (growthNeeded || marginNeeded) lines.push({ label: 'What the price assumes', text: `Today's price makes sense if the company delivers ${[growthNeeded, marginNeeded].filter(Boolean).join(' or ')}.` });
  if (x.company.cls === 'preprofit' && dcf) {
    // Version 5.21: the funding need is a scenario; last year's actual cash burn is reported beside it.
    const rr = reportedRunway(dcf.reportedFcfB, dcf.cashB);
    const actual = !rr ? '' : rr.years === null ? " Last year it generated cash after capital spending, so it needed no new money at that rate."
      : ` At last year's actual cash burn ($${fmt(rr.burnB, 2)}bn of operating cash flow less capital spending), today's cash and investments last about ${fmt(rr.years, 1)} years.`;
    lines.push({ label: 'Funding', text: `It is not yet profitable. On these assumptions it becomes cash-positive in ${dcf.breakevenYear ? `year ${dcf.breakevenYear}` : 'more than ten years'}${dcf.capitalRaisedB > 0 ? ` and needs about $${fmt(dcf.capitalRaisedB, 1)}bn of new money first, which could mean ${fmt(dcf.dilutionPct, 0)}% more shares. That is a scenario, not a forecast: it counts stock pay as a cost and pays for growth at the assumed sales-to-capital` : ''}.${actual}` });
  }
  lines.push({ label: 'What could go right', text: `If growth and margins come in at the strong end, value is about ${money(s.bull)} (${pct(s.bull, p)}).` });
  lines.push({ label: 'What could go wrong', text: `If growth slows and margins slip, value is about ${money(s.conservative)} (${pct(s.conservative, p)}).` });
  const ts = dcf?.terminalShare ?? Number.NaN;
  lines.push({
    label: 'How sure is this',
    text: `${s.overall === 'High' ? 'Fairly confident' : s.overall === 'Medium' ? 'Moderately confident' : 'Not very confident'}${Number.isFinite(ts) && ts > 0.75 ? `: about ${fmt(ts * 100, 0)}% of the estimate depends on results more than ${dcf?.horizon} years away, so small changes in long-term assumptions move it a lot` : ''}.${x.dataQuality.grade !== 'A' ? ` Data quality is ${x.dataQuality.grade}, so check the figures.` : ''}`,
  });

  let title: string;
  const v = s.base;
  if (!Number.isFinite(cf) || cf <= 0) title = 'The price depends on profits that have not arrived yet';
  else if (p > v * 1.1) title = 'The price assumes more than the business has shown it can sustain';
  else if (p < v * 0.9) title = 'The price assumes less than the business looks able to deliver';
  else title = 'The price is roughly in line with what the business is worth on these assumptions';
  return { title, lines };
}

export type Call = { action: 'Buy' | 'Hold' | 'Sell' | 'No call'; lean: string | null; why: string; buyBelow: number; sellAbove: number; tone: 'good' | 'mid' | 'bad' | 'none'; dataVerified?: boolean; valueView?: string };

/** A Sell needs the price this many times above the bull-case value. Between the bull case and this, the stock is
 *  expensive but not a sell: the model's long-run assumptions are conservative, and durable compounders can price
 *  above the bull case and still beat the market (MSFT and NEE were Sells on the 2015–2018 backtest dates and beat
 *  the S&P 500). Fixed in advance; not fitted to returns. */
export const SELL_FAR_ABOVE_BULL = 1.5;

/** Buy / hold / sell call from the model's value range (version 5 rule, registered 16 Oct 2026):
 *  - No rated call when the data cannot support one, including a value more than 3× or under ⅓ of the price.
 *  - Buy when the price is at or below the buy level (base value less the margin of safety, 20% by default) and
 *    the data is verified (grade A or B). Low confidence is stated on the Buy; it no longer turns it into a Hold.
 *  - Sell only when the price is more than 1.5× the bull-case value (or above the bull case while the business
 *    deteriorates, applied in the decision layer). Otherwise a price above the range is 'Hold · expensive'.
 *  The decision layer still requires the quality check to pass before a Buy stands. Quality does not cancel a Sell
 *  when the price is more than 1.5× the bull-case value. */
export function modelCall(x: SummaryInputs): Call {
  const s = buildSummary(x);
  const p = x.price;
  if (s.noFinancials || s.unsuited || s.exploratory || !(s.base > 0) || !(p > 0)) {
    const missing = !x.special && (x.missingInputs?.length ?? 0) > 0;
    const dcf = x.dcf;
    const failed = dcf?.reliability.checks.filter((c) => !c.pass).length ?? 0;
    const total = dcf?.reliability.checks.length ?? 0;
    const dcfNonpositive = !x.special && dcf && Number.isFinite(dcf.perShare) && dcf.perShare <= 0;
    const multipleDiagnostic = Number.isFinite(x.revenueMultipleBase) && x.revenueMultipleBase > 0
      ? ` The separate single base-case exit-multiple comparison is ${money(x.revenueMultipleBase)}/share; it is a market comparison, not cash-flow-supported value, and differs from the scenario-weighted market-multiple result, so it does not drive the call.`
      : '';
    const capitalEfficiency = x.salesToCapital?.used;
    const capitalNote = Number.isFinite(capitalEfficiency) && capitalEfficiency! > 0
      ? ` Sales-to-capital is ${fmt(capitalEfficiency! , 2)}×, or about $${fmt(1 / capitalEfficiency!, 2)} invested for each $1 of added annual revenue${x.salesToCapital?.target != null && Number.isFinite(x.salesToCapital.target) && Math.abs(x.salesToCapital.target - capitalEfficiency!) >= 0.005 ? ` at first, moving to ${fmt(x.salesToCapital.target, 2)}× (the company's own median) by the final year` : ''}; the forecast pairs this with ${fmt(x.startingGrowthPct ?? 0, 0)}% starting growth and a ${fmt(x.targetMarginPct, 1)}% target operating margin. Verify that reinvestment path against reported capital spending and capacity growth.`
      : '';
    const why = x.special?.blocker
      ? `No call: ${x.special.blocker}`
      : x.special && !x.special.ok && x.special.kind === 'pipeline'
      ? 'Pre-revenue: no buy, hold or sell signal until product assumptions are entered (see the pre-revenue section).'
      : x.special && !x.special.ok && x.special.kind === 'resource'
      ? 'No value or investment call until a supported reserve valuation is available: use a normalized cash-flow forecast with sourced reserve life and decline, or a filed SEC standardized measure (PV-10) as a qualified fallback.'
      : missing ? `No buy, hold or sell signal: cash-flow inputs missing (${x.missingInputs!.join(', ')}).`
      : dcfNonpositive ? `No call: this forecast does not support a positive value (it comes to ${money(dcf.perShare)} a share, which is not a price and is not evidence the company is worth zero) and passes only ${total - failed} of ${total} integrity checks (internal cash-flow consistency checks), so the DCF cannot support a price comparison.${capitalNote}${multipleDiagnostic}`
      : 'No buy, hold or sell signal: the inputs or valuation do not support a reliable price comparison; review the blockers and key assumptions below.';
    return { action: 'No call', lean: x.special?.blocker ? 'valuation unsupported' : x.special?.kind === 'pipeline' ? 'speculative' : missing ? 'inputs missing' : dcfNonpositive ? 'cash-flow value unsupported' : null, why, buyBelow: Number.NaN, sellAbove: Number.NaN, tone: 'none' };
  }
  const buyBelow = s.buyBelow;
  const sellAbove = s.bull;
  const dataVerified = x.dataQuality.grade === 'A' || x.dataQuality.grade === 'B';
  // Keep unusably large gaps blocked regardless of data grade. For an otherwise
  // usable estimate, show a provisional value direction instead of hiding the
  // model's direction; it must never expose Buy/Hold/Sell thresholds.
  if (isExtremeGap(s.base, p)) {
    const direction = s.base > p ? 'Price is far below model value' : 'Price is far above model value';
    return {
      action: 'No call',
      lean: `Provisional value view: ${direction.toLowerCase()}`,
      why: `The model's indicative value is ${money(s.base)} per share versus a price of ${money(p)} (${fmt(s.base / p, 1)}× the price), outside ${EXTREME_GAP}× either way. This direction is provisional, not a rated Buy, Hold or Sell; the gap is too large to rely on without checking the assumptions. ${extremeGapReason(x.dataQuality.grade)}`,
      buyBelow: Number.NaN, sellAbove: Number.NaN, tone: 'mid', dataVerified,
      valueView: direction,
    };
  }
  if (!dataVerified) {
    const valueView = p < s.conservative
      ? 'Below the conservative case'
      : p > s.bull ? 'Above the strong case' : 'Within the modeled range';
    return {
      action: 'No call',
      lean: `Value-only read: ${valueView.toLowerCase()}`,
      why: `The model's indicative base value is ${money(s.base)} per share, with a modeled range of ${money(s.conservative)} to ${money(s.bull)}; the current price is ${money(p)}. ${valueView}. Data quality is grade ${x.dataQuality.grade}, so this is not a Buy, Hold or Sell recommendation. Verify the figures against company filings before relying on the estimate.`,
      buyBelow: Number.NaN, sellAbove: Number.NaN, tone: 'mid', dataVerified, valueView,
    };
  }
  const cf0 = x.special ? Number.NaN : x.dcf?.baseCaseValue ?? Number.NaN;
  const multNote = cf0 > 0 && cf0 < p * 1.05 ? ` The cash-flow estimate alone (${money(cf0)}) is ${cf0 < p * 0.95 ? 'below' : 'about'} the price, so the upside depends on the market valuing it like its peers.` : '';
  const low = s.overall === 'Low' || s.overall === 'Medium-low';
  const below = (1 - p / s.base) * 100; // how far the price is under the base value
  const above = (p / s.base - 1) * 100; // how far the price is over the base value
  const cashValue = x.special ? (x.special.speculative ? Number.NaN : s.base) : x.dcf?.baseCaseValue ?? Number.NaN;
  const speculative = !(cashValue > 0);
  const specNote = !speculative ? '' : x.special?.kind === 'pipeline' ? ' The value rests on product assumptions that have not been tested by sales.' : ' The cash the business is expected to generate does not yet support a positive value, so the range rests on how the market values similar companies.';
  const lowNote = low ? ' Confidence in the estimate is low: check the key debate below before acting.' : '';
  const dataNote = ` The data is only partly verified (grade ${x.dataQuality.grade}), so no Buy or Sell is given until revenue, margins, shares, cash and debt are checked against the filing.`;
  if (p > sellAbove) {
    const far = p > sellAbove * SELL_FAR_ABOVE_BULL;
    if (far && dataVerified) {
      return { action: 'Sell', lean: 'current price far exceeds modeled range', why: `The price is ${fmt(p / sellAbove, 1)}× the strong-case value of ${money(sellAbove)}: it needs far better than the bull case to pay off.${specNote}${lowNote}`, buyBelow, sellAbove, tone: 'bad', dataVerified };
    }
    const why = far
      ? `The price is ${fmt(p / sellAbove, 1)}× the strong-case value of ${money(sellAbove)}.${dataNote}`
      : `The price is above the strong-case value of ${money(sellAbove)}, but less than ${fmt(SELL_FAR_ABOVE_BULL, 1)}× it: expensive, not a sell. The model's long-run assumptions are conservative, and durable businesses often price above them. It becomes a Sell if results start deteriorating.${specNote}${dataVerified ? '' : dataNote}`;
    return { action: 'Hold', lean: dataVerified ? 'expensive · priced above modeled range' : 'expensive · data unverified', why, buyBelow, sellAbove, tone: 'bad', dataVerified };
  }
  if (speculative) {
    return { action: 'Hold', lean: 'speculative', why: `The price is ${p <= buyBelow ? 'below the buy level, but there is no cash-flow support for a buy:' : 'inside the modeled range, but'}${specNote.replace(' The cash', ' the cash')} Only hold what you can afford to see fall sharply.`, buyBelow, sellAbove, tone: 'mid', dataVerified };
  }
  if (p <= buyBelow) {
    if (!dataVerified) {
      return { action: 'Hold', lean: 'lean buy · data unverified', why: `The price is ${fmt(below, 0)}% below the base value, under the buy level of ${money(buyBelow)}.${dataNote}`, buyBelow, sellAbove, tone: 'good', dataVerified };
    }
    return { action: 'Buy', lean: low ? 'below the buy level · low confidence' : 'priced below modeled value, with a margin of safety', why: `The price is ${fmt(below, 0)}% below the base value, under the buy level of ${money(buyBelow)}.${multNote}${lowNote}`, buyBelow, sellAbove, tone: 'good', dataVerified };
  }
  if (p > s.base * 1.1) {
    return { action: 'Hold', lean: 'don’t add', why: `The price is ${fmt(above, 0)}% above the base value of ${money(s.base)}: it already prices in strong results, so there is little room for disappointment.`, buyBelow, sellAbove, tone: 'mid', dataVerified };
  }
  if (p < s.base * 0.9) {
    return { action: 'Hold', lean: 'lean buy', why: `The price is ${fmt(below, 0)}% below the base value of ${money(s.base)}, but not cheap enough for the ${fmt(s.mos * 100, 0)}% margin of safety.${multNote}`, buyBelow, sellAbove, tone: 'good', dataVerified };
  }
  return { action: 'Hold', lean: null, why: `The price is close to the base value of ${money(s.base)}: fairly valued on these assumptions.`, buyBelow, sellAbove, tone: 'mid', dataVerified };
}

const callColor = { good: 'hsl(145 47% 34%)', mid: 'hsl(38 80% 38%)', bad: 'hsl(var(--destructive))', none: 'hsl(var(--muted-foreground))' };

type GlanceProps = SummaryInputs & { decision?: Call & { changed: string | null }; control?: Call; quality?: Quality | null; mismatch?: Mismatch | null; expected?: ExpectedReturn | null; valueToPrice?: number | null; learnedNote?: string | null;
  /** Version 5.15: the value card above already states the call, its reason and the buy/sell levels. */
  hideCall?: boolean };

/** Re-exported for the panels that import it from here; defined once in valuation-diagnostics. */
export { EXTREME_GAP };

export default function AtAGlance(props: GlanceProps) {
  const { title, lines } = glanceLines(props);
  const c = props.decision ?? modelCall(props);
  const ctl = props.control;
  const q = props.quality;
  return (
    <div className="px-5 py-5 sm:px-7">
      {!props.hideCall && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border border-[hsl(var(--card-border))] px-4 py-3" data-testid="glance-call">
          <div className="rounded-md px-3 py-1.5 text-2xl font-bold tracking-[-0.02em] text-white" style={{ background: callColor[c.tone] }}>{c.valueView ? 'VALUE VIEW' : c.action.toUpperCase()}</div>
          <div className="min-w-0 flex-1">
            {c.lean && <div className="text-sm font-semibold" style={{ color: callColor[c.tone] }}>{c.lean.charAt(0).toUpperCase() + c.lean.slice(1)}</div>}
            <div className="text-sm leading-6">{c.why}</div>
          </div>
          {Number.isFinite(c.buyBelow) && (
            <div className="grid grid-cols-3 gap-4 font-data text-xs">
              <div><div className="section-label">Buy below</div><div className="mt-0.5 text-base font-semibold">{money(c.buyBelow)}</div></div>
              <div><div className="section-label">Price</div><div className="mt-0.5 text-base font-semibold">{money(props.price)}</div></div>
              <div><div className="section-label">Upper scenario</div><div className="mt-0.5 text-base font-semibold">{money(c.sellAbove)}</div></div>
            </div>
          )}
        </div>
      )}
      {props.company.cls === 'preprofit' && !props.special && props.dcf && Number.isFinite(c.buyBelow) && (
        <div className="mt-2 font-data text-[11px] text-[hsl(var(--muted-foreground))]" data-testid="glance-funding">
          Funding: runway {props.dcf.runwayYears == null ? 'not needed' : `${fmt(props.dcf.runwayYears, 1)} yrs`} · breakeven {props.dcf.breakevenYear ? `year ${props.dcf.breakevenYear}` : 'beyond forecast'} · ${fmt(props.dcf.capitalRaisedB, 1)}bn to raise · +{fmt(props.dcf.dilutionPct, 0)}% shares
        </div>
      )}
      {props.learnedNote && <div className="mt-2 text-[11px] text-[hsl(var(--muted-foreground))]" data-testid="glance-learned">{props.learnedNote}</div>}
      {props.valueToPrice != null && props.valueToPrice > 0 && (props.valueToPrice > EXTREME_GAP || props.valueToPrice < 1 / EXTREME_GAP) && (
        <div className="mt-2 rounded-lg border px-4 py-2 text-xs leading-5" style={{ borderColor: 'hsl(38 80% 50%)', color: 'hsl(38 80% 30%)' }} data-testid="glance-extreme">
          <span className="font-semibold">Check the inputs before acting: </span>the estimate is {props.valueToPrice > 1 ? `${fmt(props.valueToPrice, 1)}× the price` : `${fmt(1 / props.valueToPrice, 1)}× below the price`}. {extremeGapReason(props.dataQuality?.grade)}
        </div>
      )}
      {(q || props.mismatch || props.expected || (ctl && props.decision?.changed)) && (
        <div className="mt-2 rounded-lg border border-[hsl(var(--card-border))] px-4 py-2 text-xs leading-5" data-testid="glance-quality">
          {q && <div><span className="font-semibold">Historical business-quality screen: </span><span style={{ color: q.pass && !q.deteriorating ? 'hsl(145 47% 34%)' : 'hsl(38 80% 36%)' }}>{q.summary}</span>{q.checks.filter((k) => k.status === 'fail').length > 0 && <span className="text-[hsl(var(--muted-foreground))]"> · failed: {q.checks.filter((k) => k.status === 'fail').map((k) => k.label.toLowerCase()).join(', ')}</span>}<span className="text-[hsl(var(--muted-foreground))]"> · separate from DCF model-integrity checks.</span></div>}
          {q && q.notes.map((nt) => <div key={nt} style={{ color: 'hsl(38 80% 36%)' }}>{nt}</div>)}
          {props.expected && <div><span className="font-semibold">Conditional valuation scenario: </span>about {fmt(props.expected.annualPct, 1)}% a year if the price moves to the base value over {props.expected.years} years ({fmt(props.expected.costEquityPct, 1)}% required return {props.expected.fromGapPct >= 0 ? '+' : '−'} {fmt(Math.abs(props.expected.fromGapPct), 1)}% from the gap closing), against about {fmt(props.expected.marketPct, 1)}% assumed for the S&amp;P 500: <span className="font-semibold">{props.expected.excessPct >= 0 ? '+' : '−'}{fmt(Math.abs(props.expected.excessPct), 1)} pts a year</span>. This assumes the valuation is correct, value compounds at the required return, and the gap closes over the stated horizon. It is not a validated return forecast or evidence of S&amp;P 500 outperformance.</div>}
          {props.mismatch && <div><span className="font-semibold">Against peers: </span>trades at {fmt(props.mismatch.actual, 2)}× revenue; peers&apos; pricing of {props.mismatch.uses} implies {fmt(props.mismatch.predicted, 2)}× ({props.mismatch.score >= 0 ? 'cheaper' : 'dearer'} by {fmt(Math.abs(Math.exp(props.mismatch.score) - 1) * 100, 0)}%, {props.mismatch.n} peers{props.mismatch.reliable ? '' : '; weak relationship, treat as context'}).</div>}
          {ctl && props.decision?.changed && <div className="text-[hsl(var(--muted-foreground))]">Valuation-only call (version 1, the control): <span className="font-semibold">{ctl.action.toUpperCase()}{ctl.lean ? ` · ${ctl.lean}` : ''}</span>. Changed because: {props.decision.changed.toLowerCase()}.</div>}
        </div>
      )}
      <div className="mt-4 text-lg font-semibold tracking-[-0.02em]" data-testid="glance-title">{title}</div>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm leading-6 sm:grid-cols-[11rem_minmax(0,1fr)]">
        {lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="font-semibold text-[hsl(var(--muted-foreground))]">{l.label}</dt>
            <dd>{l.text}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[11px] text-[hsl(var(--muted-foreground))]">{c.valueView
      ? 'This provisional value view is not a rated Buy, Hold or Sell. Large gaps require assumption review; partial data also requires filing verification.'
        : `The call comes from the model's value range on the assumptions shown below: buy at or below the margin-of-safety price with verified data, sell only on verified data when the price is more than ${SELL_FAR_ABOVE_BULL}× the strong case (or above it while results deteriorate), hold in between. A buy also needs the business to pass the quality checks; quality does not cancel a sell. It is not personal financial advice.`}</p>
    </div>
  );
}
