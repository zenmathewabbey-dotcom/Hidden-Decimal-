import { useEffect, useState } from 'react';

type FactorKey = 'switching' | 'network' | 'intangibles' | 'cost' | 'scale' | 'capital' | 'time';

type Factor = {
  key: FactorKey;
  label: string;
  question: string;
  low: string;
  high: string;
};

const uniquenessFactors: Factor[] = [
  { key: 'switching', label: 'Switching costs', question: 'How painful is it for a customer to leave?', low: 'Swap in a day', high: 'Re-train, re-qualify, re-integrate' },
  { key: 'network', label: 'Network effects', question: 'Does the product get better as more people use it?', low: 'No effect', high: 'Each user adds value for others' },
  { key: 'intangibles', label: 'Brand, patents & approvals', question: 'Brand trust, IP, licenses or regulatory clearances a rival lacks?', low: 'Nothing protected', high: 'Hard-won approvals or IP' },
  { key: 'cost', label: 'Cost advantage', question: 'Can it make or deliver the product cheaper than rivals?', low: 'Same cost as anyone', high: 'Structurally lowest cost' },
  { key: 'scale', label: 'Efficient scale', question: 'Is the market only big enough for a few players?', low: 'Room for many', high: 'Natural 1–3 player market' },
];

const replicationFactors: Factor[] = [
  { key: 'capital', label: 'Capital to replicate', question: 'How much would a well-funded rival need to spend to match it?', low: 'Small budget', high: 'Prohibitive' },
  { key: 'time', label: 'Time to replicate', question: 'How long would it take to rebuild the product, channel and reputation?', low: 'Months', high: '10+ years' },
];

type Scores = Record<FactorKey, number | null>;
// Factors start unscored for every company: a pre-filled judgment would give every business the same moat.
const blankScores: Scores = { switching: null, network: null, intangibles: null, cost: null, scale: null, capital: null, time: null };

/** Average of the scored factors on a 0-100 scale, or null when none is scored. Pure. */
const pct = (keys: Factor[], scores: Scores) => {
  const scored = keys.filter((f) => scores[f.key] !== null);
  return scored.length ? Math.round((scored.reduce((sum, f) => sum + (scores[f.key] as number), 0) / (scored.length * 5)) * 100) : null;
};

function rating(score: number, scoredCount = 7) {
  if (scoredCount < 4) return { label: 'Partial assessment', tone: 'mid' as const };
  if (score >= 70) return { label: 'Wide moat', tone: 'good' as const };
  if (score >= 40) return { label: 'Narrow moat', tone: 'mid' as const };
  return { label: 'No moat', tone: 'bad' as const };
}

function replicationLabel(score: number) {
  if (score >= 70) return 'Hard to replicate';
  if (score >= 40) return 'Moderate to replicate';
  return 'Easy to replicate';
}

const toneColor = {
  good: 'hsl(145 47% 40%)',
  mid: 'hsl(38 80% 45%)',
  bad: 'hsl(var(--destructive))',
};

function multipleCheck(moat: number, exitMultiple: number, currentMultiple: number) {
  if (!(exitMultiple > 0) || !(currentMultiple > 0)) return null;
  const ratio = exitMultiple / currentMultiple;
  const r = `${exitMultiple.toFixed(1)}× exit vs ${currentMultiple.toFixed(1)}× today (${ratio.toFixed(2)}×)`;
  if (moat < 40 && ratio > 1) return { ok: false, text: `${r}. The model assumes the multiple expands, but without a moat competition usually pushes multiples down over time.` };
  if (moat < 70 && ratio > 1.5) return { ok: false, text: `${r}. A narrow moat rarely supports this much multiple expansion. Consider an exit closer to today's multiple.` };
  if (ratio > 2) return { ok: false, text: `${r}. Even a wide moat rarely justifies more than doubling today's multiple.` };
  return { ok: true, text: `${r}. The exit multiple is in line with the moat rating.` };
}

