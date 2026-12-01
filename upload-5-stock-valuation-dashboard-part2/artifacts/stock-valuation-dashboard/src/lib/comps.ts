// R16: trading comparables, the cross-check every institutional valuation carries next to its DCF.
// Peer multiples are applied to this company's own figures and bridged to value per share with the same cash, debt
// and other claims as the cash-flow model. They are shown beside the DCF; they never set the value or the call.

import { modelPeers, type MarketContext } from '@/lib/assumptions';
import type { EstimatesResult } from '@/lib/forecasts';

export type CompsMethod = {
  key: 'evEbit' | 'evRevenue' | 'evEbitFwd' | 'evRevenueFwd';
  label: string;
  /** Peer multiple at the 25th percentile, median and 75th percentile. */
  multiple: { p25: number; median: number; p75: number };
  /** Value per share implied by those multiples. */
  value: { p25: number; median: number; p75: number };
  peers: number;
};

export type CompsInput = {
  market: MarketContext | null;
  revenueB: number;
  operatingMarginPct: number;
  cashB: number;
  debtB: number;
  otherClaimsB: number;
  sharesB: number;
  /** R17: consensus for the next twelve months, this company's and each peer's (by ticker). Optional. */
  forward?: { own: Ntm | null; peers: Record<string, Ntm | null> } | null;
};

/** Consensus for the next twelve months, $bn: the two nearest fiscal years blended by time (calendarised, so
 *  companies with different year ends compare like for like). */
export type Ntm = { revenueB: number; ebitB: number | null; fy1End: string; weightFy1: number };

const DAY = 86400000;
/** Next-twelve-month revenue and EBIT from consensus, as of a date. Null when consensus is unavailable, thin, or does
 *  not cover the twelve months. Pure. */
export function ntmFromEstimates(est: EstimatesResult | null | undefined, today: string, minAnalysts = 2): Ntm | null {
  if (!est || !est.available) return null;
  const t = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  const ys = [...est.years].filter((y) => Number.isFinite(Date.parse(`${y.fiscalYearEnd}T00:00:00Z`))).sort((a, b) => a.fiscalYearEnd.localeCompare(b.fiscalYearEnd));
  const i = ys.findIndex((y) => Date.parse(`${y.fiscalYearEnd}T00:00:00Z`) > t);
  if (i < 0) return null;
  const fy1 = ys[i], fy2 = ys[i + 1];
  if (!(fy1.revenueB != null && fy1.revenueB > 0)) return null;
  const covered = (y: { analystsRevenue: number | null }) => y.analystsRevenue != null && y.analystsRevenue >= minAnalysts;
  if (!covered(fy1)) return null;
  const w = Math.min(1, Math.max(0, (Date.parse(`${fy1.fiscalYearEnd}T00:00:00Z`) - t) / (365.25 * DAY)));
  // Within about a week and a half of the fiscal year's start, the year itself is the next twelve months.
  if (w >= 0.97) return { revenueB: fy1.revenueB, ebitB: fy1.ebitB, fy1End: fy1.fiscalYearEnd, weightFy1: 1 };
  const gap = fy2 ? (Date.parse(`${fy2.fiscalYearEnd}T00:00:00Z`) - Date.parse(`${fy1.fiscalYearEnd}T00:00:00Z`)) / DAY : Number.NaN;
  if (!fy2 || !(fy2.revenueB != null && fy2.revenueB > 0) || !(gap >= 300 && gap <= 430) || !covered(fy2)) return null;
  const blend = (a: number, b: number) => w * a + (1 - w) * b;
  return {
    revenueB: blend(fy1.revenueB, fy2.revenueB),
    ebitB: fy1.ebitB != null && fy2.ebitB != null ? blend(fy1.ebitB, fy2.ebitB) : null,
    fy1End: fy1.fiscalYearEnd, weightFy1: w,
  };
}

/** Minimum peers with a usable multiple before a range is shown (matches the server's peer-summary rule). */
export const MIN_PEERS = 3;
/** EV/EBIT above this is treated as near-zero profit, not a valuation signal. */
const MAX_EV_EBIT = 100;

