import { useCallback, useEffect, useState } from 'react';
import { customFetch } from '@workspace/api-client-react';
import { MODEL_VERSION } from '@/lib/model-version';
import { SCANNER_MODEL_REVISION, withCoverageRatings, type ScanBand, type ScanRow, type ScanState } from '@/components/scanner-panel';

// R16 forward test: record every call from a completed monthly scan before its outcome exists, then score each call a
// year later against the S&P 500. This is the only evidence of stock-picking skill the app can produce; it takes time.

type Cohort = { cohort: string; band: string; modelVersion: string; recordedAt: string; counts: Record<string, number>; total: number };
type Status = { guard: 'installed' | 'unavailable'; chain: { ok: boolean; checked: number; brokenAt: number | null; reason: string | null }; horizonDays: number; benchmark: string; cohorts: Cohort[] };
type Split = { flagged: number | null; flaggedN: number; other: number | null; otherN: number };
type Splits = { falling: Split; badNews: Split; accounting: Split };
type CohortResult = { cohort: string; band: string; modelVersion: string; matured: boolean; scored: number; unresolved: number; pending: number; buys: number; sells: number;
  buyExcess: number | null; sellExcess: number | null; universeExcess: number | null; buyMinusSell: number | null; buyMinusUniverse: number | null; rankCorrelation: number | null;
  randomP?: number | null; benchmarkExcess?: number | null; buyMinusBenchmark?: number | null };
/** R20: secondary tests, reported beside the verdict and never part of the pass rule. */
export type Secondary = { cohorts: number; randomP: number | null; informationRatio: number | null; longestLosingRun: number | null; worst: number | null;
  meanBenchmarkExcess: number | null; meanBuyMinusBenchmark: number | null; benchmarkCohorts: number; splits: Splits | null };
type Verdict = { band: string; modelVersion: string; cohortsRecorded: number; cohortsMatured: number; meanBuyExcess: number | null; positiveShare: number | null; tBuyExcess: number | null;
  meanBuyMinusUniverse: number | null; tBuyMinusUniverse: number | null; meanRankCorrelation: number | null; unresolvedBuyShare: number; verdict: string; secondary?: Secondary | null };
type Unresolved = { ledgerId: number; symbol: string; name: string; cohort: string; call: string; entryDate: string | null; note: string | null };
type Results = { asOf: string; cohorts: CohortResult[]; verdicts: Verdict[]; unresolved: Unresolved[] };