function FactorRow({ factor, value, estimate, onChange }: { factor: Factor; value: number | null; estimate?: FactorEstimate; onChange: (v: number | null) => void }) {
  return (
    <div className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" data-testid={`moat-factor-${factor.key}`}>
      <div className="min-w-0">
        <div className="text-sm font-semibold">{factor.label}</div>
        <div className="mt-0.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{factor.question}</div>
        <div className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">0 = {factor.low} · 5 = {factor.high}</div>
      </div>
      <div className="flex gap-1" role="radiogroup" aria-label={factor.label}>
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(value === n ? null : n)}
            className={`h-8 w-8 rounded-[6px] border font-data text-xs transition-colors ${value === n
              ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]'
              : 'border-[hsl(var(--card-border))] text-[hsl(var(--muted-foreground))] hover:border-[hsl(var(--primary)/.5)]'}`}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="sm:col-span-2">
        {estimate ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[hsl(var(--secondary)/.35)] px-2.5 py-2 text-xs">
            <span><strong>Estimate: {estimate.score}/5.</strong> {estimate.basis}</span>
            <button type="button" onClick={() => onChange(estimate.score)} className="shrink-0 font-semibold text-[hsl(var(--accent))] hover:underline">
              Use estimate
            </button>
          </div>
        ) : (
          <div className="text-[10px] text-[hsl(var(--muted-foreground))]">No reliable filing-based estimate for this factor.</div>
        )}
      </div>
    </div>
  );
}

function Meter({ label, value, caption, tone }: { label: string; value: number | null; caption: string; tone: keyof typeof toneColor }) {
  return (
    <div className="rounded-lg border border-[hsl(var(--card-border))] p-4">
      <div className="section-label">{label}</div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="font-data text-3xl font-semibold tracking-[-0.05em]">{value == null ? '—' : value}</span>
        {value != null && <span className="font-data text-xs text-[hsl(var(--muted-foreground))]">/ 100</span>}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[hsl(var(--muted))]">
        <div className="h-full rounded-full" style={{ width: `${value ?? 0}%`, background: toneColor[tone] }} />
      </div>
      <div className="mt-2 text-xs font-semibold" style={{ color: toneColor[tone] }}>{caption}</div>
    </div>
  );
}

export type MoatEvidence = {
  source: 'filings' | 'inputs';
  incrementalRocPct: number;
  waccPct: number;
  operatingMarginPct: number;
  roicHistoryAvgPct?: number | null;
  marginStabilityPts?: number | null;
  grossMarginPct?: number | null;
  rdIntensityPct?: number | null;
  fixedAssetsToRevenue?: number | null;
  peerOperatingMarginPct?: number | null;
  peerCount?: number;
  years?: number | null;
};

type FactorEstimate = { score: number; basis: string };
type FactorEstimates = Partial<Record<FactorKey, FactorEstimate>>;

/** Conservative filing-based proxies. Unsupported qualitative moat factors are deliberately left unestimated. */
export function estimateMoatFactors(e?: MoatEvidence): FactorEstimates {
  if (!e || e.source !== 'filings') return {};
  const clamp = (value: number) => Math.max(0, Math.min(5, Math.round(value)));
  const estimates: FactorEstimates = {};
  if (e.rdIntensityPct != null && Number.isFinite(e.rdIntensityPct) && e.rdIntensityPct >= 0) {
    estimates.intangibles = {
      score: clamp(e.rdIntensityPct / 2),
      basis: `R&D is ${e.rdIntensityPct.toFixed(1)}% of revenue; this is an innovation-investment proxy, not proof of brand, patents, or approvals.`,
    };
  }
  if (e.peerCount != null && e.peerCount >= 3 && e.peerOperatingMarginPct != null && Number.isFinite(e.peerOperatingMarginPct)
    && Number.isFinite(e.operatingMarginPct)) {
    const spread = e.operatingMarginPct - e.peerOperatingMarginPct;
    estimates.cost = {
      score: clamp((spread + 10) / 4),
      basis: `Operating margin is ${spread >= 0 ? '' : '−'}${Math.abs(spread).toFixed(1)} pts vs. ${e.peerCount} peers; this is not a direct measure of lower costs.`,
    };
  }
  if (e.fixedAssetsToRevenue != null && Number.isFinite(e.fixedAssetsToRevenue) && e.fixedAssetsToRevenue > 0) {
    estimates.capital = {
      score: clamp(e.fixedAssetsToRevenue / 2),
      basis: `Reported depreciable assets are ${e.fixedAssetsToRevenue.toFixed(1)}× annual revenue; asset intensity does not prove a rival would face the same entry cost.`,
    };
  }
  return estimates;
}

