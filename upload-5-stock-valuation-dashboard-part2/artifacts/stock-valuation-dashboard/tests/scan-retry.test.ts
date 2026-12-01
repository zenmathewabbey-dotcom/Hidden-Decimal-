import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isScanServiceFailure, isScanTransportFailure, scanLookupRetryDelayMs, shouldRetryScanLookup } from '../src/lib/scan-retry';

test('scanner retries transient lookup failures but skips terminal HTTP errors', () => {
  assert.equal(shouldRetryScanLookup({ status: 429 }), true);
  assert.equal(shouldRetryScanLookup({ status: 503 }), true);
  assert.equal(shouldRetryScanLookup({ message: 'Network request failed' }), true);
  assert.equal(shouldRetryScanLookup({ status: 400 }), false);
  assert.equal(shouldRetryScanLookup({ status: 404, message: 'Ticker not found in SEC data' }), false);
});

test('scanner keeps retrying lost API connections with a capped delay', () => {
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 0), 15_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 1), 30_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 2), 60_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 3), 120_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 4), 180_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 5), 300_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 8), 300_000);
  assert.equal(scanLookupRetryDelayMs({ message: 'Failed to fetch' }, 80), 300_000);
  assert.equal(scanLookupRetryDelayMs({ status: 'FETCH_ERROR', message: 'Failed to fetch' }, 4), 180_000);
  assert.equal(scanLookupRetryDelayMs({ status: 'TIMEOUT_ERROR' }, 8), 300_000);
  assert.equal(isScanTransportFailure({ status: 'FETCH_ERROR' }), true);
  assert.equal(isScanTransportFailure({ status: 'TIMEOUT_ERROR' }), true);
  assert.equal(isScanServiceFailure({ status: 503 }), true);
  assert.equal(isScanServiceFailure({ status: 429 }), true);
  assert.equal(isScanServiceFailure({ status: 408 }), true);
  assert.equal(isScanServiceFailure({ status: 404, message: 'Ticker not found' }), false);
  assert.equal(isScanTransportFailure({ status: 'PARSING_ERROR' }), false);
  assert.equal(isScanTransportFailure({ status: 503 }), false);
});

test('scanner keeps retrying the Replit preview placeholder 404 with capped backoff', () => {
  const failure = { status: 404, message: 'Run this app to see the results here.' };
  assert.equal(shouldRetryScanLookup(failure), true);
  assert.equal(scanLookupRetryDelayMs(failure, 0), 5_000);
  assert.equal(scanLookupRetryDelayMs(failure, 1), 15_000);
  assert.equal(scanLookupRetryDelayMs(failure, 2), 30_000);
  assert.equal(scanLookupRetryDelayMs(failure, 20), 300_000);
});

test('scanner keeps retrying the unavailable-project page without treating it as a ticker failure', () => {
  const failure = {
    status: 404,
    message: '<!DOCTYPE html><html><head><title>This project isn&#39;t available right now</title></head></html>',
  };
  assert.equal(shouldRetryScanLookup(failure), true);
  assert.equal(isScanServiceFailure(failure), true);
  assert.equal(scanLookupRetryDelayMs(failure, 0), 5_000);
  assert.equal(scanLookupRetryDelayMs(failure, 4), 120_000);
  assert.equal(scanLookupRetryDelayMs(failure, 5), 300_000);
  assert.equal(scanLookupRetryDelayMs(failure, 50), 300_000);
  assert.equal(shouldRetryScanLookup({ status: 404, message: 'Ticker not found' }), false);
  assert.equal(scanLookupRetryDelayMs({ status: 404, message: 'Ticker not found' }, 50), null);
});
