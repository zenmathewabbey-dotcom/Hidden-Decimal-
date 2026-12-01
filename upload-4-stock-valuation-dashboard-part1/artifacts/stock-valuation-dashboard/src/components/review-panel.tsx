import { useState } from 'react';
import { customFetch } from '@workspace/api-client-react';

// R17: an analyst's review of a model Buy, the step an institution puts between the model and a decision. Only a Buy
// from the company's latest recorded scan can be reviewed (not a valuation edited on this page). The review is recorded
// permanently in the forward-test ledger and scored a year later like any call, as its own track, so the record shows
// whether the reviews added anything to the model.

export type ReviewForm = { thesis: string; priceImplies: string; keyRisk: string; filingsChecked: boolean; warningsReviewed: boolean; reviewer: string };
/** reviewable: a Buy from the latest recorded scan, within the review window, not yet reviewed. */
export type ModelCall = { id: number; cohort: string; band: string; recordedAt: string; call: string; modelVersion: string; price: number | null; value: number | null; buyBelow: number | null; reviewed?: boolean; reviewable: boolean };
export type Review = { id: number; recordedAt: string; cohort: string; call: string; price: number | null; value: number | null; modelVersion: string;
  detail: { decision?: string; modelCallId?: number; checklist?: { thesis?: string; keyRisk?: string }; reviewer?: string | null } };
export type ReviewInfo = { symbol: string; reviewWindowDays: number; modelCall: ModelCall | null; reviews: Review[] };
export type ReviewContext = { symbol: string; name: string; price: number; modelCall: ModelCall | null };

export const emptyReview: ReviewForm = { thesis: '', priceImplies: '', keyRisk: '', filingsChecked: false, warningsReviewed: false, reviewer: '' };
const MAX_ANSWER = 1500;

/** What is still missing before a review can be recorded; empty when it is complete. Pure. */
export function reviewGaps(f: ReviewForm, c: ReviewContext): string[] {
  const gaps: string[] = [];
  if (!c.modelCall || !c.modelCall.reviewable) gaps.push('Only a Buy from this company’s latest recorded scan can be reviewed.');
  if (!(c.price > 0)) gaps.push('The page needs today’s price.');
  const len = (s: string) => s.trim().length;
  if (len(f.thesis) < 20 || len(f.thesis) > MAX_ANSWER) gaps.push('Thesis: 20 to 1,500 characters.');
  if (len(f.priceImplies) < 10 || len(f.priceImplies) > MAX_ANSWER) gaps.push('What the price implies: 10 to 1,500 characters.');
  if (len(f.keyRisk) < 10 || len(f.keyRisk) > MAX_ANSWER) gaps.push('Key risk: 10 to 1,500 characters.');
  if (len(f.reviewer) > 60) gaps.push('Reviewer: at most 60 characters.');
  if (!f.filingsChecked) gaps.push('Confirm you read the latest filings and guidance.');
  if (!f.warningsReviewed) gaps.push('Confirm you went through the data warnings.');
  return gaps;
}

/** The request body for /api/ledger/review. The server takes the model's call, value and sources from the ledger. Pure. */
export function reviewBody(f: ReviewForm, c: ReviewContext, decision: 'Confirm' | 'Reject') {
  return {
    symbol: c.symbol, name: c.name.slice(0, 200), modelCallId: c.modelCall?.id ?? 0, decision, price: c.price,
    checklist: { thesis: f.thesis.trim(), priceImplies: f.priceImplies.trim(), keyRisk: f.keyRisk.trim(), filingsChecked: f.filingsChecked as true, warningsReviewed: f.warningsReviewed as true },
    reviewer: f.reviewer.trim() || null,
  };
}

/** The review that closes this company for now: one of the latest recorded call, or one made this month. Pure. */
export function existingReview(info: ReviewInfo | null, month: string) {
  if (!info) return null;
  return info.reviews.find((r) => (info.modelCall && r.detail.modelCallId === info.modelCall.id) || r.cohort === month) ?? null;
}

/** Whether the panel has anything to show: a reviewable model Buy, or a review already made of it or this month. Pure. */
export function reviewRelevant(info: ReviewInfo | null, month: string) {
  return !!info && (!!info.modelCall?.reviewable || !!existingReview(info, month));
}

const money = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const errorText = (e: unknown) => (e as { data?: { error?: string } })?.data?.error ?? (e instanceof Error ? e.message : 'The server did not respond.');

type Props = { context: ReviewContext; info: ReviewInfo | null; unavailable: string | null; pageCall: string; impliedNote: string | null; warnings: string[]; onRecorded: () => void };

