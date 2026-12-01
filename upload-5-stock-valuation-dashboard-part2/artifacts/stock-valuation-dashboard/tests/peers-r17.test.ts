// R17: better peers — hand-picked lists saved per company, and forward (next-twelve-month consensus) multiples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ntmFromEstimates, peerMultipleValues, footballFieldRows, normalizePeerList, loadPeers, savePeers, quantileSorted, type Ntm } from '../src/lib/comps';
import PeerComparison from '../src/components/peer-comparison';
import type { EstimatesResult } from '../src/lib/forecasts';
import type { MarketContext, PeerRow } from '../src/lib/assumptions';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const est = (years: [string, number | null, number | null, number | null][]): EstimatesResult => ({ available: true, source: 'test', retrievedAt: '2026-10-21T00:00:00Z',
  years: years.map(([d, rev, ebit, n]) => ({ fiscalYearEnd: d, revenueB: rev, revenueLowB: null, revenueHighB: null, ebitB: ebit, ebitdaB: null, netIncomeB: null, eps: null, analystsRevenue: n, analystsEps: null })) });

test('next twelve months blends the two nearest fiscal years by time left in the first', () => {
  const e = est([['2025-12-31', 90, 9, 20], ['2026-12-31', 100, 10, 20], ['2027-12-31', 120, 15, 18]]);
  const n = ntmFromEstimates(e, '2026-10-01')!;
  const w = (Date.parse('2026-12-31') - Date.parse('2026-10-01')) / (365.25 * 86400000);
  assert.equal(n.fy1End, '2026-12-31');
  near(n.weightFy1, w);
  near(n.revenueB, w * 100 + (1 - w) * 120);
  near(n.ebitB!, w * 10 + (1 - w) * 15);
  // A fiscal year that has only just started is used on its own.
  assert.equal(ntmFromEstimates(e, '2026-12-31')!.revenueB, 120);
  assert.equal(ntmFromEstimates(est([['2026-12-31', 100, 10, 20]]), '2026-01-01')!.revenueB, 100);
});

test('next twelve months is withheld when consensus does not cover it', () => {
  assert.equal(ntmFromEstimates(est([['2026-12-31', 100, 10, 20]]), '2026-10-01'), null, 'second year missing');
  assert.equal(ntmFromEstimates(est([['2026-12-31', 100, 10, 1], ['2027-12-31', 110, 11, 1]]), '2026-10-01'), null, 'one analyst');
  assert.equal(ntmFromEstimates(est([['2026-12-31', 100, 10, 20], ['2028-12-31', 110, 11, 20]]), '2026-10-01'), null, 'a gap between years');
  assert.equal(ntmFromEstimates({ available: false, reason: 'No key' }, '2026-10-01'), null);
  assert.equal(ntmFromEstimates(est([['2026-12-31', 100, null, 20], ['2027-12-31', 110, 11, 20]]), '2026-10-01')!.ebitB, null, 'EBIT needs both years');
});

const peer = (symbol: string, evRevenue: number | null, operatingMarginPct: number | null, revenueB = 10): PeerRow =>
  ({ symbol, name: symbol, revenueB, revenueGrowth3yPct: null, operatingMarginPct, evRevenue, beta: null });
const market = (peers: PeerRow[], peerSource: MarketContext['peerSource'] = 'industry'): MarketContext => ({ symbol: 'TEST', sic: null, sicDescription: null, period: 'CY2025', beta: null, peerSource, peers,
  summary: { evRevenue: { p25: null, median: null, p75: null, count: 0 }, operatingMarginPct: { p25: null, median: null, p75: null, count: 0 }, revenueGrowth3yPct: { p25: null, median: null, p75: null, count: 0 }, beta: { p25: null, median: null, p75: null, count: 0 } },
  segments: null, notes: [] });
const ntm = (revenueB: number, ebitB: number | null): Ntm => ({ revenueB, ebitB, fy1End: '2026-12-31', weightFy1: 0.25 });

