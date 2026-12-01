// R17: the analyst review of a model Buy, and the review track in the forward test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReviewLedgerBody, LedgerRowInput } from '../../../lib/api-zod/src/ledger';
import ReviewPanel, { emptyReview, existingReview, reviewBody, reviewGaps, reviewRelevant, type ModelCall, type ReviewContext, type ReviewInfo } from '../src/components/review-panel';
import { bandName, ledgerRow, sourceCounts } from '../src/components/forward-test-panel';
import type { ScanRow } from '../src/components/scanner-panel';

const recorded: ModelCall = { id: 41, cohort: '2026-11', band: 'large', recordedAt: '2026-11-03T15:00:00.000Z', call: 'Buy', modelVersion: '2026.10.22-r17', price: 48, value: 70, buyBelow: 56, reviewable: true };
const ctx: ReviewContext = { symbol: 'ACME', name: 'Acme Corp', price: 50, modelCall: recorded };
const done = { ...emptyReview, thesis: 'Margins recover as price increases stick.', priceImplies: 'Price assumes 12% margins for ever.', keyRisk: 'Customers push back on price.',
  filingsChecked: true, warningsReviewed: true, reviewer: ' ZA ' };
const info: ReviewInfo = { symbol: 'ACME', reviewWindowDays: 45, modelCall: recorded, reviews: [] };

test('a review cannot be sent until every question is answered and both checks are ticked', () => {
  assert.deepEqual(reviewGaps(done, ctx), []);
  assert.equal(reviewGaps(emptyReview, ctx).length, 5);
  assert.ok(reviewGaps({ ...done, thesis: 'Too cheap.' }, ctx).some((g) => /Thesis/.test(g)));
  assert.ok(reviewGaps({ ...done, keyRisk: 'x'.repeat(1501) }, ctx).some((g) => /Key risk/.test(g)), 'over-long answers are caught before the server refuses them');
});

test('only a Buy from the latest recorded scan can be reviewed, never an edited page', () => {
  assert.ok(reviewGaps(done, { ...ctx, modelCall: null }).some((g) => /recorded scan/.test(g)));
  assert.ok(reviewGaps(done, { ...ctx, modelCall: { ...recorded, call: 'Hold', reviewable: false } }).some((g) => /recorded scan/.test(g)));
  const month = new Date().toISOString().slice(0, 7);
  assert.equal(reviewRelevant(info, month), true);
  assert.equal(reviewRelevant({ ...info, modelCall: { ...recorded, reviewable: false } }, month), false);
  assert.equal(reviewRelevant({ ...info, modelCall: null, reviews: [{ id: 2, recordedAt: `${month}-02T00:00:00Z`, cohort: month, call: 'Hold', price: 50, value: 70, modelVersion: 'x', detail: {} }] }, month), true);
  assert.equal(reviewRelevant(null, month), false);
  // A call reviewed last month stays closed: the panel shows that review, not a new form.
  const old = { id: 3, recordedAt: '2026-10-26T00:00:00Z', cohort: '2026-10', call: 'Hold', price: 49, value: 70, modelVersion: 'x', detail: { modelCallId: 41, decision: 'Reject' } };
  const closed: ReviewInfo = { ...info, modelCall: { ...recorded, reviewed: true, reviewable: false }, reviews: [old] };
  assert.equal(existingReview(closed, month), old);
  const html = renderToStaticMarkup(createElement(ReviewPanel, { context: { ...ctx, modelCall: closed.modelCall }, info: closed, unavailable: null, pageCall: 'Buy', impliedNote: null, warnings: [], onRecorded: () => {} }));
  assert.match(html, /Reviewed 2026-10-26: Buy rejected/);
  assert.doesNotMatch(html, /Confirm the Buy/);
});

test('the request matches what the server accepts; the model call is referenced, not restated', () => {
  const body = reviewBody(done, ctx, 'Reject');
  assert.equal(ReviewLedgerBody.safeParse(body).success, true);
  assert.equal(body.modelCallId, 41);
  assert.equal(body.reviewer, 'ZA');
  assert.equal(body.decision, 'Reject');
  assert.equal(ReviewLedgerBody.safeParse(reviewBody({ ...done, warningsReviewed: false }, ctx, 'Confirm')).success, false);
  assert.equal(ReviewLedgerBody.safeParse(reviewBody(done, { ...ctx, modelCall: null }, 'Confirm')).success, false, 'no recorded call, no review');
});

test('the review form shows the recorded model call and what is still missing', () => {
  const props = { context: ctx, info, unavailable: null, pageCall: 'Buy', impliedNote: 'e.g. 30%', warnings: ['Shares changed sharply', 'Old filing', 'Third'], onRecorded: () => {} };
  const html = renderToStaticMarkup(createElement(ReviewPanel, props));
  assert.match(html, /called ACME a <span class="font-semibold">Buy<\/span> in the large scan recorded 2026-11-03, at \$48\.00/);
  assert.match(html, /Today&#x27;s price is \$50\.00/);
  assert.match(html, /Confirm the Buy/);
  assert.match(html, /data warnings on this page \(3: Shares changed sharply · Old filing …\)/);
  const hold = { ...recorded, call: 'Hold', reviewable: false };
  const notRecorded = renderToStaticMarkup(createElement(ReviewPanel, { ...props, info: { ...info, modelCall: hold }, context: { ...ctx, modelCall: hold } }));
  assert.match(notRecorded, /only for Buys in a recorded scan/);
  assert.match(notRecorded, /latest recorded call is Hold/);
  assert.doesNotMatch(notRecorded, /Confirm the Buy/);
  assert.match(renderToStaticMarkup(createElement(ReviewPanel, { ...props, info: null, unavailable: 'needs a database' })), /needs a database/);
});

const row = (forecastSource: string, peerSource: string, error: string | null = null): ScanRow => ({ ticker: 'X', name: 'X', businessType: '', floatB: 1, price: 1, value: 2, gap: 1, buyBelow: 1.6,
  call: 'Buy', overallCall: 'Buy', lean: null, confidence: null, dataGrade: 'A', error, forecastSource, peerSource });

test('the forward test names the review track and shows where each scan call got its inputs', () => {
  assert.equal(bandName('review'), 'Your reviews');
  assert.equal(bandName('large'), 'Large cap');
  const r = ledgerRow({ ...row('Consensus', 'Your peers'), ticker: 'ACME' });
  assert.equal(r.peerSource, 'Your peers');
  assert.equal(LedgerRowInput.parse(r).peerSource, 'Your peers');
  assert.equal(sourceCounts([row('Consensus', 'Industry'), row('Consensus', 'Industry'), row('History', 'Your peers'), row('History', 'Industry', 'failed')]),
    'Years 1–3: Consensus 2 · History 1 | Peers: Industry 2 · Your peers 1');
});