/** Score the moat from the financial record alone: excess returns, margin level and stability,
 *  gross margin and reinvestment in R&D. Missing items are left out and the rest re-weighted. Pure. */
export function evidenceScore(e: MoatEvidence): { score: number; parts: number } | null {
  if (e.source !== 'filings') return null;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const items: [number, number][] = [];
  const roic = e.roicHistoryAvgPct;
  if (roic != null && Number.isFinite(roic) && Number.isFinite(e.waccPct)) items.push([clamp((roic - e.waccPct) / 20), 40]);
  if (Number.isFinite(e.operatingMarginPct)) items.push([clamp(e.operatingMarginPct / 30), 20]);
  if (e.marginStabilityPts != null && Number.isFinite(e.marginStabilityPts)) items.push([clamp((8 - e.marginStabilityPts) / 6), 20]);
  if (e.grossMarginPct != null && Number.isFinite(e.grossMarginPct)) items.push([clamp((e.grossMarginPct - 20) / 50), 10]);
  if (e.rdIntensityPct != null && Number.isFinite(e.rdIntensityPct)) items.push([clamp(e.rdIntensityPct / 10), 10]);
  const w = items.reduce((a, [, x]) => a + x, 0);
  if (items.length < 3 || w < 50) return null;
  return { score: Math.round((items.reduce((a, [v, x]) => a + v * x, 0) / w) * 100), parts: items.length };
}

