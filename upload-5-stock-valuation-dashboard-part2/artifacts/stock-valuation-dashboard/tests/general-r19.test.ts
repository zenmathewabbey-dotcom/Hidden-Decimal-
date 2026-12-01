// R19: four changes prompted by an Alphabet report, written and tested as rules for every company. No rule takes a
// ticker, a name or an industry; each reads the company's own filings, so it fires or not depending on the numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractProfile } from '../../api-server/src/lib/stock-valuation/profile';
import { modelPeers, operatingReinvestment, operatingReinvestmentHistory, proposeAssumptions, readAcquisitions, salesToCapitalTarget, type MarketContext, type PeerRow } from '../src/lib/assumptions';
import { peerMultipleValues } from '../src/lib/comps';
import { moatLink, roicRecord, terminalCases } from '../src/lib/valuation-engine';

const load = (t: string) => extractProfile(JSON.parse(readFileSync(`../api-server/tests/fixtures/${t}-facts.json`, 'utf8')), null);
/** A full profile from real filings with a synthetic operating record, so only the record differs between cases. */
const withRecord = (r: { operatingHistory: Row[] }, extra: Record<string, unknown> = {}) => ({ ...load('XOM'), ...r, acquisitionsHistory: [], ...extra }) as never;

test('Yahoo-sourced assumption proposals are not labeled as SEC filings', () => {
  const profile = { ...load('XOM'), notes: ['Yahoo Finance annual history is used because SEC data was unavailable.'] };
  const proposals = proposeAssumptions(profile, null, 'mature', 8);
  assert.equal(proposals.find((item) => item.key === 'growth')?.source, 'Yahoo Finance (unverified)');
  assert.equal(proposals.find((item) => item.key === 'tax')?.source, 'Yahoo Finance (unverified)');
});

test('incomplete Yahoo acquisition coverage cannot be treated as zero reinvestment', () => {
  const profile = {
    ...company([], 0),
    notes: ['Yahoo acquisition data do not cover every year in the latest reinvestment window; sales-to-capital is withheld.'],
  };
  assert.equal(operatingReinvestment(profile), null);
});

type Row = { fy: number; end: string; revenueB: number; ebitB: number | null; dnaB: number | null; capexB: number | null; nwcB: number | null };
/** Eight years growing 10% a year. Capital spending is depreciation plus `normal` × revenue added, except in the
 *  `heavy` years, where it is depreciation plus `heavyRate` × revenue added. */
function company(heavy: number[], heavyRate: number, normal = 0.25): { operatingHistory: Row[]; acquisitionsHistory: [] } {
  const rows: Row[] = [];
  let rev = 100;
  for (let fy = 2018; fy <= 2025; fy += 1) {
    const prev = rev;
    if (fy > 2018) rev = Math.round(rev * 1.1 * 100) / 100;
    const added = rev - prev;
    const dna = 0.05 * rev;
    rows.push({ fy, end: `${fy}-12-31`, revenueB: rev, ebitB: 0.3 * rev, dnaB: dna, capexB: dna + (heavy.includes(fy) ? heavyRate : normal) * added, nwcB: 0 });
  }
  return { operatingHistory: rows, acquisitionsHistory: [] };
}

test('capital needs start at the latest three years and move to the company’s own median', () => {
  // A heavy investment period at the end of the record (the Alphabet case): the latest window needs far more capital
  // per dollar of revenue than the company's history, so the forecast moves back toward the median.
  const heavy = company([2024, 2025], 2);
  const windows = operatingReinvestmentHistory(heavy);
  assert.deepEqual(windows.map((w) => w.toFY), [2021, 2022, 2023, 2024, 2025], 'every rolling window, oldest first');
  const latest = operatingReinvestment(heavy)!;
  assert.equal(latest.toFY, 2025);
  assert.equal(windows.at(-1)!.salesToCapital, latest.salesToCapital);
  const target = salesToCapitalTarget(latest.salesToCapital, windows.map((w) => w.salesToCapital))!;
  assert.ok(target > latest.salesToCapital, `${target} vs ${latest.salesToCapital}`);
  const p = proposeAssumptions(withRecord(heavy), null, 'growth' as never, 8);
  assert.ok(Math.abs(Number(p.find((x) => x.key === 's2c')!.value) - latest.salesToCapital) < 0.005, 'the forecast starts at the latest window');
  const t = p.find((x) => x.key === 's2cTarget')!;
  assert.equal(Number(t.value), target);
  assert.match(t.basis, /Median of 5 rolling three-year windows/);
  assert.match(t.basis, /heavy investment period/);

  // The same rule the other way: a light latest period moves toward the (heavier) median, so the forecast is not
  // flattered by a few cheap years.
  const light = company([2018, 2019, 2020, 2021, 2022], 2);
  const pl = proposeAssumptions(withRecord(light), null, 'growth' as never, 8);
  const tl = pl.find((x) => x.key === 's2cTarget')!;
  assert.ok(Number(tl.value) < Number(pl.find((x) => x.key === 's2c')!.value));
  assert.match(tl.basis, /light investment period/);

  // A steady record needs no target, and a short one cannot set one.
  assert.equal(proposeAssumptions(withRecord(company([], 0)), null, 'growth' as never, 8).find((x) => x.key === 's2cTarget'), undefined);
  const short = { operatingHistory: heavy.operatingHistory.slice(-6), acquisitionsHistory: [] };
  assert.equal(operatingReinvestmentHistory(short).length, 3);
  assert.equal(proposeAssumptions(withRecord(short), null, 'growth' as never, 8).find((x) => x.key === 's2cTarget'), undefined, 'fewer than four windows');
});

