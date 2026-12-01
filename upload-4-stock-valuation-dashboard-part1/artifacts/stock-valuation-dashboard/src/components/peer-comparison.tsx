import { useState } from 'react';
import { modelPeers, type MarketContext } from '@/lib/assumptions';
import type { Ntm } from '@/lib/comps';

type Own = { symbol: string; revenueB: number; growthPct: number | null; marginPct: number | null; evRevenue: number; beta: number | null };
type Props = {
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  message: string | null;
  market: MarketContext | null;
  own: Own | null;
  /** R18: the exit multiple on operating profit (EV / EBIT). */
  exitMultiple: number;
  targetMarginPct: number;
  onPeersChange: (tickers: string) => void;
  /** R17: the peer list in use (saved for this company when valued today). */
  savedPeers?: string;
  pastDate?: boolean;
  /** R17: next-twelve-month consensus, for forward EV / EBIT. */
  forward?: { own: Ntm | null; peers: Record<string, Ntm | null> } | null;
};

const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));

function position(value: number, r: { p25: number | null; median: number | null; p75: number | null }) {
  if (r.p25 === null || r.p75 === null || !Number.isFinite(value)) return null;
  if (value > r.p75) return 'above the peer range';
  if (value < r.p25) return 'below the peer range';
  return 'within the peer range';
}

function peerDifference(value: number | null | undefined, median: number | null, suffix: string) {
  if (value == null || median == null || !Number.isFinite(value) || !Number.isFinite(median)) return 'Not enough comparable data';
  const difference = value - median;
  const sign = difference > 0 ? '+' : '';
  return `${fmt(value)} vs ${fmt(median)} peer median (${sign}${fmt(difference)}${suffix ? ` ${suffix}` : ''})`;
}

