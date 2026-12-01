// Return layer: what buying at today's price should earn, as distinct from what the business is worth.
// Expected yearly return over a horizon of h years = ((V_h + D) / P_0)^(1/h) − 1, where V_h is the estimated value
// h years from now and D the cash paid out meanwhile. If value grows at the cost of equity (the return the business
// must earn to justify itself) with payouts reinvested, V_h + D = V_0 (1 + cost of equity)^h, so
//   expected return = (1 + cost of equity) × (V_0 / P_0)^(1/h) − 1.
// The market's expected return is the risk-free rate plus the equity risk premium. The difference is the expected
// excess return. The horizon (3 years, the primary test horizon) is fixed in advance, not fitted to past returns.

export const GAP_CLOSE_YEARS = 3;

export type ExpectedReturn = {
  annualPct: number;
  fromGapPct: number;
  costEquityPct: number;
  marketPct: number;
  excessPct: number;
  years: number;
};

export function expectedReturn(x: {
  value: number;
  price: number;
  costEquityPct: number;
  riskFreePct: number;
  erpPct: number;
  years?: number;
}): ExpectedReturn | null {
  const years = x.years ?? GAP_CLOSE_YEARS;
  if (!(x.value > 0) || !(x.price > 0) || !Number.isFinite(x.costEquityPct) || !(years > 0)) return null;
  const annualPct = ((1 + x.costEquityPct / 100) * Math.pow(x.value / x.price, 1 / years) - 1) * 100;
  const marketPct = x.riskFreePct + x.erpPct;
  if (!Number.isFinite(annualPct) || !Number.isFinite(marketPct)) return null;
  return {
    annualPct,
    fromGapPct: annualPct - x.costEquityPct,
    costEquityPct: x.costEquityPct,
    marketPct,
    excessPct: annualPct - marketPct,
    years,
  };
}

export function expectedExcessAt(
  gap: number | null | undefined,
  costEquityPct: number | null | undefined,
  marketPct: number | null | undefined,
  years: number,
) {
  if (gap == null || costEquityPct == null || marketPct == null || !(1 + gap > 0) || !(years > 0)) return null;
  const result = ((1 + costEquityPct / 100) * Math.pow(1 + gap, 1 / years) - 1) * 100 - marketPct;
  return Number.isFinite(result) ? result : null;
}
