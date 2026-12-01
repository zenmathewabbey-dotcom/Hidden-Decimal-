import * as zod from "zod";

// R16 forward-test ledger: request bodies. Hand-written like journal.ts (the routes are not in the OpenAPI spec).

const num = zod.number().finite().nullable();
const text = (max: number) => zod.string().max(max).nullable();

export const LedgerCall = zod.enum(["Buy", "Hold", "Sell", "No call", "Failed"]);

export const LedgerRowInput = zod.object({
  symbol: zod.string().trim().min(1).max(12),
  name: zod.string().max(200),
  call: LedgerCall,
  lean: text(200),
  confidence: text(40),
  dataGrade: text(4),
  industry: text(80),
  price: num,
  value: num,
  buyBelow: num,
  error: text(500),
  businessType: text(120),
  /** R17: where years 1–3 came from: Your forecast, Consensus or History. */
  forecastSource: text(40).optional(),
  /** R17: whose peers the comparison used: Your peers, Industry or None. */
  peerSource: text(20).optional(),
  /** R18: 12-month price target and expected total return behind the rating. */
  priceTarget: num.optional(),
  expectedReturnPct: num.optional(),
  costEquityPct: num.optional(),
  /** R20: recorded for the secondary tests (none of it changes a value or a call). Operating profit ÷ enterprise value
   *  and average return on capital (two-factor ranking), 12-month total return, the latest earnings release's
   *  market-adjusted price reaction (standard deviations, date and days before the valuation), and the count and
   *  names of earnings-quality flags. */
  ebitYield: num.optional(),
  roic: num.optional(),
  return12mPct: num.optional(),
  earningsFiled: text(10).optional(),
  earningsZ: num.optional(),
  earningsDaysAgo: num.optional(),
  accountingFlags: num.optional(),
  accountingFlagKeys: text(120).optional(),
  /** R20: true when the row was valued by code that records the fields above (so empty fields mean "no data", not
   *  "valued before R20"). */
  secondaryData: zod.boolean().optional(),
  /** Transient retries before this scan row completed; used only for operational reliability reporting. */
  retryAttempts: zod.number().int().min(0).max(20).nullable().optional(),
});
export type LedgerRowInput = zod.infer<typeof LedgerRowInput>;

export const RecordLedgerBody = zod.object({
  band: zod.enum(["all", "large", "small"]),
  modelVersion: zod.string().min(1).max(40),
  scannerRevision: zod.number().int().nonnegative(),
  scanStartedAt: zod.string().max(40).nullable(),
  scanFinishedAt: zod.string().max(40).nullable(),
  /** Companies the scan set out to value; must equal rows.length (only complete scans are recorded). */
  universeCount: zod.number().int().positive(),
  rows: zod.array(LedgerRowInput).min(1).max(12000),
});
export type RecordLedgerBody = zod.infer<typeof RecordLedgerBody>;

export const ScoreLedgerBody = zod.object({ limit: zod.number().int().min(1).max(200).optional() });

export const ResolveLedgerBody = zod.object({
  ledgerId: zod.number().int().positive(),
  /** Total return from the entry close to the end of the horizon, including final cash or shares received, %. */
  stockReturnPct: zod.number().finite().min(-100),
  note: zod.string().trim().min(5).max(500),
});

// R17: an analyst's review of one model Buy from a recorded scan. Recorded in the same append-only, hash-chained
// ledger under its own band ("review") and scored the same way, so reviewed decisions are tracked separately from the
// model's calls. The server takes the model's call, value, version and sources from the recorded scan row.
const answer = (min: number) => zod.string().trim().min(min).max(1500);
export const ReviewLedgerBody = zod.object({
  symbol: zod.string().trim().min(1).max(12),
  name: zod.string().max(200),
  /** Ledger id of the model's Buy being reviewed: the company's latest recorded scan call. */
  modelCallId: zod.number().int().positive(),
  /** Confirm keeps the Buy; Reject turns it into a Hold. */
  decision: zod.enum(["Confirm", "Reject"]),
  /** Today's price on the page (for reference; scoring starts from the next close). */
  price: zod.number().finite().positive(),
  checklist: zod.object({
    thesis: answer(20),
    priceImplies: answer(10),
    keyRisk: answer(10),
    filingsChecked: zod.literal(true),
    warningsReviewed: zod.literal(true),
  }),
  reviewer: zod.string().trim().max(60).nullable().optional(),
});
export type ReviewLedgerBody = zod.infer<typeof ReviewLedgerBody>;