export default function PeerComparison({ status, message, market, own, exitMultiple, targetMarginPct, onPeersChange, savedPeers = '', pastDate = false, forward = null }: Props) {
  const [input, setInput] = useState(savedPeers);
  const [showAll, setShowAll] = useState(false);
  if (status === 'idle') return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Look up a ticker to compare it with companies in the same industry.</div>;
  if (status === 'unavailable') return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">{message ?? 'Peer data needs the app server. It is not available in this preview.'}</div>;
  if (status === 'loading' || !market) return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Finding peers and loading their filings and prices…</div>;

  const s = market.summary;
  const scored = market.peers.some((p) => p.score != null);
  const excluded = market.excluded ?? [];
  const comparablePeers = modelPeers(market);
  const comparableCount = comparablePeers.length;
  const overlapScores = comparablePeers.flatMap((peer) => peer.similarityPct == null ? [] : [peer.similarityPct]).sort((a, b) => a - b);
  const overlapMiddle = Math.floor(overlapScores.length / 2);
  const medianOverlap = overlapScores.length
    ? overlapScores.length % 2
      ? overlapScores[overlapMiddle]
      : (overlapScores[overlapMiddle - 1] + overlapScores[overlapMiddle]) / 2
    : null;
  const sampleAssessment = comparableCount < 3
    ? 'Too few eligible peers for a peer valuation range.'
    : comparableCount < 5
      ? 'Thin sample: the app can show a range from 3 peers, but one company can move it substantially.'
      : 'More observations help, but sample size alone does not make companies comparable.';
  // R18: the exit multiple is on operating profit, so it is placed against the peers' EV / EBIT (profitable peers).
  const peerEvEbit = (() => {
    const xs = modelPeers(market).filter((p) => p.evRevenue != null && p.evRevenue > 0 && p.operatingMarginPct != null && p.operatingMarginPct >= 3)
      .map((p) => p.evRevenue! / (p.operatingMarginPct! / 100)).filter((m) => m <= 100).sort((a, b) => a - b);
    if (xs.length < 3) return { p25: null, median: null, p75: null };
    const q = (f: number) => { const i = (xs.length - 1) * f; const lo = Math.floor(i); return xs[lo] + (xs[Math.ceil(i)] - xs[lo]) * (i - lo); };
    return { p25: q(0.25), median: q(0.5), p75: q(0.75) };
  })();
  const exitPos = position(exitMultiple, peerEvEbit);
  const marginPos = position(targetMarginPct, s.operatingMarginPct);
  // Forward EV / EBIT: enterprise value as shown (latest filing, today's price) over next-twelve-month consensus EBIT.
  const fwdOf = (evRevenue: number | null, revenueB: number, n: Ntm | null | undefined) =>
    n && n.ebitB != null && n.ebitB > 0 && evRevenue != null && evRevenue > 0 && revenueB > 0 ? (evRevenue * revenueB) / n.ebitB : null;
  const showFwd = !!forward && market.peers.some((p) => fwdOf(p.evRevenue, p.revenueB, forward.peers[p.symbol.toUpperCase()]) != null);
  const ownFwd = showFwd && own ? fwdOf(own.evRevenue, own.revenueB, forward!.own) : null;
  return (
    <div>
      <div className="flex flex-col gap-3 border-b border-[hsl(var(--card-border))] px-5 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-7">
        <div className="text-sm leading-6">
          <span className="font-semibold">{market.peerSource === 'manual' ? 'Peers you chose' : market.peerSource === 'industry' ? `Industry: ${market.sicDescription ?? market.sic}` : 'No peers found'}</span>
          <span className="text-[hsl(var(--muted-foreground))]"> · {market.peers.length} companies · {market.period}{market.peerSource === 'industry' ? (market.peers.some((p) => p.score != null) ? ', best match first' : ', closest in size first') : ''}</span>
          {market.peerMethod && <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">{market.peerMethod}</p>}
          {market.peerSource === 'manual' && <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="peers-saved">{pastDate
            ? 'Past-date valuation: this list is not saved, and saved lists are not used, because peers picked today would bring later knowledge into the past.'
            : `Saved for ${market.symbol} in this browser: used every time it is valued today, scans included, and recorded with each forward-test call.`}</p>}
        </div>
        <form className="flex gap-2" data-report-exclude onSubmit={(e) => { e.preventDefault(); onPeersChange(input); }}>
          <input id="peer-tickers" className="field-input h-9 w-56 py-0 uppercase" placeholder="Peer tickers, e.g. BKNG, EXPE" value={input} onChange={(e) => setInput(e.target.value)} aria-label="Peer tickers" />
          <button type="submit" className="h-9 rounded-md border border-[hsl(var(--card-border))] px-3 text-sm font-semibold">{input.trim() ? 'Use these' : 'Use industry'}</button>
        </form>
      </div>
      {market.peers.length === 0 ? (
        <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7" data-testid="peers-none">
          No usable peers. Enter tickers to pick your own.{market.notes.map((n, i) => <span key={i} className="block text-xs">{n}</span>)}
        </div>
      ) : (<>
      <section className="mx-5 mt-3 rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/0.28)] px-4 py-3 sm:mx-7" aria-labelledby="peer-confidence-heading" data-testid="peer-confidence">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="peer-confidence-heading" className="section-label">How strong is this comparison?</h3>
          <span className="text-[10px] font-semibold text-[hsl(var(--muted-foreground))]" data-testid="peer-confidence-count">{comparableCount} eligible peers</span>
        </div>
        <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="peer-confidence-sample">{sampleAssessment}</p>
        <div className="mt-2 grid gap-2 text-xs leading-5 sm:grid-cols-2">
          <p data-testid="peer-confidence-overlap">
            <span className="font-semibold text-[hsl(var(--foreground))]">Business overlap:</span>{' '}
            {medianOverlap == null
              ? 'Text-overlap scores are unavailable.'
              : `Median annual-report text overlap is ${fmt(medianOverlap, 0)}% across ${overlapScores.length} peers.`}{' '}
            Text overlap is a clue, not proof of similar economics.
          </p>
          <div data-testid="peer-confidence-differences">
            <span className="font-semibold text-[hsl(var(--foreground))]">Differences from peer medians:</span>
            <ul className="mt-0.5 space-y-0.5 text-[hsl(var(--muted-foreground))]">
              <li>Revenue growth (company estimate vs peer 3-year CAGR): {peerDifference(own?.growthPct ?? null, s.revenueGrowth3yPct.median, 'pp')}</li>
              <li>Operating margin (company current vs peer latest annual): {peerDifference(own?.marginPct ?? null, s.operatingMarginPct.median, 'pp')}</li>
              <li>Beta (share-price movement): {peerDifference(own?.beta ?? null, s.beta.median, '')}</li>
            </ul>
          </div>
        </div>
        <p className="mt-2 border-t border-[hsl(var(--card-border))] pt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
          Growth, profitability, and risk can explain different multiples. Beta is only a rough stock-price risk proxy; this summary does not capture every business risk or reinvestment economics. It does not adjust the cash-flow valuation or investment call.
        </p>
      </section>
      <div className="overflow-x-auto px-5 py-3 sm:px-7">
        <table className="w-full min-w-[860px] font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]">
            <tr className="text-right"><th className="py-1.5 text-left font-normal">Company</th><th className="font-normal">Revenue $bn</th><th className="font-normal">Growth, 3 yr</th><th className="font-normal">Op. margin</th><th className="font-normal">EV / revenue</th>{showFwd && <th className="font-normal">EV / NTM EBIT</th>}<th className="font-normal">Beta</th>{scored && <><th className="font-normal">Match</th><th className="pl-3 text-left font-normal">Business overlap</th></>}</tr>
          </thead>
          <tbody>
            {own && (
              <tr className="border-t border-[hsl(var(--card-border))] bg-[hsl(var(--accent)/.06)] text-right font-semibold">
                <td className="py-1.5 text-left font-sans">{own.symbol} (this company)</td><td>{fmt(own.revenueB)}</td><td>{own.growthPct === null ? '—' : `${fmt(own.growthPct)}%`}</td><td>{own.marginPct === null ? '—' : `${fmt(own.marginPct)}%`}</td><td>{fmt(own.evRevenue)}×</td>{showFwd && <td>{ownFwd == null ? '—' : `${fmt(ownFwd)}×`}</td>}<td>{fmt(own.beta, 2)}</td>{scored && <><td /><td /></>}
              </tr>
            )}
            {market.peers.map((p) => (
              <tr key={p.symbol} className="border-t border-[hsl(var(--card-border))] text-right">
                <td className="py-1.5 text-left font-sans"><span className="font-semibold">{p.symbol}</span> <span className="text-[hsl(var(--muted-foreground))]">{p.name}</span>{p.weak && <span title="Shown for reference only: not used for any input, median or multiple" className="ml-1 rounded bg-[hsl(var(--muted))] px-1 text-[10px] text-[hsl(var(--muted-foreground))]">weak match</span>}{p.industry && <div className="text-[10px] leading-3 text-[hsl(var(--muted-foreground))]">{p.industry}</div>}</td>
                <td>{fmt(p.revenueB)}</td><td>{p.revenueGrowth3yPct === null ? '—' : `${fmt(p.revenueGrowth3yPct)}%`}</td><td>{p.operatingMarginPct === null ? '—' : `${fmt(p.operatingMarginPct)}%`}</td><td>{p.evRevenue === null ? '—' : `${fmt(p.evRevenue)}×`}</td>{showFwd && <td>{(() => { const f = fwdOf(p.evRevenue, p.revenueB, forward!.peers[p.symbol.toUpperCase()]); return f == null ? '—' : `${fmt(f)}×`; })()}</td>}<td>{fmt(p.beta, 2)}</td>
                {scored && <><td>{p.score ?? '—'}</td><td className="max-w-[260px] pl-3 text-left font-sans text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{p.similarityPct == null ? 'Description unavailable' : <><span className="font-data text-[hsl(var(--foreground))]">{p.similarityPct}%</span>{p.sharedTerms?.length ? ` · ${p.sharedTerms.join(', ')}` : ''}</>}</td></>}
              </tr>
            ))}
            <tr className="border-t-2 border-[hsl(var(--card-border))] text-right font-semibold">
              <td className="py-1.5 text-left font-sans">{market.peers.filter((p) => !p.weak).length >= 3 ? 'Peer median (middle half)' : 'Peer median unavailable (<3 comparable companies)'}</td>
              <td />
              <td>{fmt(s.revenueGrowth3yPct.median)}% <span className="font-normal text-[hsl(var(--muted-foreground))]">({fmt(s.revenueGrowth3yPct.p25)}–{fmt(s.revenueGrowth3yPct.p75)})</span></td>
              <td>{fmt(s.operatingMarginPct.median)}% <span className="font-normal text-[hsl(var(--muted-foreground))]">({fmt(s.operatingMarginPct.p25)}–{fmt(s.operatingMarginPct.p75)})</span></td>
              <td>{fmt(s.evRevenue.median)}× <span className="font-normal text-[hsl(var(--muted-foreground))]">({fmt(s.evRevenue.p25)}–{fmt(s.evRevenue.p75)})</span></td>
              {showFwd && <td />}
              <td>{s.beta.count >= 3 ? fmt(s.beta.median, 2) : '—'}</td>{scored && <><td /><td /></>}
            </tr>
          </tbody>
        </table>
      </div>
      <ul className="space-y-1.5 border-t border-[hsl(var(--card-border))] px-5 py-3 text-sm leading-5 sm:px-7">
        {exitPos && <li>Your exit multiple of {fmt(exitMultiple)}× operating profit is {exitPos} of EV / EBIT ({fmt(peerEvEbit.p25)}× to {fmt(peerEvEbit.p75)}×, profitable peers).</li>}
        {marginPos && <li>Your target operating margin of {fmt(targetMarginPct)}% is {marginPos} ({fmt(s.operatingMarginPct.p25)}% to {fmt(s.operatingMarginPct.p75)}%).</li>}
        {market.notes.map((n, i) => <li key={i} className="text-xs text-[hsl(var(--muted-foreground))]">{n}</li>)}
        {s.beta.count < 3 && <li className="text-xs text-[hsl(var(--muted-foreground))]">Peer beta omitted: only {s.beta.count} usable observations; at least 3 are required. The valuation uses the company’s own adjusted beta when available.</li>}
        {showFwd && <li className="text-xs text-[hsl(var(--muted-foreground))]">EV / NTM EBIT: enterprise value as shown over consensus operating profit for the next twelve months (blended from the two nearest fiscal years), the forward multiple institutions compare on.</li>}
      </ul>
      </>)}
      {excluded.length > 0 && (
        <div className="border-t border-[hsl(var(--card-border))] px-5 py-3 sm:px-7" data-testid="peer-excluded">
          <div className="section-label">Considered and left out ({excluded.length})</div>
          <ul className="mt-1.5 grid gap-x-6 gap-y-0.5 text-[11px] leading-4 sm:grid-cols-2">
            {(showAll ? excluded : excluded.slice(0, 12)).map((x) => (
              <li key={x.symbol}><span className="font-data font-semibold">{x.symbol}</span>{x.name ? <span className="text-[hsl(var(--muted-foreground))]"> {x.name}</span> : null}<span className="text-[hsl(var(--muted-foreground))}">{x.score != null ? ` · match ${x.score}${x.similarityPct != null ? `, ${x.similarityPct}% text overlap` : ''}` : ''} · {x.reason}</span></li>
            ))}
          </ul>
          {excluded.length > 12 && <button type="button" data-report-exclude className="mt-1.5 text-[11px] font-semibold text-[hsl(var(--accent))]" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${excluded.length}`}</button>}
        </div>
      )}
    </div>
  );
}