// A guard rather than a proof: it fails if someone later makes the proposals read the company's name or CIK.
test('the rules depend on the numbers, not on who the company is', () => {
  const p = company([2024, 2025], 2);
  const a = proposeAssumptions(withRecord(p, { name: 'Alphabet Inc.', cik: '1652044' }), null, 'growth' as never, 8);
  const b = proposeAssumptions(withRecord(p, { name: 'Any Other Co.', cik: '1' }), null, 'growth' as never, 8);
  assert.deepEqual(a, b);
  const roic = [{ fy: 2021, value: 30 }, { fy: 2022, value: 28 }, { fy: 2023, value: 31 }];
  assert.deepEqual(moatLink(30, 9, 5, true, { recordMedianRocPct: roicRecord(roic).medianPct, recordYears: 3 }), moatLink(30, 9, 5, true, { recordMedianRocPct: 30, recordYears: 3 }));
});

test('across real filings each rule fires only where the company’s numbers call for it', () => {
  const wacc = 9;
  const premium = (t: string) => {
    const r = roicRecord(load(t).roicHistory);
    return moatLink(30, wacc, 5, true, { recordMedianRocPct: r.medianPct, recordYears: r.years });
  };
  // Apple: the record kept is 2016–2018 and 2024 (years on non-positive invested capital, after heavy buybacks, are
  // left out by the filings extraction; 2024 is 1,959% on a tiny base and the median ignores it). A high return on
  // capital: the most the record can add, 10 pts.
  const aapl = roicRecord(load('AAPL').roicHistory);
  assert.ok(aapl.years >= 3 && aapl.medianPct! > 25 && aapl.medianPct! < 40, JSON.stringify(aapl));
  assert.equal(premium('AAPL').spreadPts, 10);
  assert.equal(premium('AAPL').rating, 'From the record');
  // Exxon: ten years whose median is just above the cost of capital: a small premium.
  const xom = premium('XOM');
  assert.ok(xom.spreadPts > 0 && xom.spreadPts <= 1, `${xom.spreadPts}`);
  // Bed Bath & Beyond (failed) and Realty Income (a REIT on its own model): no premium.
  assert.equal(premium('BBBY').spreadPts, 0);
  assert.equal(premium('BBBY').rating, 'Not assessed');
  assert.equal(premium('O').spreadPts, 0);
  // JPMorgan: no operating return-on-capital record (banks use their own model): no premium.
  assert.equal(roicRecord(load('JPM').roicHistory).years, 0);

  // Capital needs: Apple grew with no net reinvestment in every window (the 10× ceiling), so there is nothing to move
  // toward; the rule leaves it alone.
  const ap = load('AAPL');
  assert.ok(operatingReinvestmentHistory(ap as never).length >= 4);
  assert.equal(proposeAssumptions(ap as never, null, 'mature' as never, 8).find((x) => x.key === 's2cTarget'), undefined);
});

test('the bear case cuts the excess return but not below the base case’s cost of capital', () => {
  for (const [roc, w] of [[9.2, 9.2], [12, 9.2], [19.2, 9.2], [30, 8]]) {
    const c = terminalCases(4, roc, w);
    assert.ok(c.bear.roc >= w - 1e-9 && c.bear.roc <= roc, `${roc}/${w}: ${c.bear.roc}`);
  }
  // A base case already below the cost of capital keeps the 4-point cut.
  assert.equal(terminalCases(4, 7, 9).bear.roc, 3);
});

test('the bear-case floor survives rounding noise in the cost of capital', () => {
  assert.equal(terminalCases(4, 7.3, 7.300000000000001).bear.roc, 7.3);
  assert.equal(terminalCases(4, 9.16, 9.2).bear.roc, 9.16, 'within 0.05 pt: treated as earning its cost of capital');
});