/** Linear-interpolated quantile of a sorted array. Pure. */
export function quantileSorted(sorted: number[], q: number): number {
  if (!sorted.length) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const finitePositive = (x: number | null | undefined): x is number => x != null && Number.isFinite(x) && x > 0;

/** Peer multiples and the per-share values they imply for this company. Pure. */
export function peerMultipleValues(x: CompsInput): { methods: CompsMethod[]; notes: string[] } {
  const notes: string[] = [];
  const methods: CompsMethod[] = [];
  const bridgeOk = [x.cashB, x.debtB, x.otherClaimsB].every(Number.isFinite) && finitePositive(x.sharesB);
  const peers = modelPeers(x.market);
  if (!x.market || !peers.length) return { methods, notes: [x.market?.peers.length ? 'Only weak peer matches were found; they are shown in Peers for reference and not used for multiples. Choose peers by hand to use them.' : 'No peer group is available for this company.'] };
  if (!bridgeOk) return { methods, notes: ['Cash, debt, other claims and shares are needed to turn peer multiples into a value per share.'] };
  const perShare = (ev: number) => (ev + x.cashB - x.debtB - x.otherClaimsB) / x.sharesB;
  const build = (key: CompsMethod['key'], label: string, multiples: number[], metric: number) => {
    const sorted = multiples.filter((m) => Number.isFinite(m) && m > 0).sort((a, b) => a - b);
    if (sorted.length < MIN_PEERS) {
      notes.push(`${label}: fewer than ${MIN_PEERS} peers have a usable multiple.`);
      return;
    }
    const m = { p25: quantileSorted(sorted, 0.25), median: quantileSorted(sorted, 0.5), p75: quantileSorted(sorted, 0.75) };
    methods.push({ key, label, multiple: m, peers: sorted.length,
      value: { p25: perShare(m.p25 * metric), median: perShare(m.median * metric), p75: perShare(m.p75 * metric) } });
  };

  const ebit = x.revenueB * (x.operatingMarginPct / 100);
  if (finitePositive(ebit)) {
    const evEbit = peers
      .filter((p) => finitePositive(p.evRevenue) && finitePositive(p.operatingMarginPct))
      .map((p) => p.evRevenue! / (p.operatingMarginPct! / 100))
      .filter((m) => m <= MAX_EV_EBIT);
    build('evEbit', 'Peer EV / operating profit (EBIT)', evEbit, ebit);
  } else {
    notes.push('EV / operating profit is not meaningful: this company has no operating profit today.');
  }
  if (finitePositive(x.revenueB)) {
    build('evRevenue', 'Peer EV / revenue', peers.map((p) => p.evRevenue ?? Number.NaN), x.revenueB);
  }
  if (methods.length) notes.push('Peer figures use each peer’s latest annual filing and today’s price; this company uses trailing twelve months. Multiples are unweighted quartiles of the peer group shown in Peers.');

  // R17: forward multiples. Both sides use consensus for the next twelve months, so adjusted (non-GAAP) EBIT
  // definitions apply to this company and its peers alike. Peer enterprise value is the one shown in Peers.
  if (x.forward) {
    const own = x.forward.own;
    if (!own) {
      notes.push('Forward multiples need consensus for this company; none is available.');
    } else {
      const fwd = peers.map((p) => ({ ev: finitePositive(p.evRevenue) && finitePositive(p.revenueB) ? p.evRevenue! * p.revenueB : Number.NaN, n: x.forward!.peers[p.symbol.toUpperCase()] ?? null }))
        .filter((p) => Number.isFinite(p.ev) && p.n != null);
      const before = methods.length;
      if (finitePositive(own.ebitB)) {
        build('evEbitFwd', 'Peer EV / next-12-month EBIT (consensus)', fwd.filter((p) => finitePositive(p.n!.ebitB)).map((p) => p.ev / p.n!.ebitB!).filter((m) => m <= MAX_EV_EBIT), own.ebitB);
      }
      build('evRevenueFwd', 'Peer EV / next-12-month revenue (consensus)', fwd.map((p) => p.ev / p.n!.revenueB), own.revenueB);
      if (methods.length > before) notes.push(`Forward multiples: next-twelve-month consensus for this company and ${fwd.length} peers, blended from the two nearest fiscal years. Consensus EBIT is often adjusted (non-GAAP); it is used on both sides, so the comparison is like for like.`);
    }
  }
  return { methods, notes };
}

export type FieldRow = { key: string; label: string; low: number; mid: number; high: number; detail: string };

/** Rows for the football-field chart, skipping any that cannot be drawn. Pure. */
export function footballFieldRows(dcf: { low: number; base: number; high: number }, comps: CompsMethod[]): FieldRow[] {
  const rows: FieldRow[] = [];
  const ok = (...v: number[]) => v.every((n) => Number.isFinite(n));
  if (ok(dcf.low, dcf.base, dcf.high)) {
    rows.push({ key: 'dcf', label: 'Cash-flow model (bear to bull)', low: Math.min(dcf.low, dcf.high), mid: dcf.base, high: Math.max(dcf.low, dcf.high), detail: 'The method that sets the value and the call' });
  }
  for (const c of comps) {
    if (ok(c.value.p25, c.value.median, c.value.p75)) {
      rows.push({ key: c.key, label: c.label, low: c.value.p25, mid: c.value.median, high: c.value.p75,
        detail: `${c.multiple.p25.toFixed(1)}× to ${c.multiple.p75.toFixed(1)}× (median ${c.multiple.median.toFixed(1)}×), ${c.peers} peers` });
    }
  }
  return rows;
}

// R17: hand-picked peers, saved per company in this browser. They are used whenever that company is valued today,
// including in scans, and the forward test records whether a call used them. Past-date valuations keep the
// industry peers, because a list picked today would bring later knowledge into the past.
const PEERS_KEY = 'evl-peers-v1';
const TICKER = /^[A-Z0-9.-]{1,10}$/;

/** Clean ticker list: upper case, valid tickers only, no duplicates, not the company itself, at most 20. Pure. */
export function normalizePeerList(text: string, self?: string | null): string {
  const out = new Set<string>();
  for (const t of text.split(/[\s,;]+/)) {
    const u = t.trim().toUpperCase();
    if (TICKER.test(u) && u !== (self ?? '').toUpperCase()) out.add(u);
  }
  return [...out].slice(0, 20).join(', ');
}
export function loadPeers(symbol: string | null): string {
  if (!symbol) return '';
  try {
    const all = JSON.parse(localStorage.getItem(PEERS_KEY) ?? '{}') as Record<string, unknown>;
    const v = all[symbol.toUpperCase()];
    return typeof v === 'string' ? normalizePeerList(v, symbol) : '';
  } catch { return ''; }
}
export function savePeers(symbol: string, list: string) {
  try {
    const all = JSON.parse(localStorage.getItem(PEERS_KEY) ?? '{}') as Record<string, string>;
    const clean = normalizePeerList(list, symbol);
    if (clean) all[symbol.toUpperCase()] = clean; else delete all[symbol.toUpperCase()];
    localStorage.setItem(PEERS_KEY, JSON.stringify(all));
  } catch { /* storage blocked: the list applies only while the page is open */ }
}
