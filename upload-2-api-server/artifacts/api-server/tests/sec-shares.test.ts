import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debtConsistencyWarning, DEBT_UNVERIFIED, normalizeWeightedShares, parseBerkshireEquivalentSharesFromFiling, parseCoverPageSharesFromFiling, shouldRetrySecStatus } from '../src/lib/stock-valuation/sec';
import { parseTreasuryCsv } from '../src/lib/stock-valuation/riskfree';

test('SEC 403 responses are not retried immediately', () => {
  assert.equal(shouldRetrySecStatus(403), false);
  assert.equal(shouldRetrySecStatus(429), true);
  assert.equal(shouldRetrySecStatus(503), true);
  assert.equal(shouldRetrySecStatus(404), false);
});

test('corrects a weighted-average share count reported in thousands against the cover page', () => {
  assert.deepEqual(normalizeWeightedShares(1_181_167, 1_181_167_000), { value: 1_181_167_000, scaled: true });
});

test('leaves consistent or non-1,000x share counts unchanged', () => {
  assert.deepEqual(normalizeWeightedShares(1_200_000_000, 1_181_167_000), { value: 1_200_000_000, scaled: false });
  assert.deepEqual(normalizeWeightedShares(10_000_000, 1_181_167_000), { value: 10_000_000, scaled: false });
});

test('cover-page share parser applies inline XBRL scale and sums classes on the latest instant', () => {
  const filing = `
    <xbrli:context id="old"><xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context>
    <xbrli:context id="new"><xbrli:period><xbrli:instant>2026-06-30</xbrli:instant></xbrli:period></xbrli:context>
    <ix:nonFraction name="dei:EntityCommonStockSharesOutstanding" contextRef="old" scale="6">720</ix:nonFraction>
    <ix:nonFraction name="dei:EntityCommonStockSharesOutstanding" contextRef="new" scale="6">710</ix:nonFraction>
    <ix:nonFraction name="dei:EntityCommonStockSharesOutstanding" contextRef="new" scale="6">1</ix:nonFraction>`;
  assert.deepEqual(parseCoverPageSharesFromFiling(filing), { value: 711_000_000, periodEnd: '2026-06-30' });
});

test('Berkshire class shares are converted into the requested class equivalents', () => {
  const filing = `
    <xbrli:context id="a"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClassAMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:instant>2026-07-29</xbrli:instant></xbrli:period></xbrli:context>
    <xbrli:context id="b"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClassBMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:instant>2026-07-29</xbrli:instant></xbrli:period></xbrli:context>
    <ix:nonFraction name="dei:EntityCommonStockSharesOutstanding" contextRef="a">500</ix:nonFraction>
    <ix:nonFraction name="dei:EntityCommonStockSharesOutstanding" contextRef="b">1,400,000</ix:nonFraction>`;
  assert.deepEqual(parseBerkshireEquivalentSharesFromFiling(filing, 'B'), { value: 2_150_000, periodEnd: '2026-07-29' });
  assert.deepEqual(parseBerkshireEquivalentSharesFromFiling(filing, 'A'), { value: 500 + 1_400_000 / 1500, periodEnd: '2026-07-29' });
  assert.equal(parseBerkshireEquivalentSharesFromFiling(filing.replace('contextRef="b"', 'contextRef="missing"'), 'B'), null);
});

test('interest expense flags debt that is missing or far too small', () => {
  // $4bn of interest, $150bn of revenue, only $13bn of debt found: a 31% rate, so most borrowings are missing.
  assert.match(debtConsistencyWarning(13e9, 4e9, 150e9)!, new RegExp(`^${DEBT_UNVERIFIED}`));
  assert.match(debtConsistencyWarning(null, 1e9, 50e9)!, /no debt was found/);
  assert.match(debtConsistencyWarning(0, 1e9, 50e9)!, /no debt was found/);
  // A normal rate, immaterial interest, or no interest reported: no warning.
  assert.equal(debtConsistencyWarning(100e9, 4e9, 150e9), null);
  assert.equal(debtConsistencyWarning(0, 0.05e9, 50e9), null);
  assert.equal(debtConsistencyWarning(0, null, 50e9), null);
});

test('debt repaid during the year is not flagged; the larger of start and end debt counts', () => {
  assert.equal(debtConsistencyWarning(0.3e9, 0.1e9, 20e9, 2.3e9), null); // $2bn repaid in the year
  assert.equal(debtConsistencyWarning(0, 0.1e9, 20e9, 2e9), null); // fully repaid
  assert.match(debtConsistencyWarning(0.3e9, 0.1e9, 20e9, 0.3e9)!, /33% rate/);
});

// Version 5.16: the yield curve comes with the 10-year rate.
test('Treasury CSV gives the 10-year rate and the curve for the same day', () => {
  const csv = [
    'Date,"1 Mo","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"',
    '10/15/2026,4.30,4.31,4.32,4.33,4.35,4.40,4.50,4.60,4.75,4.90,5.09,5.40,5.35',
    '10/16/2026,4.31,4.32,4.33,4.34,4.36,4.41,4.52,4.62,4.77,4.92,5.10,5.41,5.36',
  ].join('\n');
  const r = parseTreasuryCsv(csv)!;
  assert.equal(r.asOf, '2026-10-16');
  assert.equal(r.pct, 5.10);
  assert.deepEqual(r.curve!.map((p) => p.years), [1, 2, 3, 5, 7, 10, 20, 30]);
  assert.equal(r.curve!.find((p) => p.years === 1)!.pct, 4.41);
  // Without a 1-year point there is no curve, only the 10-year rate.
  const short = parseTreasuryCsv(['Date,"10 Yr","30 Yr"', '10/16/2026,5.10,5.36'].join('\n'))!;
  assert.equal(short.pct, 5.10);
  assert.equal(short.curve, undefined);
});
