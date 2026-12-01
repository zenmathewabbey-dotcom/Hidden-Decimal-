import test from 'node:test';
import assert from 'node:assert/strict';
import { rivianLoanOverlay, RIVIAN_OCTOBER_2026_LOAN } from '../src/lib/rivian-financing';

test('current Rivian valuation includes the disclosed funded Volkswagen-linked loan once', () => {
  assert.deepEqual(rivianLoanOverlay({ symbol: 'RIVN', asOfDate: null, reportedDebtB: 4.444 }), {
    cashIncreaseB: 1, debtIncreaseB: 1, nonRecourseDebtIncreaseB: 1,
  });
  assert.equal(RIVIAN_OCTOBER_2026_LOAN.ratePct, 6.03);
  assert.equal(RIVIAN_OCTOBER_2026_LOAN.maturityDate, '2036-10-07');
  assert.equal(RIVIAN_OCTOBER_2026_LOAN.annualAmortizationB, 0.1);
});

test('later-reported debt and historical valuations do not get the loan counted again', () => {
  assert.equal(rivianLoanOverlay({ symbol: 'RIVN', asOfDate: null, reportedDebtB: 5.45 }).debtIncreaseB, 0);
  assert.equal(rivianLoanOverlay({ symbol: 'RIVN', asOfDate: '2025-10-25', reportedDebtB: 4.444 }).debtIncreaseB, 0);
  assert.equal(rivianLoanOverlay({ symbol: 'GOOG', asOfDate: null, reportedDebtB: 4.444 }).debtIncreaseB, 0);
});
