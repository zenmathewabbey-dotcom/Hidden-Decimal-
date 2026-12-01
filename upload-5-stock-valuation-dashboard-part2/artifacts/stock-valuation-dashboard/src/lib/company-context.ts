export type ContextYear = {
  fy: number;
  end: string;
  value: number;
  sources?: { provider: 'sec' | 'yahoo' }[];
};

export type CompanyContextProfile = {
  revenueHistory: ContextYear[];
  operatingMarginHistory: ContextYear[];
  revenueCagr5yPct: number | null;
  grossMarginPct: number | null;
  operatingCashFlowB: number | null;
  freeCashFlowB: number | null;
  freeCashFlowAfterStockCompB?: number | null;
  fcfPositiveYearsOf5: number | null;
  dividendYears: number | null;
  financials?: {
    payoutPct3y: number | null;
  } | null;
};

export type CompanyPhase = {
  label: string;
  explanation: string;
  revenueGrowthPct: number | null;
  marginChangePts: number | null;
  latestFiscalYear: number | null;
};

const finite = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value);

/** A descriptive, deliberately simple readout; it is not a valuation or rating input. */
export function classifyCompanyPhase(
  profile: CompanyContextProfile | null | undefined,
  preRevenue = false,
): CompanyPhase {
  const revenue = profile?.revenueHistory ?? [];
  const margins = profile?.operatingMarginHistory ?? [];
  const latestFiscalYear = revenue.at(-1)?.fy ?? margins.at(-1)?.fy ?? null;

  if (preRevenue) {
    return {
      label: 'Pre-revenue',
      explanation: 'The company is being analyzed with a pre-revenue model; reported revenue history does not define its stage.',
      revenueGrowthPct: null,
      marginChangePts: null,
      latestFiscalYear,
    };
  }

  const last = revenue.at(-1);
  const threeYearsEarlier = revenue.find((row) => row.fy === (last?.fy ?? 0) - 3);
  const revenueGrowthPct = last && threeYearsEarlier && last.value > 0 && threeYearsEarlier.value > 0
    ? (Math.pow(last.value / threeYearsEarlier.value, 1 / 3) - 1) * 100
    : null;
  const latestMargin = margins.at(-1);
  const marginThreeYearsEarlier = margins.find((row) => row.fy === (latestMargin?.fy ?? 0) - 3);
  const marginChangePts = latestMargin && marginThreeYearsEarlier
    ? latestMargin.value - marginThreeYearsEarlier.value
    : null;
  const payout = profile?.financials?.payoutPct3y;
  const freeCashFlow = profile?.freeCashFlowB;
  const hasPositiveCashFlow = finite(freeCashFlow) && freeCashFlow > 0;

  if (!last || revenue.length < 2) {
    return {
      label: 'Limited history',
      explanation: 'There is not enough annual revenue history to describe a business stage reliably.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  if (revenueGrowthPct != null && revenueGrowthPct <= -8) {
    return {
      label: 'Recent contraction',
      explanation: 'Revenue has contracted over the latest three-year period. This can reflect cyclicality, acquisitions, or other one-off changes—not necessarily a lasting decline.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  if (revenueGrowthPct != null && revenueGrowthPct >= 20) {
    return {
      label: 'High growth',
      explanation: 'Revenue has grown at least 20% annually over the latest three reported fiscal years.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  if (revenueGrowthPct != null && revenueGrowthPct >= 8 && marginChangePts != null && marginChangePts >= 3) {
    return {
      label: 'Operating leverage',
      explanation: 'Revenue is growing while the operating margin has improved by at least 3 percentage points over the same period.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  if (revenueGrowthPct != null && revenueGrowthPct < 15 && hasPositiveCashFlow && finite(payout) && payout >= 25) {
    return {
      label: 'Capital return',
      explanation: 'Reported free cash flow is positive, and dividends plus buybacks have been at least 25% of net income over three years.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  if (revenueGrowthPct != null && revenueGrowthPct < 15 && hasPositiveCashFlow) {
    return {
      label: 'Cash-generative',
      explanation: 'Reported free cash flow is positive and revenue growth is below 15%; this is a descriptive snapshot, not a maturity rating.',
      revenueGrowthPct,
      marginChangePts,
      latestFiscalYear,
    };
  }
  return {
    label: revenueGrowthPct == null ? 'Limited history' : 'Mixed signals',
    explanation: revenueGrowthPct == null
      ? 'A comparable three-year revenue trend is unavailable; no phase label is inferred.'
      : 'The available revenue, margin, cash-flow, and payout signals do not point to one clear phase.',
    revenueGrowthPct,
    marginChangePts,
    latestFiscalYear,
  };
}
