import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionalExpectation } from '../src/lib/directional-expectation';

test('a price growth hurdle above consensus reports conditional valuation pressure, not a stock rating', () => {
  const result = directionalExpectation(93.6, 38.3, 'consensus');
  assert.equal(result.direction, 'price-above-forecast');
  assert.equal(result.gapPctPoints, 55.3);
  assert.equal(result.basisLabel, 'analyst consensus');
  assert.match(result.title, /faster growth/);
  assert.match(result.detail, /not a return prediction/);
  assert.doesNotMatch(result.title, /Buy|Hold|Sell/);
});

test('the read names manual and history forecasts accurately', () => {
  assert.equal(directionalExpectation(12, 15, 'manual').direction, 'forecast-above-price');
  assert.match(directionalExpectation(12, 15, 'manual').detail, /your forecast/);
  assert.match(directionalExpectation(12, 15, 'history').detail, /company-history forecast/);
});

test('equal growth rates are described as aligned without inferring a call', () => {
  const result = directionalExpectation(8, 8, 'consensus');
  assert.equal(result.direction, 'aligned');
  assert.match(result.detail, /does not establish fair value/);
});

test('missing or non-finite inputs produce an explicit unavailable read', () => {
  assert.equal(directionalExpectation(null, 8, 'consensus').direction, 'unavailable');
  assert.equal(directionalExpectation(5, Number.NaN, 'history').direction, 'unavailable');
});
