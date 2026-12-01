// R17: analyst reviews of model Buys — recorded in the same chain, scored the same way, reported as their own track.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ReviewLedgerBody, LedgerRowInput } from "@workspace/api-zod";
import { GENESIS, REVIEW_BAND, reviewCall, rowHash, summarize, verifyChain, type LedgerPayload, type SummaryEntry } from "../src/lib/forward-ledger";

const review = {
  symbol: "ACME", name: "Acme Corp", modelCallId: 41, decision: "Confirm", price: 50,
  checklist: { thesis: "Margins recover as the price increases stick.", priceImplies: "Price assumes margins stay at 12%.", keyRisk: "Customers push back on price.", filingsChecked: true, warningsReviewed: true },
  reviewer: "ZA",
};

test("a complete review is accepted; a careless one is not", () => {
  assert.equal(ReviewLedgerBody.safeParse(review).success, true);
  assert.equal(ReviewLedgerBody.safeParse({ ...review, reviewer: undefined }).success, true, "the reviewer is optional");
  const bad = (patch: Record<string, unknown>) => ReviewLedgerBody.safeParse({ ...review, ...patch }).success;
  assert.equal(bad({ modelCallId: 0 }), false, "a review names the recorded model call");
  assert.equal(bad({ checklist: { ...review.checklist, thesis: "x".repeat(1501) } }), false, "answers are bounded");
  assert.equal(bad({ decision: "Maybe" }), false);
  assert.equal(bad({ price: 0 }), false);
  assert.equal(bad({ checklist: { ...review.checklist, thesis: "Cheap." } }), false, "a thesis needs at least 20 characters");
  assert.equal(bad({ checklist: { ...review.checklist, keyRisk: "" } }), false);
  assert.equal(bad({ checklist: { ...review.checklist, filingsChecked: false } }), false, "both checks must be ticked");
  assert.equal(bad({ checklist: { ...review.checklist, warningsReviewed: false } }), false);
});

test("scan rows keep the forecast and peer sources they were made with", () => {
  const row = { symbol: "ACME", name: "Acme", call: "Buy", lean: null, confidence: null, dataGrade: "A", industry: null, price: 1, value: 2, buyBelow: 1.6, error: null, businessType: null, forecastSource: "Consensus", peerSource: "Your peers" };
  const parsed = LedgerRowInput.parse(row);
  assert.equal(parsed.peerSource, "Your peers");
  assert.equal(parsed.forecastSource, "Consensus");
});

test("a confirmed review counts as a Buy, a rejected one as a Hold", () => {
  assert.equal(reviewCall("Confirm"), "Buy");
  assert.equal(reviewCall("Reject"), "Hold");
  assert.equal(REVIEW_BAND, "review");
});

test("reviews share the scan chain: removing or editing one breaks it", () => {
  const scan = (s: string): LedgerPayload => ({ recordedAt: "2026-11-02T15:00:00.000Z", cohort: "2026-11", band: "large", modelVersion: "r17", scannerRevision: 33,
    scanStartedAt: null, scanFinishedAt: null, symbol: s, name: s, callLabel: "Buy", lean: null, confidence: null, dataGrade: "A", industry: null, price: 10, value: 14, buyBelow: 11.2, detail: {} });
  const rev: LedgerPayload = { ...scan("ACME"), band: REVIEW_BAND, scannerRevision: 0, recordedAt: "2026-11-03T10:00:00.000Z",
    detail: { modelCall: "Buy", decision: "Reject", checklist: review.checklist, reviewer: null }, callLabel: reviewCall("Reject") };
  let prev = GENESIS;
  const rows = [scan("AAA"), rev, scan("BBB")].map((p, i) => { const h = rowHash(prev, p); const r = { ...p, id: i + 1, prevHash: prev, rowHash: h }; prev = h; return r; });
  assert.equal(verifyChain(rows).ok, true);
  assert.equal(verifyChain([rows[0], rows[2]]).ok, false, "a deleted review is detected");
  const edited = rows.map((r) => (r.id === 2 ? { ...r, callLabel: "Buy" } : r));
  assert.equal(verifyChain(edited).brokenAt, 2, "turning a rejection into a confirmation is detected");
});

