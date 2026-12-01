import type { MarketContext, Proposal } from '@/lib/assumptions';
import type { CompanyProfile } from '@workspace/api-client-react';

type Props = {
  proposals: Proposal[];
  profile?: CompanyProfile | null;
  market?: MarketContext | null;
  cik?: string | null;
  current: (p: Proposal) => string;
  onApply: (p: Proposal[]) => void;
  loaded: boolean;
  marketStatus: 'idle' | 'loading' | 'ready' | 'unavailable';
};

const sourceTone: Record<Proposal['source'], string> = {
  Filings: 'bg-[hsl(215_70%_42%/.1)] text-[hsl(215_70%_34%)]',
  'Yahoo Finance (unverified)': 'bg-[hsl(38_80%_50%/.14)] text-[hsl(38_80%_30%)]',
  'Estimated from filings': 'bg-[hsl(38_80%_50%/.14)] text-[hsl(38_80%_30%)]',
  Peers: 'bg-[hsl(172_40%_38%/.12)] text-[hsl(172_40%_26%)]',
  'Price history': 'bg-[hsl(262_40%_50%/.1)] text-[hsl(262_40%_38%)]',
  Market: 'bg-[hsl(38_80%_50%/.14)] text-[hsl(38_80%_30%)]',
  Default: 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
  Consensus: 'bg-[hsl(145_47%_34%/.12)] text-[hsl(145_47%_26%)]',
  'Your forecast': 'bg-[hsl(330_50%_45%/.1)] text-[hsl(330_50%_34%)]',
};

const same = (a: string, b: string) => {
  const x = Number(a);
  const y = Number(b);
  if (a.trim() !== '' && b.trim() !== '' && Number.isFinite(x) && Number.isFinite(y)) return Math.abs(x - y) < 0.05;
  return a.trim() === b.trim();
};
type EvidenceSource = { tag: string; form: string | null; filed: string | null; accession: string | null; unit: string; provider: 'sec' | 'yahoo' };
type EvidenceYear = { fy: number; end: string; sources?: EvidenceSource[] };
const evidenceKey = (key: string) => key === 'growth' ? 'revenue'
  : ['marginNow', 'marginTarget'].includes(key) ? 'margin'
    : ['s2c', 's2cTarget'].includes(key) ? 'reinvestment'
      : key === 'tax' ? 'tax' : key === 'dilution' ? 'dilution' : null;
const historyFor = (profile: CompanyProfile | null | undefined, type: string | null): EvidenceYear[] => {
  if (!profile) return [];
  if (type === 'revenue') return profile.revenueHistory as EvidenceYear[];
  if (type === 'margin') return profile.operatingMarginHistory as EvidenceYear[];
  if (type === 'reinvestment') return profile.operatingHistory as EvidenceYear[];
  if (type === 'tax') return profile.taxHistory as EvidenceYear[];
  if (type === 'dilution') return profile.dilutedShareHistory as EvidenceYear[];
  return [];
};

