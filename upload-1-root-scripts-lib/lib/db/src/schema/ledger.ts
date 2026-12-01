import { doublePrecision, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

// R16 forward test. Every call from a completed monthly scan is recorded before its outcome exists. Rows are never
// edited or deleted: the API offers no route that changes them, a database trigger rejects UPDATE and DELETE, and each
// row carries a hash of its contents chained to the row before it, so any later change is detectable.
export const callLedgerTable = pgTable("call_ledger", {
  id: serial("id").primaryKey(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  /** Calendar month of the recording, YYYY-MM (UTC). One recording per band per month. */
  cohort: text("cohort").notNull(),
  band: text("band").notNull(),
  modelVersion: text("model_version").notNull(),
  scannerRevision: integer("scanner_revision").notNull(),
  scanStartedAt: text("scan_started_at"),
  scanFinishedAt: text("scan_finished_at"),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  /** Buy, Hold, Sell, No call (no supported value) or Failed (lookup failed). */
  callLabel: text("call_label").notNull(),
  lean: text("lean"),
  confidence: text("confidence"),
  dataGrade: text("data_grade"),
  industry: text("industry"),
  price: doublePrecision("price"),
  value: doublePrecision("value"),
  buyBelow: doublePrecision("buy_below"),
  detail: jsonb("detail").notNull(),
  prevHash: text("prev_hash").notNull(),
  rowHash: text("row_hash").notNull().unique(),
}, (t) => [index("call_ledger_cohort_idx").on(t.band, t.cohort)]);

// Outcomes are appended too. A later manual entry (final proceeds of a delisted company) supersedes an earlier
// "unresolved" row for the same call; nothing is overwritten.
export const callOutcomeTable = pgTable("call_outcome", {
  id: serial("id").primaryKey(),
  ledgerId: integer("ledger_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** scored (from price history), unresolved (no complete price history) or manual (entered with a source). */
  status: text("status").notNull(),
  horizonDays: integer("horizon_days").notNull(),
  entryDate: text("entry_date"),
  exitDate: text("exit_date"),
  stockReturnPct: doublePrecision("stock_return_pct"),
  benchmarkReturnPct: doublePrecision("benchmark_return_pct"),
  excessPct: doublePrecision("excess_pct"),
  note: text("note"),
}, (t) => [index("call_outcome_ledger_idx").on(t.ledgerId)]);

export type CallLedgerRow = typeof callLedgerTable.$inferSelect;
export type CallOutcomeRow = typeof callOutcomeTable.$inferSelect;