test('forward multiples: peer EV over peer consensus, applied to this company’s consensus', () => {
  // Peer EV = EV/revenue × revenue: 20, 30, 40, 60. NTM EBIT 2 for each → 10×, 15×, 20×, 30×.
  const m = market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20), peer('D', 6, 20), peer('E', 5, 20)]);
  const forward = { own: ntm(120, 18), peers: { A: ntm(12, 2), B: ntm(12, 2), C: ntm(12, 2), D: ntm(12, 2), E: null } };
  const x = { market: m, revenueB: 100, operatingMarginPct: 15, cashB: 10, debtB: 30, otherClaimsB: 5, sharesB: 5, forward };
  const r = peerMultipleValues(x);
  const f = r.methods.find((k) => k.key === 'evEbitFwd')!;
  assert.equal(f.peers, 4, 'a peer without consensus is left out');
  near(f.multiple.median, 17.5);
  near(f.value.median, (17.5 * 18 + 10 - 30 - 5) / 5);
  near(f.multiple.p25, quantileSorted([10, 15, 20, 30], 0.25));
  const fr = r.methods.find((k) => k.key === 'evRevenueFwd')!;
  near(fr.multiple.median, quantileSorted([20 / 12, 30 / 12, 40 / 12, 60 / 12], 0.5));
  near(fr.value.median, (fr.multiple.median * 120 + 10 - 30 - 5) / 5);
  assert.ok(r.methods.some((k) => k.key === 'evEbit'), 'trailing multiples stay');
  assert.ok(r.notes.some((n) => /next-twelve-month consensus for this company and 4 peers/.test(n)));
  const rows = footballFieldRows({ low: 40, base: 55, high: 70 }, r.methods);
  assert.deepEqual(rows.map((x) => x.key), ['dcf', 'evEbit', 'evRevenue', 'evEbitFwd', 'evRevenueFwd']);
});

test('forward multiples are withheld rather than guessed', () => {
  const m = market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20)]);
  const base = { market: m, revenueB: 100, operatingMarginPct: 15, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 };
  const none = peerMultipleValues({ ...base, forward: { own: null, peers: { A: ntm(12, 2), B: ntm(12, 2), C: ntm(12, 2) } } });
  assert.ok(!none.methods.some((k) => k.key.endsWith('Fwd')));
  assert.ok(none.notes.some((n) => /need consensus for this company/.test(n)));
  const thin = peerMultipleValues({ ...base, forward: { own: ntm(120, 18), peers: { A: ntm(12, 2), B: ntm(12, 2) } } });
  assert.ok(!thin.methods.some((k) => k.key.endsWith('Fwd')), 'fewer than three peers with consensus');
  const lossOwn = peerMultipleValues({ ...base, forward: { own: ntm(120, -3), peers: { A: ntm(12, 2), B: ntm(12, 2), C: ntm(12, 2) } } });
  assert.ok(!lossOwn.methods.some((k) => k.key === 'evEbitFwd') && lossOwn.methods.some((k) => k.key === 'evRevenueFwd'));
  assert.equal(peerMultipleValues(base).methods.filter((k) => k.key.endsWith('Fwd')).length, 0, 'no forward data, no forward rows');
});

test('peer lists are cleaned and saved per company', () => {
  assert.equal(normalizePeerList(' bkng, expe;abnb  BKNG test $$ ', 'TEST'), 'BKNG, EXPE, ABNB');
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  savePeers('abnb', 'bkng expe');
  assert.equal(loadPeers('ABNB'), 'BKNG, EXPE');
  assert.equal(loadPeers('XYZ'), '');
  savePeers('ABNB', '');
  assert.equal(loadPeers('ABNB'), '');
  delete (globalThis as { localStorage?: unknown }).localStorage;
  assert.equal(loadPeers('ABNB'), '', 'blocked storage is not an error');
});

test('the peer table shows forward EV / EBIT and says where a saved list applies', () => {
  const m = market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20)], 'manual');
  const props = { status: 'ready' as const, message: null, market: m, own: { symbol: 'TEST', revenueB: 100, growthPct: 5, marginPct: 15, evRevenue: 3, beta: 1 }, exitMultiple: 3, targetMarginPct: 18, onPeersChange: () => {} };
  const html = renderToStaticMarkup(createElement(PeerComparison, { ...props, savedPeers: 'A, B, C', forward: { own: ntm(110, 15), peers: { A: ntm(12, 2), B: ntm(12, 4), C: null } } }));
  assert.match(html, /EV \/ NTM EBIT/);
  assert.match(html, /10\.0×/, 'peer A: 20 / 2');
  assert.match(html, /20\.0×/, 'this company: 3 × 100 / 15');
  assert.match(html, /Saved for TEST/);
  assert.match(html, /value="A, B, C"/);
  const past = renderToStaticMarkup(createElement(PeerComparison, { ...props, pastDate: true }));
  assert.match(past, /not saved/);
  assert.doesNotMatch(past, /NTM EBIT/);
  const empty = renderToStaticMarkup(createElement(PeerComparison, { ...props, market: market([], 'manual') }));
  assert.match(empty, /No usable peers/);
});