test('scoring some moat factors moves the premium toward the score; it never wipes out the record', () => {
  const b = { recordMedianRocPct: 40, recordYears: 10 };
  const none = moatLink(90, 9, 5, true, b);
  assert.equal(none.spreadPts, 10);
  assert.equal(none.recordBasis, 'premium');
  const one = moatLink(90, 9, 5, false, b, 1);
  const all = moatLink(90, 9, 5, false, b, 7);
  assert.equal(all.spreadPts, 8.5, 'all seven factors: the score alone, (90 − 30) ÷ 70 × 10, to the half point');
  assert.ok(one.spreadPts >= all.spreadPts && one.spreadPts <= none.spreadPts, `${one.spreadPts}`);
  assert.equal(moatLink(20, 9, 5, false, b, 7).spreadPts, 0, 'a full assessment of no moat replaces the record');
  // Without a record the score is scaled by the factors scored, as before R19.
  assert.equal(moatLink(100, 9, 5, false, {}, 1).spreadPts, Math.round((10 / 7) * 2) / 2);
  // Why the record gives nothing, so the page can say so.
  assert.equal(moatLink(30, 9, 5, true, {}).recordBasis, 'none');
  assert.equal(moatLink(30, 9, 5, true, { recordMedianRocPct: 40, recordYears: 2 }).recordBasis, 'short');
  assert.equal(moatLink(30, 9, 5, true, { recordMedianRocPct: 8, recordYears: 5 }).recordBasis, 'below');
  assert.equal(moatLink(30, 9, 5, true, { recordMedianRocPct: 9.3, recordYears: 5 }).recordBasis, 'small');
});

const peer = (symbol: string, evRevenue: number, operatingMarginPct: number, beta: number, weak = false): PeerRow =>
  ({ symbol, name: symbol, revenueB: 10, revenueGrowth3yPct: null, operatingMarginPct, evRevenue, beta, ...(weak ? { weak: true } : {}) });
const empty = { p25: null, median: null, p75: null, count: 0 };
const market = (peers: PeerRow[], summaryBeta: number | null): MarketContext => ({ symbol: 'TEST', sic: null, sicDescription: null, period: 'CY2025',
  beta: { raw: 0.9, adjusted: 0.93, months: 60 }, peerSource: 'industry', peers,
  summary: { evRevenue: empty, operatingMarginPct: empty, revenueGrowth3yPct: empty, beta: summaryBeta == null ? empty : { p25: summaryBeta, median: summaryBeta, p75: summaryBeta, count: 3 } },
  segments: null, notes: [] });

test('weak peer matches are shown for reference only: no input, median or multiple comes from them', () => {
  const weak = [peer('W1', 6, 30, 1.7, true), peer('W2', 7, 30, 1.6, true), peer('W3', 8, 30, 1.8, true)];
  assert.deepEqual(modelPeers(market(weak, null)), []);
  // The server leaves weak peers out of the medians, so the summary is empty and the company's own beta is used.
  const profile = { operatingMarginPct: 25, revenueHistory: [], operatingMarginHistory: [], quarterlyOperatingMarginHistory: [], notes: [] } as never;
  const p = proposeAssumptions(profile, market(weak, null), 'mature' as never, 6);
  assert.equal(p.find((x) => x.key === 'beta')?.source, 'Price history');
  assert.equal(p.find((x) => x.key === 'beta')?.value, '0.93');
  assert.notEqual(p.find((x) => x.key === 'exit')?.source, 'Peers', 'the exit multiple is not taken from weak matches');
  const comps = peerMultipleValues({ market: market(weak, null), revenueB: 100, operatingMarginPct: 25, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 } as never);
  assert.equal(comps.methods.length, 0);
  assert.match(comps.notes.join(' '), /Only weak peer matches/);
  // The same peers, not weak, are used.
  const strong = weak.map((x) => ({ ...x, weak: undefined }));
  const ps = proposeAssumptions(profile, market(strong, 1.7), 'mature' as never, 6);
  assert.equal(ps.find((x) => x.key === 'exit')?.source, 'Peers');
  assert.equal(ps.find((x) => x.key === 'beta')?.source, 'Peers');
  assert.ok(peerMultipleValues({ market: market(strong, 1.7), revenueB: 100, operatingMarginPct: 25, cashB: 0, debtB: 0, otherClaimsB: 0, sharesB: 1 } as never).methods.length > 0);
});

test('the acquisitions check reads the last three fiscal years, not the last three entries', () => {
  const profile = {
    revenueHistory: [2019, 2020, 2021, 2022, 2023, 2024, 2025].map((fy) => ({ fy, end: `${fy}-12-31`, value: 100 })),
    acquisitionsHistory: [{ fy: 2018, end: '2018-12-31', value: 30 }, { fy: 2019, end: '2019-12-31', value: 30 }, { fy: 2025, end: '2025-12-31', value: 6 }],
    acquisitionsPctRevenue3y: 5,
  } as never;
  const a = readAcquisitions(profile)!;
  assert.equal(a.avgPerYearB, 2, '$6bn over 2023–2025');
});
