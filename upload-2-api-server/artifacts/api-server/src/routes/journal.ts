import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { CreateJournalEntryBody, JournalIdParams } from "@workspace/api-zod";
import { getPrice } from "../lib/stock-valuation/price";
import { extractFundamentals, fetchCompanyFacts, lookupCik } from "../lib/stock-valuation/sec";
import { extractProfile } from "../lib/stock-valuation/profile";
import { calibrate, scoreValuation, type CurrentFacts } from "../lib/stock-valuation/scorecard";

const router: IRouter = Router();
const BENCHMARK = "SPY";

// Load the database lazily so the rest of the API (ticker lookup) still works
// when no database has been provisioned yet.
async function database() {
  try {
    const m = await import("@workspace/db");
    return m.db ? m : null; // a bundled module that failed to initialise once can come back without its exports
  } catch {
    return null;
  }
}
const NO_DB = { error: "The valuation journal needs a database. Provision one in Replit, then run: pnpm --filter @workspace/db push" };

async function safePrice(symbol: string) {
  try {
    return (await getPrice(symbol)).price;
  } catch {
    return null;
  }
}

router.get("/journal", async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) {
    res.status(503).json(NO_DB);
    return;
  }
  const { db, valuationJournalTable } = dbm;
  const rows = await db.select().from(valuationJournalTable).orderBy(desc(valuationJournalTable.createdAt)).limit(500);
  res.json(rows);
});

router.post("/journal", async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) {
    res.status(503).json(NO_DB);
    return;
  }
  const { db, valuationJournalTable } = dbm;
  const parsed = CreateJournalEntryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "The valuation could not be saved: some fields are missing or invalid." });
    return;
  }
  const body = parsed.data;
  const [row] = await db
    .insert(valuationJournalTable)
    .values({ ...body, symbol: body.symbol.toUpperCase(), benchmarkSymbol: BENCHMARK, benchmarkPrice: await safePrice(BENCHMARK) })
    .returning();
  res.status(201).json(row);
});

router.delete("/journal/:id", async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) {
    res.status(503).json(NO_DB);
    return;
  }
  const { db, valuationJournalTable } = dbm;
  const parsed = JournalIdParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid journal entry." });
    return;
  }
  await db.delete(valuationJournalTable).where(eq(valuationJournalTable.id, parsed.data.id));
  res.status(204).end();
});

router.get("/journal/scorecard", async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) {
    res.status(503).json(NO_DB);
    return;
  }
  const { db, valuationJournalTable } = dbm;
  const rows = await db.select().from(valuationJournalTable).orderBy(desc(valuationJournalTable.createdAt)).limit(500);
  const benchmarkPrice = await safePrice(BENCHMARK);
  const cache = new Map<string, CurrentFacts>();
  const warnings: string[] = [];

  for (const symbol of [...new Set(rows.map((r) => r.symbol))]) {
    const facts: CurrentFacts = { price: await safePrice(symbol), benchmarkPrice, revenueB: null, revenuePeriodEnd: null, latestMarginPct: null, latestMarginPeriodEnd: null };
    try {
      const company = await lookupCik(symbol);
      if (company) {
        const cf = await fetchCompanyFacts(company.cik);
        const fundamentals = extractFundamentals(cf);
        if (fundamentals.revenue) {
          facts.revenueB = fundamentals.revenue.value / 1e9;
          facts.revenuePeriodEnd = fundamentals.revenue.periodEnd;
        }
        const profile = extractProfile(cf, fundamentals.shares?.value ?? null);
        const lastMargin = profile.operatingMarginHistory.at(-1);
        if (lastMargin) {
          facts.latestMarginPct = lastMargin.value;
          facts.latestMarginPeriodEnd = lastMargin.end;
        }
      }
    } catch (error) {
      warnings.push(`${symbol}: latest filings unavailable (${error instanceof Error ? error.message : "unknown error"}).`);
    }
    cache.set(symbol, facts);
  }

  const scored = rows.map((r) => scoreValuation(r, cache.get(r.symbol)!));
  res.json({ asOf: new Date().toISOString(), benchmark: BENCHMARK, entries: scored, calibration: calibrate(scored), warnings });
});

export default router;