export function evidenceNotes(total: number, e: MoatEvidence, evidenceOnly = false) {
  const out: { level: 'ok' | 'warn'; text: string }[] = [];
  const roic = Number.isFinite(e.roicHistoryAvgPct ?? Number.NaN) ? (e.roicHistoryAvgPct as number) : e.incrementalRocPct;
  const roicLabel = Number.isFinite(e.roicHistoryAvgPct ?? Number.NaN) ? `Average return on capital over ${e.years ?? 'recent'} years` : 'Return on new capital';
  const spread = roic - e.waccPct;
  if (Number.isFinite(spread)) {
    // Version 5.20: below the cost of capital the record shows value being lost, so it cannot "support value creation".
    if (evidenceOnly) out.push({ level: spread < 0 ? 'warn' : 'ok', text: spread >= 0
      ? `${roicLabel} is ${spread.toFixed(1)} pts above the cost of capital. This supports value creation but does not by itself establish a durable moat. With no factors scored, the long-run premium comes from the company's ten-year median return on capital (see Link long-run returns in the cash-flow panel); scoring the factors moves it to your judgment.`
      : `${roicLabel} is ${Math.abs(spread).toFixed(1)} pts below the cost of capital: so far the business has not earned its cost of capital, which is evidence against a moat, not for one.` });
    else if (total >= 70 && spread < 3) out.push({ level: 'warn', text: `${roicLabel} is ${spread.toFixed(1)} pts above the cost of capital. A wide-moat score needs returns well above that; consider scoring lower.` });
    else if (total < 40 && spread > 10) out.push({ level: 'warn', text: `${roicLabel} is ${spread.toFixed(1)} pts above the cost of capital, which suggests an advantage the score does not reflect.` });
    else out.push({ level: 'ok', text: `${roicLabel} is ${spread.toFixed(1)} pts ${spread >= 0 ? 'above' : 'below'} the cost of capital, consistent with the score.` });
  }
  if (Number.isFinite(e.operatingMarginPct)) {
    if (evidenceOnly && e.operatingMarginPct >= 25) out.push({ level: 'ok', text: `Operating margin of ${e.operatingMarginPct.toFixed(1)}% is strong financial evidence, but does not show how durable the advantage is.` });
    else if (total >= 70 && e.operatingMarginPct < 15) out.push({ level: 'warn', text: `Operating margin of ${e.operatingMarginPct.toFixed(1)}% is modest for a wide moat. Pricing power usually shows up in margins.` });
    else if (e.operatingMarginPct >= 25) out.push({ level: 'ok', text: `Operating margin of ${e.operatingMarginPct.toFixed(1)}% points to pricing power.` });
  }
  if (Number.isFinite(e.marginStabilityPts ?? Number.NaN)) {
    const sd = e.marginStabilityPts as number;
    out.push({ level: sd > 5 && total >= 40 ? 'warn' : 'ok', text: `Operating margin has varied by ±${sd.toFixed(1)} pts a year. ${sd <= 2.5 ? 'Stable margins support a durable advantage.' : sd > 5 ? 'Volatile margins argue against a durable advantage.' : 'Moderately stable.'}` });
  }
  if (Number.isFinite(e.grossMarginPct ?? Number.NaN)) out.push({ level: 'ok', text: `Gross margin is ${(e.grossMarginPct as number).toFixed(1)}%.` });
  if (Number.isFinite(e.rdIntensityPct ?? Number.NaN)) out.push({ level: 'ok', text: `R&D is ${(e.rdIntensityPct as number).toFixed(1)}% of revenue, a sign of investment in patents and products.` });
  return out;
}