const month = (i: number) => `2026-${String(i + 1).padStart(2, "0")}`;
const reviewMonth = (cohort: string, confirmed: number, rejected: number): SummaryEntry[] => [
  ...[0, 1].map(() => ({ cohort, band: REVIEW_BAND, modelVersion: "r17", callLabel: "Buy", price: 10, value: 14, outcome: { status: "scored" as const, excessPct: confirmed } })),
  ...[0, 1].map(() => ({ cohort, band: REVIEW_BAND, modelVersion: "r17", callLabel: "Hold", price: 10, value: 14, outcome: { status: "scored" as const, excessPct: rejected } })),
];

test("the review track is judged on its own: confirmed Buys must beat the index and the model Buys reviewed", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => month(i));
  const scan: SummaryEntry[] = twelve.map((m) => ({ cohort: m, band: "large", modelVersion: "r17", callLabel: "Buy", price: 10, value: 14, outcome: { status: "scored", excessPct: 1 } }));
  const { verdicts } = summarize([...scan, ...twelve.flatMap((m) => reviewMonth(m, 6, -4))], "2028-12-31");
  assert.equal(verdicts.length, 2, "scan and review tracks are separate");
  const v = verdicts.find((x) => x.band === REVIEW_BAND)!;
  assert.match(v.verdict, /^Pass: the Buys you confirmed/);
  assert.equal(v.meanBuyExcess, 6);
  assert.equal(v.meanBuyMinusUniverse, 5, "confirmed (+6) minus all reviewed (+1)");
  // Confirming everything that later did well but rejecting even better ones is a failure of the review.
  assert.match(summarize(twelve.flatMap((m) => reviewMonth(m, 2, 5)), "2028-12-31").verdicts[0].verdict, /^Fail: the pre-set test was not met. Your confirmed Buys/);
  assert.match(summarize(twelve.slice(0, 3).flatMap((m) => reviewMonth(m, 6, -4)), "2028-12-31").verdicts[0].verdict, /3 of 12 months of reviews/);
  assert.match(verdicts.find((x) => x.band === "large")!.verdict, /Buys beat the S&P 500|Fail|Not enough/);
});

test("a month in which every reviewed Buy was rejected still counts, as staying in the index", () => {
  const twentyFour = Array.from({ length: 24 }, (_, i) => `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const allRejected = (cohort: string): SummaryEntry[] => [0, 1].map(() => ({ cohort, band: REVIEW_BAND, modelVersion: "r17", callLabel: "Hold", price: 10, value: 14, outcome: { status: "scored" as const, excessPct: 25 } }));
  const entries = [...twentyFour.slice(0, 12).flatMap((m) => reviewMonth(m, 3, 2)), ...twentyFour.slice(12).flatMap(allRejected)];
  const v = summarize(entries, "2029-12-31").verdicts[0];
  assert.equal(v.cohortsMatured, 24, "the rejected-only months are not dropped");
  assert.match(v.verdict, /^Fail/, "rejecting Buys that then beat the index by 25 points is a bad review");
  const c = summarize(allRejected("2026-01"), "2029-12-31").cohorts[0];
  assert.equal(c.buyExcess, 0);
  assert.equal(c.buyMinusUniverse, -25);
  // Scan bands are unchanged: a month with no Buys has no Buy result.
  const scan = summarize([{ cohort: "2026-01", band: "large", modelVersion: "r17", callLabel: "Hold", price: 10, value: 10, outcome: { status: "scored", excessPct: 3 } }], "2029-12-31").cohorts[0];
  assert.equal(scan.buyExcess, null);
});
