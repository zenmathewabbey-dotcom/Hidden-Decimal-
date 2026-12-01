import { doublePrecision, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

// One row per saved valuation. Snapshots what was assumed and concluded so later
// results can be scored against it.
export const valuationJournalTable = pgTable("valuation_journal", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  cik: text("cik"),
  source: text("source").notNull(), // "filings" | "manual"
  price: doublePrecision("price").notNull(),
  benchmarkSymbol: text("benchmark_symbol"),
  benchmarkPrice: doublePrecision("benchmark_price"),
  valueLow: doublePrecision("value_low"),
  valueBase: doublePrecision("value_base"),
  valueHigh: doublePrecision("value_high"),
  buyBelow: doublePrecision("buy_below"),
  verdict: text("verdict").notNull(),
  startingGrowthPct: doublePrecision("starting_growth_pct"),
  operatingMarginPct: doublePrecision("operating_margin_pct"),
  targetMarginPct: doublePrecision("target_margin_pct"),
  stableRocPct: doublePrecision("stable_roc_pct"),
  waccPct: doublePrecision("wacc_pct"),
  exitMultiple: doublePrecision("exit_multiple"),
  revenueB: doublePrecision("revenue_b"),
  revenuePeriodEnd: text("revenue_period_end"),
  moatScore: integer("moat_score"),
  note: text("note"),
  assumptions: jsonb("assumptions").notNull(),
});

export type JournalEntry = typeof valuationJournalTable.$inferSelect;
export type NewJournalEntry = typeof valuationJournalTable.$inferInsert;
