export type ForwardPeResult =
  | { kind: 'available'; value: number }
  | { kind: 'not-meaningful'; reason: 'nonpositive-earnings' }
  | { kind: 'unavailable'; reason: 'missing-input' | 'invalid-price' };

export type ModelEpsProjection =
  | { kind: 'available'; eps: number; netIncomeMarginPct: number }
  | { kind: 'unavailable'; reason: string };

export type ModelEpsProjectionInput = {
  latestAnnualRevenueB: number | null;
  latestAnnualNetIncomeCommonB: number | null;
  latestAnnualOperatingMarginPct: number | null;
  forecastRevenueB: number | null;
  forecastOperatingMarginPct: number | null;
  taxPct: number | null;
  dilutedSharesB: number | null;
};

/**
 * Estimate year-one EPS from filing-reported common earnings and the DCF's year-one revenue/margin path.
 * The latest common net-income margin carries interest, taxes, and other below-operating items forward as
 * a share of revenue; only the DCF operating-margin change is adjusted, after tax.
 */
export function projectModelEps(input: ModelEpsProjectionInput): ModelEpsProjection {
  const {
    latestAnnualRevenueB, latestAnnualNetIncomeCommonB, latestAnnualOperatingMarginPct,
    forecastRevenueB, forecastOperatingMarginPct, taxPct, dilutedSharesB,
  } = input;
  if (latestAnnualRevenueB == null || latestAnnualRevenueB <= 0) return { kind: 'unavailable', reason: 'Latest annual revenue is missing.' };
  if (latestAnnualNetIncomeCommonB == null) return { kind: 'unavailable', reason: 'Latest annual net income attributable to common shareholders is missing.' };
  if (latestAnnualOperatingMarginPct == null || forecastOperatingMarginPct == null || forecastRevenueB == null || forecastRevenueB <= 0) {
    return { kind: 'unavailable', reason: 'The filing margin or year-one revenue and margin forecast is missing.' };
  }
  if (taxPct == null || !Number.isFinite(taxPct) || taxPct < 0 || taxPct > 50) {
    return { kind: 'unavailable', reason: 'A usable tax assumption is not available.' };
  }
  if (dilutedSharesB == null || !Number.isFinite(dilutedSharesB) || dilutedSharesB <= 0) {
    return { kind: 'unavailable', reason: 'A valid diluted share count is not available.' };
  }

  const actualNetIncomeMargin = latestAnnualNetIncomeCommonB / latestAnnualRevenueB;
  const operatingMarginChange = (forecastOperatingMarginPct - latestAnnualOperatingMarginPct) / 100;
  const forecastNetIncomeMargin = actualNetIncomeMargin + operatingMarginChange * (1 - taxPct / 100);
  const forecastNetIncomeB = forecastRevenueB * forecastNetIncomeMargin;
  const eps = forecastNetIncomeB / dilutedSharesB;
  if (!Number.isFinite(eps)) return { kind: 'unavailable', reason: 'The projected EPS calculation was not finite.' };
  return { kind: 'available', eps, netIncomeMarginPct: forecastNetIncomeMargin * 100 };
}

/** A diagnostic only: deliberately not connected to valuation scores or recommendation logic. */
export function calculateForwardPe(price: number, expectedEps: number | null): ForwardPeResult {
  if (!Number.isFinite(price) || price <= 0) return { kind: 'unavailable', reason: 'invalid-price' };
  if (expectedEps === null || !Number.isFinite(expectedEps)) return { kind: 'unavailable', reason: 'missing-input' };
  if (expectedEps <= 0) return { kind: 'not-meaningful', reason: 'nonpositive-earnings' };
  return { kind: 'available', value: price / expectedEps };
}