export default function AssumptionSources({ proposals, profile, market, cik, current, onApply, loaded, marketStatus }: Props) {
  if (!loaded) {
    return <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7">Look up a ticker and the model will propose each input from the company&apos;s filings, price history and peers, with the reason for each.</div>;
  }
  const overrides = proposals.filter((p) => !same(current(p), p.value));
  const filingDerived = proposals.filter((p) =>
    ['Filings', 'Estimated from filings', 'Yahoo Finance (unverified)'].includes(p.source) && evidenceKey(p.key) != null);
  const traceAudit = filingDerived.map((p) => {
    const years = historyFor(profile, evidenceKey(p.key));
    const gaps: string[] = [];
    if (!years.length) gaps.push(`${p.label}: no period-level filing rows are attached.`);
    for (const year of years) {
      if (!year.sources?.length) {
        gaps.push(`${p.label}, FY${year.fy}: source record missing.`);
        continue;
      }
      for (const source of year.sources) {
        if (source.provider === 'yahoo') {
          gaps.push(`${p.label}, FY${year.fy}: Yahoo fallback is unverified.`);
          continue;
        }
        const missing = [
          !source.tag && 'XBRL tag',
          !source.form && 'filing form',
          !source.filed && 'filing date',
          !source.accession && 'accession/link',
          !source.unit && 'native unit',
          !cik && 'company CIK',
        ].filter(Boolean);
        if (missing.length) gaps.push(`${p.label}, FY${year.fy}: missing ${missing.join(', ')}.`);
      }
    }
    return { label: p.label, gaps };
  });
  const traceGaps = traceAudit.flatMap((audit) => audit.gaps);
  const traceCompleteCount = traceAudit.filter((audit) => audit.gaps.length === 0).length;
  const externalProposals = proposals.filter((p) => ['Peers', 'Market', 'Price history', 'Consensus'].includes(p.source));
  const externalAudit = externalProposals.map((p) => {
    const gaps: string[] = [];
    if (p.source === 'Peers') {
      const peers = (market?.peers ?? []).filter((peer) => !peer.weak);
      if (!market || market.peerSource === 'none') gaps.push('Peer source or peer set unavailable.');
      else if (!peers.length) gaps.push('No eligible peer records returned.');
      if (!market?.peerMethod) gaps.push('Peer-selection method is not recorded.');
      if (peers.length) gaps.push('Individual peer provider links and observation dates are not returned by the peer feed.');
    } else if (p.source === 'Market' && p.key === 'erp') {
      if (!market?.erp) gaps.push('Market risk-premium record unavailable.');
      else {
        if (!market.erp.source) gaps.push('Provider name missing.');
        if (!market.erp.asOf) gaps.push('Observation date missing.');
        if (!market.erp.method) gaps.push('Calculation method missing.');
        if (!market.erp.sourceUrl) gaps.push('Provider link missing.');
      }
    } else if (p.source === 'Market' && p.key === 'riskFree') {
      if (!market?.riskFree) gaps.push('Treasury-yield record unavailable.');
      else {
        if (!market.riskFree.source) gaps.push('Provider name missing.');
        if (!market.riskFree.asOf) gaps.push('Observation date missing.');
        if (!market.riskFree.sourceUrl) gaps.push('Provider link missing.');
      }
    } else if (p.source === 'Price history') {
      if (!market?.beta) gaps.push('Price-history beta and sample window unavailable.');
      else {
        if (!market.period) gaps.push('Observation date missing.');
        if (!(market.beta.months > 0)) gaps.push('Return sample window missing.');
        gaps.push('Price-series provider name and source link are not returned.');
      }
    } else if (p.source === 'Consensus') {
      const estimates = market?.estimates;
      if (!estimates?.available) gaps.push(estimates?.reason ?? 'Consensus estimate record unavailable.');
      else {
        if (!estimates.source) gaps.push('Estimate provider name missing.');
        if (!estimates.retrievedAt) gaps.push('Retrieval timestamp missing.');
        if (!estimates.years.length) gaps.push('Fiscal-year estimate rows missing.');
        if (!estimates.years.some((year) => year.analystsRevenue != null)) gaps.push('Analyst coverage count missing.');
        gaps.push('Provider link and point-in-time estimate revision history are not returned.');
      }
    } else if (p.source === 'Market') {
      gaps.push('No structured provider, date, and link record is available for this market input.');
    }
    return { label: p.label, source: p.source, gaps };
  });
  const externalGapCount = externalAudit.reduce((sum, item) => sum + item.gaps.length, 0);
  const externalCompleteCount = externalAudit.filter((item) => item.gaps.length === 0).length;
  return (
    <div>
      <div className="mx-5 mt-3 rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--muted))] px-3 py-3 text-xs leading-5 sm:mx-7" data-testid="input-audit-summary">
        <div className="font-semibold text-[hsl(var(--foreground))]">Filing-derived input trace</div>
        <p className="mt-1">{traceCompleteCount} of {filingDerived.length} filing-derived assumptions have complete period-source metadata. This checks source metadata coverage only; it does not validate whether the assumption is economically correct.</p>
        {traceGaps.length > 0 ? (
          <details className="mt-2">
            <summary className="cursor-pointer font-medium text-[hsl(var(--accent))]">{traceGaps.length} open source-trace gaps</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{traceGaps.map((gap, i) => <li key={`${gap}-${i}`}>{gap}</li>)}</ul>
          </details>
        ) : filingDerived.length > 0 ? <p className="mt-1">No missing filing-source metadata was detected in these inputs.</p> : <p className="mt-1">No filing-derived assumptions are currently available to audit.</p>}
        <p className="mt-2">Defaults and user forecasts remain labeled assumptions; they are not counted as sourced facts.</p>
      </div>
      <div className="mx-5 mt-3 rounded-lg border border-[hsl(var(--card-border))] px-3 py-3 text-xs leading-5 sm:mx-7" data-testid="external-input-audit-summary">
        <div className="font-semibold text-[hsl(var(--foreground))]">Peer, market, price-history, and consensus trace</div>
        {externalProposals.length ? (
          <>
            <p className="mt-1">{externalCompleteCount} of {externalProposals.length} external inputs have all required trace details. {externalGapCount} source or coverage gaps remain; these gaps describe the evidence feed, not whether the valuation is correct.</p>
            <details className="mt-2">
              <summary className="cursor-pointer font-medium text-[hsl(var(--accent))]">Show input-by-input source gaps</summary>
              <ul className="mt-1 space-y-2">
                {externalAudit.map((audit, index) => (
                  <li key={`${audit.label}-${index}`}>
                    <span className="font-semibold">{audit.label} · {audit.source}</span>
                    {audit.gaps.length
                      ? <ul className="list-disc pl-5">{audit.gaps.map((gap, gapIndex) => <li key={`${gap}-${gapIndex}`}>{gap}</li>)}</ul>
                      : <span> · required trace details present</span>}
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : <p className="mt-1">No peer, market, price-history, or consensus proposals are currently in use.</p>}
      </div>
      <div className="overflow-x-auto px-5 py-3 sm:px-7">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left font-data text-[10px] uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
            <tr><th className="py-2 font-normal">Input</th><th className="font-normal">Proposed</th><th className="font-normal">In use</th><th className="font-normal">Source</th><th className="font-normal">Basis</th></tr>
          </thead>
          <tbody>
            {proposals.map((p) => {
              const cur = current(p);
              const match = same(cur, p.value);
              const evidenceType = evidenceKey(p.key);
              const evidence: Array<{
                fy: number; end: string; value?: number; revenueB?: number; ebitB?: number | null;
                dnaB?: number | null; capexB?: number | null; nwcB?: number | null;
                sources?: { tag: string; form: string | null; filed: string | null; accession: string | null; unit: string; provider: 'sec' | 'yahoo' }[];
              }> = evidenceType === 'revenue'
                ? profile?.revenueHistory ?? []
                : evidenceType === 'margin' ? profile?.operatingMarginHistory ?? []
                  : evidenceType === 'reinvestment' ? profile?.operatingHistory ?? []
                    : evidenceType === 'tax' ? profile?.taxHistory ?? []
                      : evidenceType === 'dilution' ? profile?.dilutedShareHistory ?? [] : [];
              const evidenceLabel = evidenceType === 'revenue'
                ? 'annual revenue · USD bn'
                : evidenceType === 'margin' ? 'annual operating margin · %'
                  : evidenceType === 'reinvestment' ? 'annual reinvestment inputs · USD bn'
                    : evidenceType === 'tax' ? 'annual effective tax rate · %' : 'diluted weighted-average shares · billions';
              const datedAt = p.key === 'erp' ? market?.erp?.asOf
                : p.key === 'riskFree' ? market?.riskFree?.asOf
                  : ['beta', 'exit', 'marginTarget'].includes(p.key) ? market?.period : null;
              const eligiblePeers = (market?.peers ?? []).filter((peer) => !peer.weak);
              const peerRows = eligiblePeers.flatMap((peer) => {
                if (p.key === 'exit') {
                  if (peer.evRevenue == null || peer.operatingMarginPct == null || peer.operatingMarginPct <= 0) return [];
                  const evEbit = peer.evRevenue / (peer.operatingMarginPct / 100);
                  return [`${peer.symbol}: EV/revenue ${peer.evRevenue.toFixed(2)}×, EBIT margin ${peer.operatingMarginPct.toFixed(1)}%, derived EV/EBIT ${evEbit.toFixed(1)}×`];
                }
                return peer.operatingMarginPct != null
                  ? [`${peer.symbol}: operating margin ${peer.operatingMarginPct.toFixed(1)}%`]
                  : [];
              });
              const yahooFallback = evidence.some((year) => year.sources?.some((source) => source.provider === 'yahoo'));
              const allEvidenceSourced = evidence.length > 0 && evidence.every((year) => !!year.sources?.length);
              const auditStatus = allEvidenceSourced
                ? yahooFallback ? 'Source rows attached · Yahoo fallback unverified' : 'Period sources attached'
                : p.source === 'Default' || p.source === 'Your forecast' || !match
                  ? 'Assumption or user input'
                  : p.source === 'Peers' || p.source === 'Market' || p.source === 'Price history' || p.source === 'Consensus'
                    ? datedAt ? 'Dated external input; provider link not returned' : 'External input date/link not returned'
                    : 'Source category known; period-level trace incomplete';
              return (
                <tr key={p.key} className="border-t border-[hsl(var(--card-border))] align-top">
                  <td className="py-2 pr-3 font-semibold">{p.label}</td>
                  <td className="pr-3 font-data text-xs">{p.display}</td>
                  <td className="pr-3 font-data text-xs" style={{ color: match ? undefined : 'hsl(38 80% 36%)' }}>{cur === '' ? '—' : cur}{match ? '' : ' · yours'}</td>
                  <td className="pr-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${sourceTone[p.source]}`}>{p.source}</span></td>
                  <td className="py-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                    {p.basis}
                    <div className="mt-2 rounded border border-[hsl(var(--card-border))] px-2 py-1.5 text-[10px] leading-4" data-testid={`assumption-audit-${p.key}`}>
                      <span className="font-semibold text-[hsl(var(--foreground))]">Audit · {auditStatus}</span>
                      <div>Input type: {p.source}{!match ? ' · current value is user-edited' : ''} · unit/value format: {p.display}</div>
                      {datedAt && <div>Observation date: {datedAt}</div>}
                      {p.source === 'Market' && p.key === 'erp' && market?.erp && <div>Provider: {market.erp.source} · method: {market.erp.method}{market.erp.live ? '' : ' · latest published value, not live'}{market.erp.sourceUrl ? <> · <a href={market.erp.sourceUrl} target="_blank" rel="noreferrer" className="text-[hsl(var(--accent))]">source</a></> : ' · link unavailable'}</div>}
                      {p.source === 'Market' && p.key === 'riskFree' && market?.riskFree && <div>Provider: {market.riskFree.source ?? 'not specified'} · 10-year Treasury observation{market.riskFree.sourceUrl ? <> · <a href={market.riskFree.sourceUrl} target="_blank" rel="noreferrer" className="text-[hsl(var(--accent))]">source</a></> : ' · link unavailable'}</div>}
                      {p.source === 'Peers' && <div>Peer set: {market?.peerSource ?? 'not available'} · {eligiblePeers.length} eligible peers · {peerRows.length} rows with the metric used. Provider links are not returned by the peer feed.</div>}
                      {peerRows.length > 0 && p.source === 'Peers' && <div>Peer inputs: {peerRows.join(' · ')}</div>}
                      {p.source === 'Price history' && <div>Price-history beta: {market?.beta ? `${market.beta.months} months; raw ${market.beta.raw.toFixed(2)}, adjusted ${market.beta.adjusted.toFixed(2)}` : 'not returned'}.</div>}
                      {p.source === 'Consensus' && <div>Consensus basis: {p.basis} · source date/coverage must be present in the basis; otherwise not returned.</div>}
                      {p.source === 'Default' && <div>Model assumption, not an observed company fact. Rationale/formula is shown above.</div>}
                      {p.source === 'Your forecast' && <div>User-provided forecast, not an external fact.</div>}
                      {!evidence.length && (p.source === 'Filings' || p.source === 'Estimated from filings' || p.source === 'Yahoo Finance (unverified)') && <div>Per-period source rows are not attached to this input yet; do not treat the source label alone as a complete audit trail.</div>}
                    </div>
                    {evidenceType && (
                      <details className="mt-2 rounded border border-[hsl(var(--card-border))] px-2 py-1.5" data-testid={`assumption-evidence-${p.key}`}>
                        <summary className="cursor-pointer font-medium text-[hsl(var(--accent))]">
                          {evidence.length ? `Trace ${evidence.length} annual inputs · ${evidenceLabel}` : 'No period-level input trace returned'}
                        </summary>
                        <div className="mt-2 space-y-2">
                          {evidence.map((year) => (
                            <div key={`${year.fy}-${year.end}`} className="border-t border-[hsl(var(--card-border))] pt-1.5">
                              <div className="font-data text-[10px] text-[hsl(var(--foreground))]">
                                FY{year.fy} · period end {year.end} · {evidenceType === 'revenue'
                                  ? `$${year.value?.toFixed(2) ?? '—'}bn revenue`
                                  : evidenceType === 'margin' ? `${year.value?.toFixed(2) ?? '—'}% margin`
                                    : evidenceType === 'reinvestment' ? `Revenue $${year.revenueB?.toFixed(2) ?? '—'}bn · EBIT $${year.ebitB?.toFixed(2) ?? '—'}bn · D&A $${year.dnaB?.toFixed(2) ?? '—'}bn · Capex $${year.capexB?.toFixed(2) ?? '—'}bn · NWC $${year.nwcB?.toFixed(2) ?? '—'}bn`
                                      : evidenceType === 'tax' ? `${year.value?.toFixed(2) ?? '—'}% tax`
                                        : `${year.value?.toFixed(3) ?? '—'}bn diluted shares`}
                              </div>
                              {(year.sources ?? []).map((source, index) => {
                                const accessionPath = source.accession?.replaceAll('-', '');
                                const cikPath = cik?.replace(/^0+/, '');
                                const filingUrl = source.provider === 'sec' && accessionPath && cikPath
                                  ? `https://www.sec.gov/Archives/edgar/data/${cikPath}/${accessionPath}/${source.accession}-index.htm`
                                  : null;
                                return (
                                  <div key={`${source.tag}-${index}`} className="font-data text-[10px]">
                                    {source.provider === 'yahoo' ? 'Unverified Yahoo fallback' : 'SEC filing'}
                                    {' · '}
                                    {filingUrl ? <a href={filingUrl} target="_blank" rel="noreferrer" className="text-[hsl(var(--accent))]">{source.form} filed {source.filed}</a> : source.form ? `${source.form} filed ${source.filed ?? 'date unavailable'}` : 'filing date unavailable'}
                                    {' · tag '}
                                    <code>{source.tag}</code>
                                    {' · raw unit '}
                                    {source.unit}
                                  </div>
                                );
                              })}
                              {!(year.sources?.length) && <div className="font-data text-[10px]">Period-level source metadata unavailable.</div>}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[hsl(var(--card-border))] px-5 py-3 text-xs text-[hsl(var(--muted-foreground))] sm:px-7">
        <span>
          {overrides.length ? `${overrides.length} input${overrides.length === 1 ? ' differs' : 's differ'} from the proposal.` : 'All inputs match the proposal.'}
          {marketStatus === 'loading' ? ' Loading peers and price history…' : marketStatus === 'unavailable' ? ' Peer and price-history inputs unavailable.' : ''}
        </span>
        {overrides.length > 0 && (
          <button type="button" data-report-exclude onClick={() => onApply(proposals)} className="rounded-md border border-[hsl(var(--card-border))] px-3 py-1.5 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--accent))] hover:border-[hsl(var(--accent))]">Use proposed values</button>
        )}
      </div>
    </div>
  );
}