export default function ReviewPanel({ context, info, unavailable, pageCall, impliedNote, warnings, onRecorded }: Props) {
  const [form, setForm] = useState<ReviewForm>(emptyReview);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = existingReview(info, month);
  const m = context.modelCall;
  const gaps = reviewGaps(form, context);
  const submit = async (decision: 'Confirm' | 'Reject') => {
    if (gaps.length) return;
    setBusy(true); setMessage(null);
    try {
      const r = await customFetch<{ call: string; cohort: string }>('/api/ledger/review', { method: 'POST', body: JSON.stringify(reviewBody(form, context, decision)) });
      setMessage(`Recorded: ${decision === 'Confirm' ? 'Buy confirmed' : 'Buy rejected (scored as a Hold)'} for ${r.cohort}. It will be scored against the S&P 500 in a year, beside the model's own call.`);
      setForm(emptyReview);
      onRecorded();
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  };
  const set = <K extends keyof ReviewForm>(k: K, v: ReviewForm[K]) => setForm((p) => ({ ...p, [k]: v }));

  if (unavailable || !info) {
    return (
      <div className="px-5 py-4 text-sm text-[hsl(var(--muted-foreground))] sm:px-7" data-testid="review-panel" data-report-exclude>
        {pageCall === 'Buy' ? 'The model calls this a Buy. ' : ''}Reviews are stored in the forward-test database{unavailable ? `: ${unavailable}` : '; loading…'}
      </div>
    );
  }
  if (!m?.reviewable && !thisMonth) {
    return (
      <div className="px-5 py-4 text-sm leading-6 sm:px-7" data-testid="review-panel" data-report-exclude>
        The page calls {context.symbol} a Buy, but reviews are only for Buys in a recorded scan, so they test the model&apos;s calls rather than edited inputs.
        {m ? ` Its latest recorded call is ${m.call} (${m.band}, ${m.cohort}).` : ' It has no recorded call yet.'} Record this month&apos;s scan on the Forward test tab, then review its Buys.
      </div>
    );
  }
  return (
    <div className="px-5 py-5 sm:px-7" data-testid="review-panel" data-report-exclude>
      {m && (
        <p className="max-w-3xl text-sm leading-6">
          The model called {context.symbol} a <span className="font-semibold">{m.call}</span> in the {m.band} scan recorded {m.recordedAt.slice(0, 10)}, at {money(m.price)} (value {money(m.value)}, model {m.modelVersion}). Today&apos;s price is {money(context.price)}.
          Review it the way an analyst would. Your decision is recorded permanently and scored a year from now against the S&amp;P 500, separately from the model, so the record shows whether your reviews add anything.
        </p>
      )}
      {thisMonth ? (
        <div className="mt-3 rounded-lg border border-[hsl(var(--card-border))] p-3 text-sm" data-testid="review-done">
          <div className="font-semibold">Reviewed {thisMonth.recordedAt.slice(0, 10)}: {thisMonth.call === 'Buy' ? 'Buy confirmed' : 'Buy rejected'}{thisMonth.detail.reviewer ? ` by ${thisMonth.detail.reviewer}` : ''} at {money(thisMonth.price)}.</div>
          {thisMonth.detail.checklist?.thesis && <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">Thesis: {thisMonth.detail.checklist.thesis}</p>}
          {thisMonth.detail.checklist?.keyRisk && <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">Key risk: {thisMonth.detail.checklist.keyRisk}</p>}
          <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">Reviews cannot be changed. The next recorded Buy for this company can be reviewed in a later month.</p>
        </div>
      ) : (
        <div className="mt-3 grid gap-3">
          <label className="block"><span className="field-label">Thesis: why the market is wrong about this company</span>
            <textarea className="field-input min-h-[64px] py-2" maxLength={MAX_ANSWER} value={form.thesis} onChange={(e) => set('thesis', e.target.value)} aria-label="Thesis" /></label>
          <label className="block"><span className="field-label">What today&apos;s price implies, and why you disagree</span>
            <textarea className="field-input min-h-[52px] py-2" maxLength={MAX_ANSWER} placeholder={impliedNote ?? ''} value={form.priceImplies} onChange={(e) => set('priceImplies', e.target.value)} aria-label="What the price implies" /></label>
          <label className="block"><span className="field-label">The main risk to the thesis</span>
            <textarea className="field-input min-h-[52px] py-2" maxLength={MAX_ANSWER} value={form.keyRisk} onChange={(e) => set('keyRisk', e.target.value)} aria-label="Key risk" /></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.filingsChecked} onChange={(e) => set('filingsChecked', e.target.checked)} />
            <span>I read the latest annual and quarterly reports and management&apos;s guidance.</span></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.warningsReviewed} onChange={(e) => set('warningsReviewed', e.target.checked)} />
            <span>I went through the data warnings on this page ({warnings.length ? `${warnings.length}: ${warnings.slice(0, 2).join(' · ')}${warnings.length > 2 ? ' …' : ''}` : 'none'}).</span></label>
          <label className="block max-w-xs"><span className="field-label">Reviewer (initials, optional)</span>
            <input className="field-input" maxLength={60} value={form.reviewer} onChange={(e) => set('reviewer', e.target.value)} aria-label="Reviewer" /></label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || gaps.length > 0} onClick={() => void submit('Confirm')} data-testid="review-confirm"
              className="h-9 rounded-[7px] bg-[hsl(var(--primary))] px-3 text-sm font-semibold text-[hsl(var(--primary-foreground))] disabled:opacity-50">Confirm the Buy</button>
            <button type="button" disabled={busy || gaps.length > 0} onClick={() => void submit('Reject')} data-testid="review-reject"
              className="h-9 rounded-[7px] border border-[hsl(var(--card-border))] px-3 text-sm font-semibold disabled:opacity-50">Reject it (Hold)</button>
          </div>
          {gaps.length > 0 && <p className="text-[11px] text-[hsl(var(--muted-foreground))]">{gaps.join(' ')}</p>}
        </div>
      )}
      {message && <p className="mt-2 text-xs font-semibold" style={{ color: 'hsl(38 80% 36%)' }} data-testid="review-message">{message}</p>}
      {info.reviews.some((r) => r !== thisMonth) && (
        <p className="mt-3 text-[11px] text-[hsl(var(--muted-foreground))]">Earlier reviews: {info.reviews.filter((r) => r !== thisMonth).map((r) => `${r.cohort} ${r.call === 'Buy' ? 'confirmed' : 'rejected'} at ${money(r.price)}`).join(' · ')}</p>
      )}
    </div>
  );
}
