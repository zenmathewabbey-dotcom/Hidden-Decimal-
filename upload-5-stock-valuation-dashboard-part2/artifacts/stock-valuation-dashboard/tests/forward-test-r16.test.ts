// R16 forward test: which scans may be recorded, and what each recorded call contains.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ForwardTestPanel, { ledgerRow, recordable, MAX_FAILED_SHARE } from '../src/components/forward-test-panel';
import { emptyScan, SCANNER_MODEL_REVISION, type ScanRow, type ScanState } from '../src/components/scanner-panel';

const row = (ticker: string, extra: Partial<ScanRow> = {}): ScanRow => ({ ticker, name: `${ticker} Inc`, businessType: 'Software', floatB: 50, price: 100, value: 140, gap: 0.4, buyBelow: 112,
  call: 'Buy', overallCall: 'Buy', lean: null, confidence: 'High', dataGrade: 'A', error: null, industry: 'software', ...extra });
const complete = (rows: ScanRow[]): ScanState => ({ ...emptyScan('large'), jobs: rows.map((r) => ({ ticker: r.ticker, name: r.name, cik: '1', exchange: 'NYSE', floatB: 50, floatAsOf: '2026-06-30' })),
  idx: rows.length, rows, startedAt: '2026-11-01T10:00:00.000Z', finishedAt: '2026-11-01T18:00:00.000Z', universeCount: rows.length });

test('only complete scans on the current rules can be recorded', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(`T${i}`));
  assert.equal(recordable(complete(rows)).ok, true);
  assert.equal(recordable(null).ok, false);
  assert.match(recordable({ ...complete(rows), idx: 39 }).reason, /not complete/);
  assert.match(recordable({ ...complete(rows), modelRevision: SCANNER_MODEL_REVISION - 1 }).reason, /older valuation rules/);
  assert.match(recordable({ ...complete(rows), universeCount: undefined }).reason, /before R16/);
  // A scan resumed after failed lookups retries only those companies: jobs shrink, every company still has a row.
  const resumed = { ...complete(rows), jobs: complete(rows).jobs.slice(0, 3), idx: 3 };
  assert.equal(recordable(resumed).ok, true);
  assert.match(recordable({ ...resumed, rows: rows.slice(1) }).reason, /not complete/);
  const failing = rows.map((r, i) => (i < Math.ceil(40 * MAX_FAILED_SHARE) + 1 ? { ...r, error: 'lookup failed' } : r));
  assert.match(recordable(complete(failing)).reason, /lookups failed/);
});

test('the ledger stores the final call, not a valuation-only gap', () => {
  assert.equal(ledgerRow(row('A')).call, 'Buy');
  assert.equal(ledgerRow(row('B', { call: 'Buy', overallCall: 'Hold' })).call, 'Hold', 'quality-adjusted call wins');
  assert.equal(ledgerRow(row('C', { call: 'No value', overallCall: undefined })).call, 'No call');
  assert.equal(ledgerRow(row('D', { error: 'SEC unavailable' })).call, 'Failed');
  const r = ledgerRow(row('E', { price: Number.NaN, value: null }));
  assert.equal(r.price, null);
  assert.equal(r.value, null);
});

test('the panel renders its protocol and recording controls without a server', () => {
  const html = renderToStaticMarkup(createElement(ForwardTestPanel, { active: false, saved: { all: null, large: complete([row('A')]), small: null }, scanRunning: false }));
  assert.match(html, /Record this month/);
  assert.match(html, /FORWARD_TEST_PROTOCOL/);
  assert.match(html, /data-testid="ledger-record-large"/);
});
