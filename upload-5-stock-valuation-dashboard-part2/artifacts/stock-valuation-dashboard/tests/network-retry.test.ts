import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithNetworkRetry, isReplitPreviewUnavailable } from '../src/lib/network-retry';

test('identifies Replit service placeholder 404s, not ordinary missing routes', () => {
  assert.equal(isReplitPreviewUnavailable({
    status: 404,
    data: '<!doctype html><title>This project isn&#39;t available right now</title>',
  }), true);
  assert.equal(isReplitPreviewUnavailable({
    status: 404,
    data: '<title>Run this app to see the results here.</title>',
  }), true);
  assert.equal(isReplitPreviewUnavailable({ status: 404, data: { error: 'Ticker not found' } }), false);
});

test('retries a temporary Replit routing 404 and then returns the real response', async () => {
  let calls = 0;
  const result = await fetchWithNetworkRetry(
    async () => {
      calls += 1;
      if (calls < 3) throw { status: 404, data: '<title>This project isn&#39;t available right now</title>' };
      return 'available';
    },
    [1, 2],
    async () => {},
  );
  assert.equal(result, 'available');
  assert.equal(calls, 3);
});
