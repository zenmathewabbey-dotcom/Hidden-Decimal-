import assert from 'node:assert/strict';
import test from 'node:test';
import type { MetaLabelEntry } from '@workspace/api-client-react';
import { evaluateMetaLabeler } from '../src/lib/meta-labeling';

function makeEntry(id: number, monthIndex: number, stockIndex: number): MetaLabelEntry {
  const date = new Date(Date.UTC(2020, monthIndex, 1));
  const cohort = date.toISOString().slice(0, 7);
  const exit = new Date(Date.UTC(date.getUTCFullYear() + 1, date.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const wins = stockIndex % 2 === 0;
  return {
    id, recordedAt: date.toISOString(), cohort, modelVersion: 'v1', band: 'large', callLabel: 'Buy',
    confidence: wins ? 'High' : 'Low', dataGrade: wins ? 'A' : 'C', price: 100, value: wins ? 150 : 110,
    expectedReturnPct: wins ? 25 : 5, ebitYield: null, roic: null, return12mPct: null, earningsZ: null,
    earningsDaysAgo: null, accountingFlags: null, outcomeStatus: 'scored', outcomeExcessPct: wins ? 12 : -8, outcomeExitDate: exit,
  };
}

test('meta-label challenger waits for a purged, two-class chronological holdout', () => {
  const entries = Array.from({ length: 36 * 4 }, (_, index) => makeEntry(index + 1, Math.floor(index / 4), index % 4));
  entries[0] = { ...entries[0], outcomeStatus: 'manual' };
  entries[1] = { ...entries[1], outcomeStatus: 'unresolved', outcomeExcessPct: null, outcomeExitDate: null };
  entries[2] = { ...entries[2], outcomeStatus: 'pending', outcomeExcessPct: null, outcomeExitDate: null };
  const result = evaluateMetaLabeler(entries, 'v1');
  assert.equal(result.status, 'evaluated');
  if (result.status !== 'evaluated') return;
  assert.ok(result.trainN >= 40);
  assert.ok(result.holdoutN >= 20);
  assert.ok(result.holdoutCohorts >= 2);
  assert.ok(result.selectedN > 0 && result.selectedN < result.holdoutN);
  assert.ok(result.holdoutStart > '2020-01');
  assert.equal(result.manual, 1);
  assert.equal(result.unresolved, 1);
  assert.equal(result.pending, 1);
});

test('only automatically scored large-cap Buy calls from the selected model are eligible', () => {
  const entries = [
    { ...makeEntry(1, 0, 0), band: 'small' },
    { ...makeEntry(2, 0, 1), callLabel: 'Hold' },
    { ...makeEntry(3, 0, 2), modelVersion: 'v2' },
  ];
  const result = evaluateMetaLabeler(entries, 'v1');
  assert.equal(result.status, 'insufficient');
  if (result.status === 'insufficient') assert.equal(result.buyCalls, 0);
});