const BAND_LABEL: Record<ScanBand, string> = { all: 'All U.S. market', large: 'Large cap', small: 'Small cap' };
/** R17: analyst reviews of model Buys are recorded under their own band and reported as a separate track. */
export const REVIEW_BAND = 'review';
export const bandName = (b: string) => (b === REVIEW_BAND ? 'Your reviews' : BAND_LABEL[b as ScanBand] ?? b);
const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${fmt(v, d)}`);
const errorText = (e: unknown) => (e as { data?: { error?: string } })?.data?.error ?? (e instanceof Error ? e.message : 'The server did not respond.');
const clip = (s: string | null | undefined, n: number) => (s == null ? null : s.slice(0, n));

/** Share of failed lookups above which a scan is not recorded (resume the scan to retry them first). */
export const MAX_FAILED_SHARE = 0.05;

/** Whether a saved scan can be recorded, and why not. Pure. */
export function recordable(s: ScanState | null): { ok: boolean; reason: string } {
  if (!s || !s.jobs.length) return { ok: false, reason: 'No saved scan for this band.' };
  if (s.modelRevision !== SCANNER_MODEL_REVISION) return { ok: false, reason: 'The saved scan used older valuation rules; scan again.' };
  if (!s.universeCount) return { ok: false, reason: 'This scan was started before R16; scan again.' };
  if (s.running || s.idx < s.jobs.length || s.rows.length !== s.universeCount || !s.finishedAt) return { ok: false, reason: 'The scan is not complete; resume it first.' };
  const failed = s.rows.filter((r) => r.error).length;
  if (failed / s.rows.length > MAX_FAILED_SHARE) return { ok: false, reason: `${failed} lookups failed; use "Retry failed + resume" on the Scanner before recording.` };
  return { ok: true, reason: '' };
}

/** How many calls in a scan used each forecast source and each kind of peer group. Pure. */
export function sourceCounts(rows: ScanRow[]): string {
  const count = (key: 'forecastSource' | 'peerSource') => {
    const c: Record<string, number> = {};
    for (const r of rows) if (!r.error && r[key]) c[r[key] as string] = (c[r[key] as string] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ');
  };
  const f = count('forecastSource'), p = count('peerSource');
  return [f && `Years 1–3: ${f}`, p && `Peers: ${p}`].filter(Boolean).join(' | ');
}

const splitText = (label: string, s: Split, flaggedName: string) => (s.flaggedN + s.otherN === 0 ? null
  : `${label}: ${flaggedName} ${signed(s.flagged)} pts (${s.flaggedN}) vs the rest ${signed(s.other)} pts (${s.otherN})`);

/** R20: the secondary tests as lines of text, or nothing before any cohort has matured with the data. Pure. */
export function secondaryLines(x: Secondary | null | undefined): string[] {
  if (!x || !x.cohorts) return [];
  const p = x.randomP;
  return [
    `Random picks: ${p == null ? '—' : p < 0.001 ? 'fewer than 1 in 1,000' : `${fmt(p * 100, 1)}% of`} random lists of the same size from the same scans did at least as well as the Buys (${x.cohorts} months, 10,000 draws each).`,
    `Buy list: information ratio ${fmt(x.informationRatio, 2)} (average yearly excess ÷ its variation), longest run of months behind the S&P 500 ${x.longestLosingRun ?? '—'}, worst month ${signed(x.worst)} pts.`,
    ...(x.benchmarkCohorts ? [`Two-factor ranking (cheap on operating profit, high return on capital; as many picks as the Buys that have both figures): ${signed(x.meanBenchmarkExcess)} pts vs the S&P 500; those Buys minus the ranking ${signed(x.meanBuyMinusBenchmark)} pts.`] : []),
    ...(x.splits ? [splitText('Price trend', x.splits.falling, 'Buys in the bottom third by 12-month total return'), splitText('Earnings news', x.splits.badNews, 'Buys after a bad earnings reaction'), splitText('Earnings quality', x.splits.accounting, 'Buys with accounting flags')].filter((t): t is string => !!t) : []),
  ];
}

/** A scan row as the ledger records it: the final call, never a valuation-only gap. Pure. */
export function ledgerRow(r: ScanRow) {
  const c = r.overallCall ?? r.call;
  const call = r.error ? 'Failed' : c === 'Buy' || c === 'Hold' || c === 'Sell' ? c : 'No call';
  const n = (v: number | null) => (v != null && Number.isFinite(v) ? v : null);
  return { symbol: r.ticker, name: r.name.slice(0, 200), call, lean: clip(r.lean, 200), confidence: clip(r.confidence, 40), dataGrade: clip(r.dataGrade, 4),
    industry: clip(r.industry ?? null, 80), price: n(r.price), value: n(r.value), buyBelow: n(r.buyBelow), error: clip(r.error, 500), businessType: clip(r.businessType, 120), forecastSource: clip(r.forecastSource ?? null, 40), peerSource: clip(r.peerSource ?? null, 20),
    priceTarget: n(r.priceTarget ?? null), expectedReturnPct: n(r.expectedReturnPct ?? null), costEquityPct: n(r.costEquityPct ?? null),
    // R20: recorded for the secondary tests only.
    ebitYield: n(r.ebitYield ?? null), roic: n(r.roic ?? null), return12mPct: n(r.return12mPct ?? null), earningsFiled: clip(r.earningsFiled ?? null, 10),
    earningsZ: n(r.earningsZ ?? null), earningsDaysAgo: n(r.earningsDaysAgo ?? null), accountingFlags: n(r.accountingFlags ?? null), accountingFlagKeys: clip(r.accountingFlagKeys ?? null, 120),
     secondaryData: r.secondaryData === true, retryAttempts: r.retryAttempts ?? null };
}

export default function ForwardTestPanel({ active, saved, scanRunning }: { active: boolean; saved: Record<ScanBand, ScanState | null>; scanRunning: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<number, { pct: string; note: string }>>({});

  const load = useCallback(async () => {
    try {
      setStatus(await customFetch<Status>('/api/ledger/status'));
      setResults(await customFetch<Results>('/api/ledger/results'));
    } catch (e) {
      setMessage(errorText(e));
    }
  }, []);
  useEffect(() => { if (active && !status) void load(); }, [active, status, load]);

  const record = async (band: ScanBand) => {
    const s = saved[band];
    if (!s || !recordable(s).ok) return;
    setBusy(`record-${band}`); setMessage(null);
    try {
      const r = await customFetch<{ recorded: number; cohort: string }>('/api/ledger/record', { method: 'POST', body: JSON.stringify({
        band, modelVersion: MODEL_VERSION, scannerRevision: SCANNER_MODEL_REVISION, scanStartedAt: s.startedAt, scanFinishedAt: s.finishedAt,
        universeCount: s.universeCount, rows: withCoverageRatings(s.rows).rows.map(ledgerRow) }) }); // R18: ratings relative to this scan
      setMessage(`Recorded ${r.recorded} calls for ${BAND_LABEL[band]}, ${r.cohort}. They will be scored after ${status?.horizonDays ?? 365} days.`);
      await load();
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(null); }
  };

  const score = async () => {
    setBusy('score'); setMessage(null);
    try {
      let total = 0;
      for (let round = 0; round < 400; round += 1) {
        const r = await customFetch<{ scored: number; unresolved: number; retryLater: number; remaining: number }>('/api/ledger/score', { method: 'POST', body: JSON.stringify({ limit: 25 }) });
        total += r.scored + r.unresolved;
        setMessage(`Scoring… ${total} done, ${r.remaining} to go.`);
        if (r.remaining === 0 || r.scored + r.unresolved === 0) {
          setMessage(r.remaining === 0 ? `Scores are up to date (${total} new).` : `${total} scored; ${r.remaining} could not be priced right now. Try again later.`);
          break;
        }
      }
      await load();
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(null); }
  };

  const resolve = async (id: number) => {
    const m = manual[id];
    if (!m) return;
    setBusy(`resolve-${id}`); setMessage(null);
    try {
      await customFetch('/api/ledger/resolve', { method: 'POST', body: JSON.stringify({ ledgerId: id, stockReturnPct: Number(m.pct), note: m.note }) });
      await load();
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(null); }
  };

  const matured = results?.cohorts.filter((c) => c.matured) ?? [];
  return (
    <div data-testid="forward-test">
      <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <p className="max-w-3xl text-sm leading-6">
          Once a month, finish a scan and record it here. Every call is stored with the model version and a tamper-evident hash before anyone knows how it turns out, including Holds, No calls and failed lookups. A year later each call is scored against the S&amp;P 500 (SPY, dividends included). Companies that stop trading are never dropped: they wait for their final proceeds to be entered.
        </p>
        <p className="mt-2 max-w-3xl text-sm leading-6">
          Your reviews are a second track. Each model Buy you confirm or reject on the valuation page is recorded the same way and scored the same way, so you can see whether reviewing adds to the model: a confirmed Buy counts as a Buy, a rejected one as a Hold.
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
          The rules are fixed in docs/FORWARD_TEST_PROTOCOL.md: Large cap band, one recording a month, 12-month holding period, a verdict after 12 matured months. Changing the model starts a new version, scored separately. Model in use: {MODEL_VERSION}.
        </p>
      </div>

      <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <div className="section-label">Record this month&apos;s calls</div>
        <div className="mt-3 flex flex-wrap gap-3">
          {(['large', 'all', 'small'] as ScanBand[]).map((band) => {
            const s = saved[band];
            const check = recordable(s);
            return (
              <div key={band} className="min-w-[220px] flex-1 rounded-lg border border-[hsl(var(--card-border))] p-3">
                <div className="text-sm font-semibold">{BAND_LABEL[band]}{band === 'large' ? ' (protocol band)' : ''}</div>
                <div className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">{s?.finishedAt ? `Scan finished ${s.finishedAt.slice(0, 16).replace('T', ' ')} · ${s.rows.length} companies` : 'No finished scan'}</div>
                {s?.finishedAt && sourceCounts(s.rows) && <div className="mt-0.5 font-data text-[10px] text-[hsl(var(--muted-foreground))]" data-testid={`ledger-sources-${band}`}>{sourceCounts(s.rows)}</div>}
                <button type="button" disabled={!check.ok || scanRunning || busy !== null} onClick={() => void record(band)} data-testid={`ledger-record-${band}`}
                  className="mt-2 h-9 rounded-[7px] bg-[hsl(var(--primary))] px-3 text-sm font-semibold text-[hsl(var(--primary-foreground))] disabled:opacity-50">
                  {busy === `record-${band}` ? 'Recording…' : 'Record calls'}
                </button>
                {!check.ok && <div className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">{check.reason}</div>}
              </div>
            );
          })}
        </div>
        {message && <p className="mt-3 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="ledger-message">{message}</p>}
      </div>

      <div className="border-b border-[hsl(var(--card-border))] px-5 py-4 sm:px-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="section-label">Recorded months</div>
          {status && (
            <div className="font-data text-[10px]" style={{ color: status.chain.ok ? 'hsl(145 47% 34%)' : 'hsl(var(--destructive))' }} data-testid="ledger-chain">
              {status.chain.ok ? `Record intact: ${status.chain.checked} calls verified` : `Record altered at entry ${status.chain.brokenAt}: ${status.chain.reason}`}
              {status.guard === 'unavailable' ? ' · database edit guard not installed' : ''}
            </div>
          )}
        </div>
        {!status?.cohorts.length ? <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">Nothing recorded yet.</p> : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] font-data text-[11px] tabular-nums">
              <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1.5 text-left font-normal">Month</th><th className="text-left font-normal">Band</th><th className="text-left font-normal">Model</th><th className="font-normal">Buy</th><th className="font-normal">Hold</th><th className="font-normal">Sell</th><th className="font-normal">No call</th><th className="font-normal">Failed</th></tr></thead>
              <tbody>
                {status.cohorts.map((c) => (
                  <tr key={`${c.band}${c.cohort}`} className="border-t border-[hsl(var(--card-border))] text-right">
                    <td className="py-1.5 text-left">{c.cohort}</td><td className="text-left">{bandName(c.band)}</td><td className="text-left">{c.modelVersion}</td>
                    {['Buy', 'Hold', 'Sell', 'No call', 'Failed'].map((k) => <td key={k}>{c.counts[k] ?? 0}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {status.cohorts.some((c) => c.band === REVIEW_BAND) && <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Your reviews: Buy = a model Buy you confirmed, Hold = one you rejected.</p>}
          </div>
        )}
      </div>

      <div className="px-5 py-4 sm:px-7">
        <div className="flex flex-wrap items-center gap-3">
          <div className="section-label">Results</div>
          <button type="button" onClick={() => void score()} disabled={busy !== null} className="h-8 rounded-[7px] border border-[hsl(var(--primary))] px-3 text-xs font-semibold disabled:opacity-50" data-testid="ledger-score">{busy === 'score' ? 'Scoring…' : 'Update scores'}</button>
          <a href="/api/ledger.csv" className="text-xs font-semibold text-[hsl(var(--accent))]">Download the full record (CSV)</a>
        </div>
        {results?.verdicts.map((v) => (
          <div key={`${v.band}${v.modelVersion}`} className="mt-3 rounded-lg border border-[hsl(var(--card-border))] p-3 text-sm" data-testid="ledger-verdict">
            <div className="font-semibold">{bandName(v.band)} · {v.modelVersion}: {v.verdict}</div>
            <div className="mt-1 font-data text-[11px] text-[hsl(var(--muted-foreground))]">
              {v.band === REVIEW_BAND
                ? <>{v.cohortsMatured} of {v.cohortsRecorded} months matured · confirmed Buys vs S&amp;P 500 {signed(v.meanBuyExcess)} pts (t {fmt(v.tBuyExcess, 2)}), ahead in {v.positiveShare == null ? '—' : `${fmt(v.positiveShare * 100, 0)}%`} of months · confirmed vs all reviewed model Buys {signed(v.meanBuyMinusUniverse)} pts (t {fmt(v.tBuyMinusUniverse, 2)})</>
                : <>{v.cohortsMatured} of {v.cohortsRecorded} months matured · Buys vs S&amp;P 500 {signed(v.meanBuyExcess)} pts (t {fmt(v.tBuyExcess, 2)}), ahead in {v.positiveShare == null ? '—' : `${fmt(v.positiveShare * 100, 0)}%`} of months · Buys vs average company {signed(v.meanBuyMinusUniverse)} pts (t {fmt(v.tBuyMinusUniverse, 2)}) · value ÷ price rank correlation {fmt(v.meanRankCorrelation, 2)}</>}
            </div>
            {secondaryLines(v.secondary).length > 0 && (
              <div className="mt-2 border-t border-[hsl(var(--card-border))] pt-2 text-[11px] leading-5" data-testid="ledger-secondary">
                <div className="font-semibold">Secondary tests (reported, not part of the pass rule)</div>
                {secondaryLines(v.secondary).map((t) => <div key={t}>{t}</div>)}
              </div>
            )}
          </div>
        ))}
        {matured.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] font-data text-[11px] tabular-nums">
              <thead className="text-[hsl(var(--muted-foreground))]"><tr className="text-right"><th className="py-1.5 text-left font-normal">Month</th><th className="text-left font-normal">Band</th><th className="font-normal">Scored</th><th className="font-normal">Buys</th><th className="font-normal">Buy vs S&amp;P</th><th className="font-normal">Sell vs S&amp;P</th><th className="font-normal">All vs S&amp;P</th><th className="font-normal">Buy − all</th><th className="font-normal">Rank corr.</th><th className="font-normal">Random p</th><th className="font-normal">Buy − ranking</th><th className="font-normal">Unresolved</th></tr></thead>
              <tbody>
                {matured.map((c) => (
                  <tr key={`${c.band}${c.modelVersion}${c.cohort}`} className="border-t border-[hsl(var(--card-border))] text-right">
                    <td className="py-1.5 text-left">{c.cohort}</td><td className="text-left">{bandName(c.band)}</td><td>{c.scored}</td><td>{c.buys}</td><td>{signed(c.buyExcess)}</td><td>{signed(c.sellExcess)}</td><td>{signed(c.universeExcess)}</td><td>{signed(c.buyMinusUniverse)}</td><td>{fmt(c.rankCorrelation, 2)}</td><td>{fmt(c.randomP, 3)}</td><td>{signed(c.buyMinusBenchmark)}</td><td>{c.unresolved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Excess returns are percentage points over the S&amp;P 500 for the year after each call, before trading costs and taxes. Random p: the share of 10,000 random lists of the same size from the same scan that did at least as well as the Buys. Buy − ranking: the Buys that have both figures minus as many picks from a two-factor ranking (operating profit ÷ enterprise value and return on capital).</p>
          </div>
        )}
        {!!results?.unresolved.length && (
          <div className="mt-4">
            <div className="section-label">Companies without a complete price history</div>
            <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">Enter the total return from the entry date to one year later, including any final cash or shares received (−100% if shareholders got nothing), and name your source. These stay in the results; they are never dropped.</p>
            <div className="mt-2 space-y-2">
              {results.unresolved.map((u) => (
                <div key={u.ledgerId} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="min-w-[200px] font-semibold">{u.symbol} · {u.name} ({u.call}, {u.cohort}, entry {u.entryDate ?? '—'})</span>
                  <input className="field-input h-8 w-24 py-0" placeholder="Return %" inputMode="decimal" value={manual[u.ledgerId]?.pct ?? ''} onChange={(e) => setManual((p) => ({ ...p, [u.ledgerId]: { pct: e.target.value, note: p[u.ledgerId]?.note ?? '' } }))} aria-label={`Total return for ${u.symbol}`} />
                  <input className="field-input h-8 min-w-[220px] flex-1 py-0" placeholder="Source, e.g. 8-K of 2027-03-01: plan cancels shares" value={manual[u.ledgerId]?.note ?? ''} onChange={(e) => setManual((p) => ({ ...p, [u.ledgerId]: { pct: p[u.ledgerId]?.pct ?? '', note: e.target.value } }))} aria-label={`Source for ${u.symbol}`} />
                  <button type="button" disabled={busy !== null || !manual[u.ledgerId]?.pct || !Number.isFinite(Number(manual[u.ledgerId]?.pct)) || (manual[u.ledgerId]?.note ?? '').trim().length < 5}
                    onClick={() => void resolve(u.ledgerId)} className="h-8 rounded-[7px] border border-[hsl(var(--card-border))] px-3 font-semibold disabled:opacity-50">Save</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
