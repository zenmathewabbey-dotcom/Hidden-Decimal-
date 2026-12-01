export const RIVIAN_OCTOBER_2026_LOAN = {
  amountB: 1,
  ratePct: 6.03,
  fundedOn: '2026-10-07',
  maturityDate: '2036-10-07',
  annualAmortizationB: 0.1,
  amortizationBeginsOn: '2029-10-07',
  secUrl: 'https://www.sec.gov/Archives/edgar/data/1874178/000187417826000061/rivn-20261007.htm',
} as const;

/**
 * Add Rivian's funded loan to a current valuation when its filed balance-sheet
 * debt predates the event. Past-date valuations must never use this later filing.
 */
export function rivianLoanOverlay(input: { symbol: string | null; asOfDate: string | null; reportedDebtB: number }) {
  const apply = input.symbol?.toUpperCase() === 'RIVN'
    && input.asOfDate == null
    && Number.isFinite(input.reportedDebtB)
    && input.reportedDebtB < 5.25;
  return apply
    ? { cashIncreaseB: RIVIAN_OCTOBER_2026_LOAN.amountB, debtIncreaseB: RIVIAN_OCTOBER_2026_LOAN.amountB, nonRecourseDebtIncreaseB: RIVIAN_OCTOBER_2026_LOAN.amountB }
    : { cashIncreaseB: 0, debtIncreaseB: 0, nonRecourseDebtIncreaseB: 0 };
}
