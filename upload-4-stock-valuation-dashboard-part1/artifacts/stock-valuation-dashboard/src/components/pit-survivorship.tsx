import type { BacktestRow } from '@/components/backtest-panel';
import { DEPARTURE_LABEL, survivorshipRows, worstCaseBound, type PitReport } from '@/lib/pit-backtest';

// R21: what the free price data cannot see in a point-in-time backtest, and the worst it could do to the Buys.

const f1 = (v: number | null) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}`);
const companies = (n: number) => `${n} compan${n === 1 ? 'y' : 'ies'}`;

/** `rows` are the run's rows at the holding period scored (the same rows the scorecard uses). */
export default function PitSurvivorship({ report, rows, horizon }: { report: PitReport; rows: BacktestRow[]; horizon: number }) {
  const fullUniverse = !!report.fullUniverse;
  const table = survivorshipRows(report, rows);
  const t = table.reduce((a, r) => ({ sample: a.sample + r.sample, valued: a.valued + r.valued, notValued: a.notValued + r.notValued, acquired: a.acquired + r.acquired, bankruptcy: a.bankruptcy + r.bankruptcy, other: a.other + r.other }),
    { sample: 0, valued: 0, notValued: 0, acquired: 0, bankruptcy: 0, other: 0 });
  const gone = t.acquired + t.bankruptcy + t.other;
  const b = worstCaseBound(report, rows, horizon);
  const gaps = report.universes.flatMap((u) => u.members.filter((m) => m.status === 'gone').map((m) => ({ date: u.date, m })));
  const listedBankrupt = report.universes.flatMap((u) => u.members.filter((m) => m.status === 'listed' && m.bankruptcy).map((m) => ({ date: u.date, m })));
  const unchecked = report.universes.reduce((a, u) => a + u.members.filter((m) => m.indexUnavailable).length, 0);
  const left = report.universes.reduce((a, u) => a + (u.stoppedBefore?.length ?? 0), 0);
  return (
    <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] px-4 py-3" data-testid="pit-survivorship">
      <div className="text-sm font-semibold">Survivorship check (companies as of each date, from SEC data)</div>
      <p className="mt-1 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
        {fullUniverse
          ? 'This scan includes the full selected point-in-time band by last reported public float (measured 10 to 24 months earlier), including companies that later left the market. Those without a price history are counted and classified from SEC filings, not silently removed.'
          : 'Each start date uses a fixed random sample of the companies that were in the band on that date by their last reported public float (measured 10 to 24 months earlier), including companies that no longer exist. The free price source has no prices for companies that are no longer listed, so they are counted and classified from their SEC filings instead of being valued.'}
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[680px] font-data text-[11px] tabular-nums">
          <thead className="text-[hsl(var(--muted-foreground))]">
            <tr className="text-right"><th className="py-1 text-left font-normal">Start date</th><th className="text-left font-normal">Band</th><th className="font-normal">In band</th><th className="font-normal">{fullUniverse ? 'Included' : 'Sample'}</th><th className="font-normal">Valued</th><th className="font-normal">Listed, not valued</th><th className="font-normal">Gone: acquired or merged</th><th className="font-normal">Gone: bankruptcy</th><th className="font-normal">Gone: other</th></tr>
          </thead>
          <tbody>
            {table.map((r) => (
              <tr key={r.date} className="border-t border-[hsl(var(--card-border))] text-right">
                <td className="py-1 text-left">{r.date}</td><td className="text-left">{r.band}</td><td>{r.universe}</td><td>{r.sample}</td><td>{r.valued}</td><td>{r.notValued}</td><td>{r.acquired}</td><td>{r.bankruptcy}</td><td>{r.other}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 space-y-1 text-xs leading-5">
        <p>
          <span className="font-semibold">{t.sample ? `${Math.round((gone / t.sample) * 100)}%` : '—'} of the {fullUniverse ? 'included companies' : 'sampled companies'} are no longer listed</span> ({t.acquired} acquired or merged, {t.bankruptcy} bankrupt, {t.other} other), and {companies(t.notValued)} still listed {t.notValued === 1 ? 'was' : 'were'} not valued (no price on the start date, a data error, or not run yet). A backtest of today&apos;s companies would have left all of them out without saying so.
          {listedBankrupt.length > 0 && <> {companies(listedBankrupt.length)} still listed today filed for bankruptcy within five years of a start date; those not valued count in the worst case below.</>}
        </p>
        <p data-testid="pit-bound">
          {b.buys === 0
            ? 'No Buys with a finished result yet, so the worst case cannot be computed.'
             : <>Worst case at {horizon} years: if every one of the {companies(b.bankruptInHorizon)} in the {fullUniverse ? 'scan' : 'sample'} that went bankrupt within {horizon} years without a finished result{b.listedNotValued ? ` (${b.listedNotValued} of them still listed but not valued)` : ''} had been a Buy and lost everything, the Buys&apos; result would be <span className="font-semibold">{f1(b.worstExcess)} pts a year</span> against the S&amp;P 500, instead of {f1(b.meanExcess)} pts ({b.buys} Buys with a finished result, averaged by start date as in the scorecard).{b.unknownMarket ? ` ${companies(b.unknownMarket)} left out: the S&P 500's result for ${b.unknownMarket === 1 ? 'its' : 'their'} start date is not finished.` : ''}</>}
        </p>
        <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
          Not measured: companies acquired or merged usually end with shareholders paid in cash or new shares (Google&apos;s shareholders, for example, received Alphabet shares when Google reorganized under a new SEC registrant number in 2015), but those results are not known here, and neither are the &quot;other&quot; group&apos;s (going private, moving market, or no clear filing). A paid price source with delisted companies would close the gap.
          {left > 0 && ` ${companies(left)} in the sample had already left before the start date (stopped reporting, bankrupt or taken over) and ${left === 1 ? 'was' : 'were'} left out.`}
          {unchecked > 0 && ` For ${companies(unchecked)} still listed, the SEC filing index could not be loaded, so later bankruptcies were not checked.`}
        </p>
      </div>
      {(gaps.length > 0 || listedBankrupt.length > 0) && (
        <details className="mt-2 text-[11px] leading-5">
          <summary className="cursor-pointer font-semibold">Companies no longer listed ({gaps.length}){listedBankrupt.length ? ` and listed companies that filed for bankruptcy (${listedBankrupt.length})` : ''}</summary>
          <ul className="mt-1 space-y-0.5">
            {gaps.map(({ date, m }) => <li key={`${date}${m.cik}`}>{date} · {m.name} (CIK {Number(m.cik)}, float ${m.floatB.toFixed(1)}bn) · {DEPARTURE_LABEL[m.departure?.kind ?? 'other']}: {m.departure?.evidence ?? '—'}</li>)}
            {listedBankrupt.map(({ date, m }) => <li key={`b${date}${m.cik}`}>{date} · {m.name} ({m.ticker}) · still listed; {m.bankruptcy!.evidence}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
