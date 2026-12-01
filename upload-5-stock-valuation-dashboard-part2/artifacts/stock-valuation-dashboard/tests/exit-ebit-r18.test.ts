// R18: the exit multiple is quoted on operating profit (EV / EBIT), as analysts quote it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { proposeAssumptions, type MarketContext, type PeerRow } from '../src/lib/assumptions';
import { shownMultiples } from '../src/components/valuation-summary';
import { impliedExitEvEbit } from '../src/components/cash-flow-valuation-panel';
import PeerComparison from '../src/components/peer-comparison';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const peer = (symbol: string, evRevenue: number | null, operatingMarginPct: number | null): PeerRow =>
  ({ symbol, name: symbol, revenueB: 10, revenueGrowth3yPct: null, operatingMarginPct, evRevenue, beta: null });
const market = (peers: PeerRow[]): MarketContext => ({ symbol: 'TEST', sic: null, sicDescription: null, period: 'CY2025', beta: null, peerSource: 'industry', peers,
  summary: { evRevenue: { p25: 2, median: 3, p75: 4, count: peers.length }, operatingMarginPct: { p25: null, median: null, p75: null, count: 0 }, revenueGrowth3yPct: { p25: null, median: null, p75: null, count: 0 }, beta: { p25: null, median: null, p75: null, count: 0 } },
  segments: null, notes: [] });
const profile = { operatingMarginPct: 20, revenueHistory: [], operatingMarginHistory: [], quarterlyOperatingMarginHistory: [], notes: [] } as never;

test('the exit multiple is proposed on operating profit from profitable peers', () => {
  // EV / EBIT: 2/0.2 = 10, 3/0.2 = 15, 4/0.2 = 20; the loss-maker and the near-zero-profit peer are left out.
  const p = proposeAssumptions(profile, market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20), peer('LOSS', 5, -4), peer('THIN', 6, 3.5)]), 'mature' as never, 4);
  const exit = p.find((x) => x.key === 'exit')!;
  assert.equal(exit.label, 'Exit EV / EBIT');
  assert.equal(exit.value, '15');
  assert.equal(exit.source, 'Peers');
  assert.match(exit.basis, /trades at 20\.0× operating profit today/, 'today: 4× revenue at a 20% margin');
  const fallback = proposeAssumptions(profile, market([peer('A', 2, 20)]), 'mature' as never, 3).find((x) => x.key === 'exit')!;
  assert.equal(fallback.value, '15', 'today’s own EV / EBIT: 3 ÷ 0.20');
  assert.equal(fallback.source, 'Filings');
  assert.equal(proposeAssumptions({ ...(profile as object), operatingMarginPct: -5 } as never, market([]), 'mature' as never, 3).find((x) => x.key === 'exit'), undefined,
    'no peers and no profit today: no multiple is invented');
  assert.equal(proposeAssumptions({ ...(profile as object), operatingMarginPct: 1 } as never, market([]), 'mature' as never, 2).find((x) => x.key === 'exit'), undefined,
    'a depressed 1% margin would make today\'s multiple 200×: not used');
});

test('multiples are shown on operating profit when the final margin is known, and convert exactly', () => {
  const x = { exitMultiple: 3, currentEvRevenue: 4, exitEvEbit: 15, currentEvEbit: 20, exitMarginPct: 20 };
  const s = shownMultiples(x, 2.5);
  assert.equal(s.unit, 'EV / EBIT');
  assert.equal(s.exit, 15);
  near(s.justified, 12.5);
  assert.equal(shownMultiples({ exitMultiple: 3, currentEvRevenue: 4 }, 2.5).unit, 'EV / revenue', 'older callers keep the revenue wording');
  near(impliedExitEvEbit({ impliedExitMultiple: 3, rows: [{ margin: 0.25 }] as never }), 12);
  assert.ok(Number.isNaN(impliedExitEvEbit({ impliedExitMultiple: 3, rows: [{ margin: -0.02 }] as never })), 'no profit: not meaningful');
});

test('the peer table places the exit multiple against peers’ EV / EBIT', () => {
  const html = renderToStaticMarkup(createElement(PeerComparison, { status: 'ready', message: null, market: market([peer('A', 2, 20), peer('B', 3, 20), peer('C', 4, 20)]),
    own: null, exitMultiple: 25, targetMarginPct: 20, onPeersChange: () => {} }));
  assert.match(html, /exit multiple of 25\.0× operating profit is above the peer range of EV \/ EBIT \(12\.5× to 17\.5×/);
});
