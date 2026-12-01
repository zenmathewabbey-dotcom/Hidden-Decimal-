// R18: a 12-month price target and a rating set relative to a coverage universe, the way sell-side research rates
// stocks (Goldman Sachs adopted ratings relative to each analyst's coverage in 2002). The coverage universe is a
// completed scan. Companies are ranked on expected 12-month return above their own cost of equity (risk-adjusted, so
// a high-beta stock priced at its value does not rank above a low-beta one priced at its value): Buy is the top 30%,
// provided the company passes the quality and data gates; Sell is the bottom 15%; the rest are Hold. Without a coverage
// universe of at least 20 rated companies, the absolute rule (Buy below 80% of value) applies and says so.

export const COVERAGE_BUY_SHARE = 0.3;
export const COVERAGE_SELL_SHARE = 0.15;
export const MIN_COVERAGE = 20;

export type PriceTarget = { target: number; expectedReturnPct: number; costEquityPct: number; dividend: number; excessReturnPct: number };

/** 12-month price target: today's value rolled forward one year at the cost of equity, less the dividend paid out in
 *  that year. Expected total return = (target + dividend) ÷ price − 1; excess return = expected return − cost of
 *  equity. Null without a positive value and price. Pure. */
export function priceTarget(value: number | null | undefined, price: number, costEquityPct: number, dividendPerShare = 0): PriceTarget | null {
  if (value == null || !(value > 0) || !(price > 0) || !Number.isFinite(costEquityPct)) return null;
  const dividend = Number.isFinite(dividendPerShare) ? Math.max(0, dividendPerShare) : 0;
  const target = value * (1 + costEquityPct / 100) - dividend;
  const expectedReturnPct = ((target + dividend) / price - 1) * 100;
  return { target, expectedReturnPct, costEquityPct, dividend, excessReturnPct: expectedReturnPct - costEquityPct };
}

export type CoverageRow = { ticker: string; expectedReturnPct?: number | null; costEquityPct?: number | null; rated?: boolean | null; eligibleBuy?: boolean | null };
/** Thresholds on excess return (points above the cost of equity). */
export type Coverage = { n: number; buyAbovePct: number; sellBelowPct: number; label: string };
export type Rating = 'Buy' | 'Hold' | 'Sell' | 'No call';

/** Expected return above the company's own cost of equity, points; null when either is missing. Pure. */
export function excessReturn(r: Pick<CoverageRow, 'expectedReturnPct' | 'costEquityPct'>): number | null {
  return r.expectedReturnPct != null && r.costEquityPct != null && Number.isFinite(r.expectedReturnPct) && Number.isFinite(r.costEquityPct)
    ? r.expectedReturnPct - r.costEquityPct : null;
}

/** Rated companies, best first; ties broken by ticker so a scan always rates the same way. Pure. */
function ranked<T extends CoverageRow>(rows: T[]) {
  return rows.filter((r) => r.rated && excessReturn(r) != null)
    .map((r) => ({ r, x: excessReturn(r) as number }))
    .sort((a, b) => b.x - a.x || a.r.ticker.localeCompare(b.r.ticker));
}
const slots = (n: number) => ({ buy: Math.floor(n * COVERAGE_BUY_SHARE), sell: Math.floor(n * COVERAGE_SELL_SHARE) });

/** The excess-return thresholds of a coverage universe (the last Buy slot and the first Sell slot), or null when fewer
 *  than 20 companies are rated. Pure. */
export function coverageThresholds(rows: CoverageRow[], label: string): Coverage | null {
  const r = ranked(rows);
  if (r.length < MIN_COVERAGE) return null;
  const { buy, sell } = slots(r.length);
  return { n: r.length, buyAbovePct: r[buy - 1].x, sellBelowPct: r[r.length - sell].x, label };
}

/** One company's rating against a coverage universe's thresholds (a single page lookup). Pure. */
export function relativeRating(x: Pick<CoverageRow, 'expectedReturnPct' | 'costEquityPct' | 'rated' | 'eligibleBuy'>, c: Coverage): Rating {
  const e = excessReturn(x);
  if (!x.rated || e == null) return 'No call';
  if (e >= c.buyAbovePct) return x.eligibleBuy ? 'Buy' : 'Hold';
  if (e <= c.sellBelowPct) return 'Sell';
  return 'Hold';
}

/** Prices at which a company would cross into Buy or Sell, given its target, dividend and cost of equity. Pure. */
export function ratingPrices(pt: PriceTarget, c: Coverage) {
  const payoff = pt.target + pt.dividend;
  return { buyBelow: payoff / (1 + (pt.costEquityPct + c.buyAbovePct) / 100), sellAbove: payoff / (1 + (pt.costEquityPct + c.sellBelowPct) / 100) };
}

/** Ratings for every company in a scan, by rank within the scan itself: exactly the top 30% of slots and the bottom
 *  15% whatever the ties. Null coverage when it is too small. Pure. */
export function rateCoverage<T extends CoverageRow>(rows: T[], label: string): { coverage: Coverage | null; ratings: Map<string, Rating> } {
  const coverage = coverageThresholds(rows, label);
  const ratings = new Map<string, Rating>();
  if (!coverage) return { coverage, ratings };
  const r = ranked(rows);
  const { buy, sell } = slots(r.length);
  r.forEach(({ r: row }, i) => ratings.set(row.ticker, i < buy ? (row.eligibleBuy ? 'Buy' : 'Hold') : i >= r.length - sell ? 'Sell' : 'Hold'));
  for (const row of rows) if (!ratings.has(row.ticker)) ratings.set(row.ticker, 'No call');
  return { coverage, ratings };
}
