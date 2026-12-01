export type FinancingProjectionRow = { year: number; revenueB: number; fcffB: number };

export type FinancingScheduleRow = {
  year: number;
  openingDebtB: number;
  interestB: number;
  principalDueB: number;
  principalRepaidB: number;
  refinancedB: number;
  newFundingB: number;
  newDebtB: number;
  newEquityB: number;
  newSharesB: number;
  closingDebtB: number;
  closingCashB: number;
};

export type FinancingSchedule = {
  rows: FinancingScheduleRow[];
  totalCapitalRaisedB: number;
  totalInterestB: number;
  totalPrincipalRepaidB: number;
  totalRefinancedB: number;
  totalNewSharesB: number;
  endingDebtB: number;
  presentValueNetDebtFlowsB: number;
};

/** Simulates cash-floor funding, debt service, bullet maturities, refinancing, and dilution. */
export function simulateFinancing(input: {
  projection: FinancingProjectionRow[];
  initialCashB: number;
  minCashPctRevenue: number;
  equityFundingPct: number;
  debtTermYears: number;
  refinancePct: number;
  debtRate: number;
  equityIssuePriceBase: number;
  costEquity: number;
}): FinancingSchedule {
  const { projection, initialCashB, minCashPctRevenue, equityFundingPct, debtTermYears, refinancePct, debtRate, equityIssuePriceBase, costEquity } = input;
  if (!projection.length || projection.some((r, i) => !Number.isInteger(r.year) || r.year !== i + 1 || !Number.isFinite(r.revenueB) || !Number.isFinite(r.fcffB))) {
    throw new RangeError('Financing projection must contain sequential years with finite revenue and cash flow.');
  }
  if (!Number.isFinite(initialCashB) || initialCashB < 0 || !Number.isFinite(minCashPctRevenue) || minCashPctRevenue < 0 || minCashPctRevenue > 1) throw new RangeError('Cash inputs are invalid.');
  if (!Number.isFinite(equityFundingPct) || equityFundingPct < 0 || equityFundingPct > 1) throw new RangeError('Equity funding share must be between 0 and 1.');
  if (!Number.isInteger(debtTermYears) || debtTermYears < 1 || debtTermYears > 30) throw new RangeError('Debt term must be 1–30 years.');
  if (!Number.isFinite(refinancePct) || refinancePct < 0 || refinancePct > 1) throw new RangeError('Refinancing share must be between 0 and 1.');
  if (!Number.isFinite(debtRate) || debtRate < 0 || debtRate > 1) throw new RangeError('Debt rate must be between 0% and 100%.');
  if (!(equityIssuePriceBase > 0) || !Number.isFinite(equityIssuePriceBase) || !Number.isFinite(costEquity) || costEquity <= -1) throw new RangeError('Equity issuance price inputs are invalid.');

  const tranches: { principalB: number; maturityYear: number }[] = [];
  const rows: FinancingScheduleRow[] = [];
  let cashB = initialCashB;
  let totalCapitalRaisedB = 0;
  let totalInterestB = 0;
  let totalPrincipalRepaidB = 0;
  let totalRefinancedB = 0;
  let totalNewSharesB = 0;
  let presentValueNetDebtFlowsB = 0;

  for (const forecast of projection) {
    const year = forecast.year;
    const openingDebtB = tranches.reduce((sum, tranche) => sum + tranche.principalB, 0);
    const interestB = openingDebtB * debtRate;
    const matured = tranches.filter((tranche) => tranche.maturityYear === year);
    const principalDueB = matured.reduce((sum, tranche) => sum + tranche.principalB, 0);
    for (let i = tranches.length - 1; i >= 0; i -= 1) {
      if (tranches[i].maturityYear === year) tranches.splice(i, 1);
    }
    const refinancedB = principalDueB * refinancePct;
    const principalRepaidB = principalDueB - refinancedB;
    if (refinancedB > 0) tranches.push({ principalB: refinancedB, maturityYear: year + debtTermYears });

    cashB += forecast.fcffB - interestB - principalRepaidB;
    const floorB = forecast.revenueB * minCashPctRevenue;
    const newFundingB = Math.max(0, floorB - cashB);
    const newEquityB = newFundingB * equityFundingPct;
    const newDebtB = newFundingB - newEquityB;
    cashB += newFundingB;
    const issuePrice = equityIssuePriceBase * Math.pow(1 + costEquity, year);
    const newSharesB = issuePrice > 0 ? newEquityB / issuePrice : 0;
    if (newDebtB > 0) tranches.push({ principalB: newDebtB, maturityYear: year + debtTermYears });
    totalCapitalRaisedB += newFundingB;
    totalInterestB += interestB;
    totalPrincipalRepaidB += principalRepaidB;
    totalRefinancedB += refinancedB;
    totalNewSharesB += newSharesB;
    const closingDebtB = tranches.reduce((sum, tranche) => sum + tranche.principalB, 0);
    presentValueNetDebtFlowsB += (newDebtB + refinancedB - interestB - principalDueB) / Math.pow(1 + debtRate, year);
    rows.push({ year, openingDebtB, interestB, principalDueB, principalRepaidB, refinancedB, newFundingB, newDebtB, newEquityB, newSharesB, closingDebtB, closingCashB: cashB });
  }
  const endingDebtB = tranches.reduce((sum, tranche) => sum + tranche.principalB, 0);
  const horizon = projection.at(-1)!.year;
  presentValueNetDebtFlowsB -= endingDebtB / Math.pow(1 + debtRate, horizon);
  return { rows, totalCapitalRaisedB, totalInterestB, totalPrincipalRepaidB, totalRefinancedB, totalNewSharesB, endingDebtB, presentValueNetDebtFlowsB };
}