export default function MoatScorePanel({ exitMultiple, currentMultiple, evidence, onScore }: { exitMultiple: number; currentMultiple: number; evidence?: MoatEvidence; onScore?: (score: number, evidenceOnly: boolean, scoredCount: number) => void }) {
  const [scores, setScores] = useState<Scores>(blankScores);
  const set = (key: FactorKey) => (v: number | null) => setScores((prev) => ({ ...prev, [key]: v }));

  const all = [...uniquenessFactors, ...replicationFactors];
  const estimates = estimateMoatFactors(evidence);
  const uniqueness = pct(uniquenessFactors, scores);
  const replication = pct(replicationFactors, scores);
  const judgment = pct(all, scores);
  const scoredCount = all.filter((f) => scores[f.key] !== null).length;
  const uniquenessCount = uniquenessFactors.filter((f) => scores[f.key] !== null).length;
  const replicationCount = replicationFactors.filter((f) => scores[f.key] !== null).length;
  const ev = evidence ? evidenceScore(evidence) : null;
  // Judgment counts up to half, in proportion to how many factors you have scored; the record counts the rest.
  // With nothing scored the moat rests on the record alone (or a neutral 50 with no record).
  const jw = judgment === null ? 0 : 0.5 * (scoredCount / all.length);
  const total = ev ? Math.round(jw * (judgment ?? 0) + (1 - jw) * ev.score) : judgment ?? 50;
  const moat = rating(total, scoredCount);
  const evidenceOnly = scoredCount === 0;
  const check = scoredCount < 4 ? null : multipleCheck(total, exitMultiple, currentMultiple);
  const toneOf = (v: number) => rating(v, scoredCount).tone;
  useEffect(() => { onScore?.(total, evidenceOnly, scoredCount); }, [total, evidenceOnly, scoredCount, onScore]);
  const notes = evidence ? evidenceNotes(total, evidence, evidenceOnly) : [];

  return (
    <div className="px-5 py-5 sm:px-7">
      <div className="grid gap-3 sm:grid-cols-3">
        <Meter label={evidenceOnly ? 'Financial evidence' : scoredCount < 4 ? 'Partial moat assessment' : 'Moat score'} value={evidenceOnly && !ev ? null : total} caption={evidenceOnly ? ev ? 'Filing proxies only · not a moat rating' : 'Not assessed · score the moat factors below' : scoredCount < 4 ? `${scoredCount} of ${all.length} judgment factors scored${ev ? ` · filing evidence ${ev.score}/100` : ''}` : `${moat.label} · judgment ${judgment} (${scoredCount} of ${all.length})${ev ? ` · evidence ${ev.score}` : ''}`} tone={evidenceOnly ? 'mid' : moat.tone} />
        <Meter label="Uniqueness" value={uniqueness} caption={uniqueness === null ? 'Not assessed' : `${uniquenessCount} of ${uniquenessFactors.length} factors scored`} tone={uniqueness === null ? 'mid' : toneOf(uniqueness)} />
        <Meter label="Replication difficulty" value={replication} caption={replication === null ? 'Not assessed' : `${replicationCount} of ${replicationFactors.length} factors scored · ${replicationLabel(replication)}`} tone={replication === null ? 'mid' : toneOf(replication)} />
      </div>

      {check && (
        <div
          className="mt-4 rounded-lg border px-4 py-3 text-sm leading-5"
          style={{ borderColor: check.ok ? 'hsl(145 47% 40% / .35)' : 'hsl(var(--destructive) / .35)', background: check.ok ? 'hsl(145 47% 40% / .07)' : 'hsl(var(--destructive) / .07)' }}
          data-testid="moat-multiple-check"
        >
          <span className="section-label mr-2">Moat vs. exit multiple</span>
          {check.text}
        </div>
      )}

      {notes.length > 0 && (
        <div className="mt-4 rounded-lg border border-[hsl(var(--card-border))] px-4 py-3" data-testid="moat-evidence">
          <div className="section-label">Evidence check {evidence?.source === 'filings' ? '(from filings)' : '(from your cash-flow inputs)'}</div>
          <ul className="mt-2 space-y-1.5">
            {notes.map((nt, i) => (
              <li key={i} className="flex gap-3 text-sm leading-5"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: nt.level === 'ok' ? 'hsl(145 47% 40%)' : 'hsl(38 80% 45%)' }} /><span>{nt.text}</span></li>
            ))}
          </ul>
          <p className="mt-2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">The long-run return premium scales with the fraction of factors scored and is capped by the company’s own returns. Fewer than 4 of 7 factors remain a partial assessment: no wide/narrow rating or growth-period extension is applied. Filing evidence alone creates no premium.</p>
        </div>
      )}

      <div className="mt-6 grid gap-x-8 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="section-label border-b border-[hsl(var(--card-border))] pb-2">How unique is it?</div>
          <div className="divide-y divide-[hsl(var(--card-border))]">
            {uniquenessFactors.map((f) => <FactorRow key={f.key} factor={f} value={scores[f.key]} estimate={estimates[f.key]} onChange={set(f.key)} />)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="section-label border-b border-[hsl(var(--card-border))] pb-2 mt-4 lg:mt-0">How easy is it to copy?</div>
          <div className="divide-y divide-[hsl(var(--card-border))]">
            {replicationFactors.map((f) => <FactorRow key={f.key} factor={f} value={scores[f.key]} estimate={estimates[f.key]} onChange={set(f.key)} />)}
          </div>
          <p className="mt-4 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            Filing-based estimates update with the company and remain suggestions until you select “Use estimate.” They are indirect proxies, not proof of a moat; unsupported factors stay unestimated. Applied scores count as your judgment and can affect the valuation. Click a selected score again to clear it. The separate financial evidence score updates from filings.
          </p>
          <button type="button" onClick={() => setScores(blankScores)} className="mt-3 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--accent))]">Clear scores</button>
        </div>
      </div>
    </div>
  );
}
