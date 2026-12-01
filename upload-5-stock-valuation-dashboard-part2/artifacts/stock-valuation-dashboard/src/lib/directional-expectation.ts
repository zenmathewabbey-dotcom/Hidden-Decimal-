export type ForecastBasis = 'consensus' | 'manual' | 'history';

export type DirectionalExpectation = {
  direction: 'price-above-forecast' | 'forecast-above-price' | 'aligned' | 'unavailable';
  title: string;
  detail: string;
  marketGrowthPct: number | null;
  forecastGrowthPct: number | null;
  gapPctPoints: number | null;
  basisLabel: string;
};

const basisLabel = (basis: ForecastBasis) => basis === 'consensus'
  ? 'analyst consensus'
  : basis === 'manual' ? 'your forecast' : 'the company-history forecast';

/** Compare the market-implied starting growth with the active forecast without turning it into a stock rating. */
export function directionalExpectation(
  marketGrowthPct: number | null,
  forecastGrowthPct: number | null,
  basis: ForecastBasis,
): DirectionalExpectation {
  const label = basisLabel(basis);
  const marketValid = marketGrowthPct != null && Number.isFinite(marketGrowthPct);
  const forecastValid = forecastGrowthPct != null && Number.isFinite(forecastGrowthPct);
  if (!marketValid || !forecastValid) {
    return {
      direction: 'unavailable',
      title: 'Directional read unavailable',
      detail: `A comparison needs both price-implied growth and a usable starting forecast. The formal valuation call is unchanged.`,
      marketGrowthPct: marketValid ? marketGrowthPct : null,
      forecastGrowthPct: forecastValid ? forecastGrowthPct : null,
      gapPctPoints: null,
      basisLabel: label,
    };
  }

  const gapPctPoints = marketGrowthPct - forecastGrowthPct;
  if (gapPctPoints > 0) {
    return {
      direction: 'price-above-forecast',
      title: 'Price assumes faster growth than the forecast',
      detail: `The price-implied starting rate is ${gapPctPoints.toFixed(1)} percentage points above ${label}. If that forecast is closer to actual results, the gap points to valuation pressure; it is not a return prediction.`,
      marketGrowthPct,
      forecastGrowthPct,
      gapPctPoints,
      basisLabel: label,
    };
  }
  if (gapPctPoints < 0) {
    return {
      direction: 'forecast-above-price',
      title: `The forecast is above price-implied growth`,
      detail: `The starting rate from ${label} is ${Math.abs(gapPctPoints).toFixed(1)} percentage points above the rate implied by price. If the forecast is realized, that is supportive context—not proof of upside or fair value.`,
      marketGrowthPct,
      forecastGrowthPct,
      gapPctPoints,
      basisLabel: label,
    };
  }
  return {
    direction: 'aligned',
    title: 'Price-implied growth matches the forecast',
    detail: `The two starting growth rates match. That alignment alone does not establish fair value or predict returns.`,
    marketGrowthPct,
    forecastGrowthPct,
    gapPctPoints: 0,
    basisLabel: label,
  };
}
