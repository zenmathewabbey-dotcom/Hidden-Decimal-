import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, chooseFloatFrame, isFundLikeListing } from '../src/lib/stock-valuation/universe';

test('all-market scanner scope includes every reported public-float size', () => {
  assert.equal(BANDS.all.minB, 0);
  assert.equal(BANDS.all.maxB, Number.POSITIVE_INFINITY);
  assert.equal(BANDS.large.minB, 10);
  assert.equal(BANDS.small.minB, 0.3);
});

test('outlier SEC public-float jumps fall back to the latest prior report', () => {
  const rows = [
    { end: '2024-03-31', val: 5e9 },
    { end: '2025-03-31', val: 5e12 },
  ];
  assert.equal(chooseFloatFrame(rows)?.end, '2024-03-31');
  assert.equal(chooseFloatFrame([{ end: '2024-03-31', val: 5e9 }, { end: '2025-03-31', val: 7e9 }])?.end, '2025-03-31');
  assert.equal(chooseFloatFrame([{ end: '2025-03-31', val: 5e12 }]), null);
  assert.equal(chooseFloatFrame([{ end: '2025-03-31', val: 2e16 }]), null);
});

test('ETF and commodity-trust listings are not treated as operating companies', () => {
  assert.equal(isFundLikeListing('abrdn Silver ETF Trust'), true);
  assert.equal(isFundLikeListing('SPDR Gold Shares'), true);
  assert.equal(isFundLikeListing('Vishay Intertechnology, Inc.'), false);
});
