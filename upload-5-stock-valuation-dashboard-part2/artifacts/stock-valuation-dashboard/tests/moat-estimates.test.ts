import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateMoatFactors } from '../src/components/moat-score-panel';

test('moat factor estimates are created only from supported filing proxies', () => {
  const estimates = estimateMoatFactors({
    source: 'filings',
    incrementalRocPct: 12,
    waccPct: 9,
    operatingMarginPct: 30,
    rdIntensityPct: 6,
    fixedAssetsToRevenue: 4,
    peerOperatingMarginPct: 20,
    peerCount: 5,
  });
  assert.equal(estimates.intangibles?.score, 3);
  assert.equal(estimates.cost?.score, 5);
  assert.equal(estimates.capital?.score, 2);
  assert.equal(estimates.switching, undefined);
  assert.equal(estimates.network, undefined);
  assert.equal(estimates.scale, undefined);
  assert.equal(estimates.time, undefined);
});

test('peer-margin estimate requires at least three peers and user-entered data is not auto-scored', () => {
  const base = {
    incrementalRocPct: 12,
    waccPct: 9,
    operatingMarginPct: 20,
    peerOperatingMarginPct: 20,
    rdIntensityPct: 0,
  } as const;
  assert.equal(estimateMoatFactors({ ...base, source: 'filings', peerCount: 2 }).cost, undefined);
  assert.deepEqual(estimateMoatFactors({ ...base, source: 'inputs', peerCount: 10 }), {});
});
