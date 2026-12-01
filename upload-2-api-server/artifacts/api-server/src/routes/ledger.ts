import { Router, type IRouter, type Request, type Response } from "express";
import { asc, sql } from "drizzle-orm";
import { GetMetaLabelingDataResponse, RecordLedgerBody, ResolveLedgerBody, ReviewLedgerBody, ScoreLedgerBody } from "@workspace/api-zod";
import { bars } from "../lib/stock-valuation/history";
import {
  GENESIS, GIVE_UP_DAYS, HORIZON_DAYS, MAX_EXIT_GAP_DAYS, REVIEW_BAND, canonicalJson, forwardReturnFromBars, isMissingHistory, returnOverDates, reviewCall, rowHash, shiftDate, signalsOf, summarize, verifyChain,
  type LedgerPayload, type SummaryEntry,
} from "../lib/forward-ledger";

// R16 forward test: an append-only, hash-chained record of every call from a completed monthly scan, scored a year
// later against the S&P 500 (SPY). There is deliberately no route that edits or deletes a recorded call.

const router: IRouter = Router();
const BENCHMARK = "SPY";
/** Share of failed lookups above which a scan is refused (the protocol's rule, also checked in the browser). */
const MAX_FAILED_SHARE = 0.05;
const NO_DB = { error: "The forward test needs a database. Provision one in Replit, then run: pnpm --filter @workspace/db push" };

async function database() {
  try {
    const m = await import("@workspace/db");
    return m.db ? m : null; // a bundled module that failed to initialise once can come back without its exports
  } catch {
    return null;
  }
}
type Dbm = NonNullable<Awaited<ReturnType<typeof database>>>;

// Database-level guard: reject UPDATE and DELETE on recorded calls and outcomes. Installed once per process; if the
// database user cannot create triggers the ledger still works and the status route says the guard is missing.
let guards: Promise<"installed" | "unavailable"> | null = null;
function ensureGuards(dbm: Dbm) {
  guards ??= (async () => {
    try {
      // One statement per call (a prepared query cannot hold several).
      for (const statement of [
        `CREATE OR REPLACE FUNCTION forward_test_append_only() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forward-test records are append-only'; END; $$ LANGUAGE plpgsql`,
        `DROP TRIGGER IF EXISTS call_ledger_append_only ON call_ledger`,
        `CREATE TRIGGER call_ledger_append_only BEFORE UPDATE OR DELETE ON call_ledger FOR EACH ROW EXECUTE FUNCTION forward_test_append_only()`,
        `DROP TRIGGER IF EXISTS call_outcome_append_only ON call_outcome`,
        `CREATE TRIGGER call_outcome_append_only BEFORE UPDATE OR DELETE ON call_outcome FOR EACH ROW EXECUTE FUNCTION forward_test_append_only()`,
      ]) await dbm.db.execute(sql.raw(statement));
      return "installed" as const;
    } catch {
      guards = null; // retry on the next request (for example after the tables are pushed)
      return "unavailable" as const;
    }
  })();
  return guards;
}

const payloadOf = (r: Dbm["callLedgerTable"]["$inferSelect"]): LedgerPayload => ({
  recordedAt: r.recordedAt.toISOString(), cohort: r.cohort, band: r.band, modelVersion: r.modelVersion, scannerRevision: r.scannerRevision,
  scanStartedAt: r.scanStartedAt, scanFinishedAt: r.scanFinishedAt, symbol: r.symbol, name: r.name, callLabel: r.callLabel,
  lean: r.lean, confidence: r.confidence, dataGrade: r.dataGrade, industry: r.industry, price: r.price, value: r.value, buyBelow: r.buyBelow,
  detail: r.detail,
});

/** Latest outcome per call: manual beats scored beats unresolved. */
function latestOutcomes(rows: Dbm["callOutcomeTable"]["$inferSelect"][]) {
  const rank = { manual: 3, scored: 2, unresolved: 1 } as Record<string, number>;
  const best = new Map<number, (typeof rows)[number]>();
  for (const o of [...rows].sort((a, b) => a.id - b.id)) {
    const cur = best.get(o.ledgerId);
    if (!cur || (rank[o.status] ?? 0) >= (rank[cur.status] ?? 0)) best.set(o.ledgerId, o);
  }
  return best;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Turn database errors into a JSON message; a missing table means the schema has not been pushed yet. */
const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response): Promise<void> => {
  try {
    await fn(req, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    if (res.headersSent) return;
    res.status(500).json({ error: /does not exist/i.test(message)
      ? "The forward-test tables are missing. Run: pnpm --filter @workspace/db push"
      : `Forward-test database error: ${message}` });
  }
};

router.get("/ledger/status", handle(async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const guard = await ensureGuards(dbm);
  const rows = await dbm.db.select().from(dbm.callLedgerTable).orderBy(asc(dbm.callLedgerTable.id));
  const chain = verifyChain(rows.map((r) => ({ id: r.id, prevHash: r.prevHash, rowHash: r.rowHash, ...payloadOf(r) })));
  const cohorts = new Map<string, { cohort: string; band: string; modelVersion: string; recordedAt: string; counts: Record<string, number>; total: number }>();
  for (const r of rows) {
    const k = `${r.band}|${r.cohort}`;
    const c = cohorts.get(k) ?? { cohort: r.cohort, band: r.band, modelVersion: r.modelVersion, recordedAt: r.recordedAt.toISOString(), counts: {}, total: 0 };
    c.counts[r.callLabel] = (c.counts[r.callLabel] ?? 0) + 1;
    c.total += 1;
    cohorts.set(k, c);
  }
  const scanRows = rows.filter((r) => r.band !== REVIEW_BAND);
  const retryRows = scanRows.map((r) => {
    const detail = r.detail && typeof r.detail === "object" ? r.detail as { retryAttempts?: unknown } : {};
    return typeof detail.retryAttempts === "number" && Number.isInteger(detail.retryAttempts) && detail.retryAttempts >= 0
      ? detail.retryAttempts
      : null;
  });
  const scanReliability = {
    recordedRuns: new Set(scanRows.map((r) => `${r.band}|${r.cohort}`)).size,
    recordedRows: scanRows.length,
    dataFailures: scanRows.filter((r) => r.callLabel === "Failed").length,
    valuationNoCalls: scanRows.filter((r) => r.callLabel === "No call").length,
    retryAttempts: retryRows.reduce<number>((sum, value) => sum + (value ?? 0), 0),
    retryTrackedRows: retryRows.filter((value) => value !== null).length,
    latestRecordedAt: scanRows.reduce<string | null>((latest, r) => !latest || r.recordedAt.toISOString() > latest ? r.recordedAt.toISOString() : latest, null),
  };
  res.json({ guard, chain, horizonDays: HORIZON_DAYS, benchmark: BENCHMARK, cohorts: [...cohorts.values()], scanReliability });
}));

router.post("/ledger/record", handle(async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const parsed = RecordLedgerBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "The scan could not be recorded: some fields are missing or invalid." }); return; }
  const body = parsed.data;
  if (body.rows.length !== body.universeCount) {
    res.status(400).json({ error: `Only complete scans are recorded: ${body.rows.length} results for ${body.universeCount} companies. Finish or resume the scan first.` });
    return;
  }
  const failed = body.rows.filter((r) => r.call === "Failed").length;
  if (failed / body.rows.length > MAX_FAILED_SHARE) {
    res.status(400).json({ error: `${failed} of ${body.rows.length} lookups failed. Retry the failed companies on the Scanner before recording (limit ${MAX_FAILED_SHARE * 100}%).` });
    return;
  }
  const symbols = new Set(body.rows.map((r) => r.symbol.toUpperCase()));
  if (symbols.size !== body.rows.length) { res.status(400).json({ error: "The scan contains duplicate tickers; rescan before recording." }); return; }
  await ensureGuards(dbm);
  const recordedAt = new Date();
  const cohort = recordedAt.toISOString().slice(0, 7);
  try {
    const inserted = await dbm.db.transaction(async (tx) => {
      // One writer at a time keeps the hash chain linear.
      await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
      const existing = await tx.select({ id: dbm.callLedgerTable.id }).from(dbm.callLedgerTable)
        .where(sql`${dbm.callLedgerTable.band} = ${body.band} and ${dbm.callLedgerTable.cohort} = ${cohort}`).limit(1);
      if (existing.length) throw Object.assign(new Error(`The ${body.band} scan for ${cohort} is already recorded. The protocol allows one recording per band per month.`), { status: 409 });
      const last = await tx.select({ rowHash: dbm.callLedgerTable.rowHash }).from(dbm.callLedgerTable).orderBy(sql`${dbm.callLedgerTable.id} desc`).limit(1);
      let prev = last[0]?.rowHash ?? GENESIS;
      const values = body.rows.map((r) => {
        const detail = JSON.parse(JSON.stringify(r)) as unknown; // exactly what will be stored and re-hashed later
        const payload: LedgerPayload = {
          recordedAt: recordedAt.toISOString(), cohort, band: body.band, modelVersion: body.modelVersion, scannerRevision: body.scannerRevision,
          scanStartedAt: body.scanStartedAt, scanFinishedAt: body.scanFinishedAt, symbol: r.symbol.toUpperCase(), name: r.name, callLabel: r.call,
          lean: r.lean, confidence: r.confidence, dataGrade: r.dataGrade, industry: r.industry, price: r.price, value: r.value, buyBelow: r.buyBelow, detail,
        };
        const hash = rowHash(prev, payload);
        const row = { ...payload, recordedAt, prevHash: prev, rowHash: hash };
        prev = hash;
        return row;
      });
      for (let i = 0; i < values.length; i += 500) await tx.insert(dbm.callLedgerTable).values(values.slice(i, i + 500));
      return values.length;
    });
    res.status(201).json({ recorded: inserted, cohort, band: body.band, recordedAt: recordedAt.toISOString() });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "The scan could not be recorded." });
  }
}));

// R17: an analyst's review of a model Buy, one per company per month. Only the company's latest recorded scan call can
// be reviewed, and only if it is a Buy from the last REVIEW_WINDOW_DAYS days, so the review track measures reviews of
// the model's calls, not of inputs edited on the page. Recorded permanently in the same chain and scored a year later
// like any call; results are reported as their own track ("review"), beside the model's.
const REVIEW_WINDOW_DAYS = 45;
type LedgerRow = Dbm["callLedgerTable"]["$inferSelect"];
const reviewable = (r: LedgerRow | null) => !!r && r.callLabel === "Buy" && Date.now() - r.recordedAt.getTime() <= REVIEW_WINDOW_DAYS * 86400000;
const reviewedCallId = (detail: unknown) => (detail && typeof detail === "object" ? (detail as { modelCallId?: unknown }).modelCallId : undefined);
const modelCallView = (r: LedgerRow | null, reviewedIds: Set<unknown>) => (r ? { id: r.id, cohort: r.cohort, band: r.band, recordedAt: r.recordedAt.toISOString(), call: r.callLabel, modelVersion: r.modelVersion,
  price: r.price, value: r.value, buyBelow: r.buyBelow, reviewed: reviewedIds.has(r.id), reviewable: reviewable(r) && !reviewedIds.has(r.id) } : null);

router.post("/ledger/review", handle(async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const parsed = ReviewLedgerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "The review could not be recorded: answer every question (the thesis in 20 to 1,500 characters, the others in 10 to 1,500) and confirm both checks." });
    return;
  }
  const b = parsed.data;
  const symbol = b.symbol.toUpperCase();
  await ensureGuards(dbm);
  const recordedAt = new Date();
  const cohort = recordedAt.toISOString().slice(0, 7);
  const t = dbm.callLedgerTable;
  try {
    const call = await dbm.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
      const latest = (await tx.select().from(t).where(sql`${t.symbol} = ${symbol} and ${t.band} <> ${REVIEW_BAND}`).orderBy(sql`${t.id} desc`).limit(1))[0] ?? null;
      if (!latest || latest.id !== b.modelCallId || !reviewable(latest)) {
        throw Object.assign(new Error(`Only a Buy from ${symbol}'s latest recorded scan (within ${REVIEW_WINDOW_DAYS} days) can be reviewed${latest ? `; its latest recorded call is ${latest.callLabel} (${latest.cohort})` : "; it has no recorded call"}.`), { status: 409 });
      }
      // One review per model call (so a later look cannot replace an earlier decision) and one per company per month.
      const prior = await tx.select({ cohort: t.cohort, detail: t.detail }).from(t).where(sql`${t.band} = ${REVIEW_BAND} and ${t.symbol} = ${symbol}`);
      if (prior.some((r) => reviewedCallId(r.detail) === latest.id)) throw Object.assign(new Error(`This ${latest.cohort} Buy for ${symbol} was already reviewed. Reviews are permanent; the next recorded Buy can be reviewed.`), { status: 409 });
      if (prior.some((r) => r.cohort === cohort)) throw Object.assign(new Error(`${symbol} was already reviewed in ${cohort}. Reviews are permanent; the next one can be made next month.`), { status: 409 });
      const last = await tx.select({ rowHash: t.rowHash }).from(t).orderBy(sql`${t.id} desc`).limit(1);
      const prev = last[0]?.rowHash ?? GENESIS;
      const scanDetail = (latest.detail ?? {}) as { forecastSource?: string | null; peerSource?: string | null };
      const detail = JSON.parse(JSON.stringify({ modelCallId: latest.id, modelBand: latest.band, modelCohort: latest.cohort, modelPrice: latest.price, decision: b.decision,
        checklist: b.checklist, reviewer: b.reviewer ?? null, forecastSource: scanDetail.forecastSource ?? null, peerSource: scanDetail.peerSource ?? null })) as unknown;
      const payload: LedgerPayload = {
        recordedAt: recordedAt.toISOString(), cohort, band: REVIEW_BAND, modelVersion: latest.modelVersion, scannerRevision: latest.scannerRevision, scanStartedAt: null, scanFinishedAt: null,
        symbol, name: b.name || latest.name, callLabel: reviewCall(b.decision), lean: null, confidence: latest.confidence, dataGrade: latest.dataGrade, industry: latest.industry,
        price: b.price, value: latest.value, buyBelow: latest.buyBelow, detail,
      };
      await tx.insert(t).values({ ...payload, recordedAt, prevHash: prev, rowHash: rowHash(prev, payload) });
      return payload.callLabel;
    });
    res.status(201).json({ symbol, cohort, call, recordedAt: recordedAt.toISOString() });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "The review could not be recorded." });
  }
}));

router.get("/ledger/reviews", handle(async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const symbol = String(req.query.symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,12}$/.test(symbol)) { res.status(400).json({ error: "Give a ticker, e.g. ?symbol=AAPL." }); return; }
  const t = dbm.callLedgerTable;
  const rows = await dbm.db.select().from(t).where(sql`${t.symbol} = ${symbol}`).orderBy(asc(t.id));
  const latest = [...rows].reverse().find((r) => r.band !== REVIEW_BAND) ?? null;
  const reviewedIds = new Set(rows.filter((r) => r.band === REVIEW_BAND).map((r) => reviewedCallId(r.detail)));
  res.json({ symbol, reviewWindowDays: REVIEW_WINDOW_DAYS, modelCall: modelCallView(latest, reviewedIds),
    reviews: rows.filter((r) => r.band === REVIEW_BAND).map((r) => ({ id: r.id, recordedAt: r.recordedAt.toISOString(), cohort: r.cohort, call: r.callLabel, price: r.price, value: r.value, modelVersion: r.modelVersion, detail: r.detail })) });
}));

router.post("/ledger/score", handle(async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const parsed = ScoreLedgerBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid scoring request." }); return; }
  const limit = parsed.data.limit ?? 25;
  const now = today();
  const ledger = await dbm.db.select().from(dbm.callLedgerTable).orderBy(asc(dbm.callLedgerTable.id));
  const done = latestOutcomes(await dbm.db.select().from(dbm.callOutcomeTable));
  // Only calls whose holding period has certainly ended, and only once.
  const due = ledger.filter((r) => ["Buy", "Hold", "Sell"].includes(r.callLabel) && !done.has(r.id)
    && shiftDate(r.recordedAt.toISOString().slice(0, 10), HORIZON_DAYS + MAX_EXIT_GAP_DAYS + 7) <= now);
  const spyCache = new Map<string, Awaited<ReturnType<typeof bars>>>();
  let scored = 0, unresolved = 0, retryLater = 0, attempts = 0;
  for (const r of due) {
    // Bounded work per request; temporary failures do not stop later calls from being scored.
    if (scored + unresolved >= limit || attempts >= limit * 4) break;
    attempts += 1;
    const recordedDate = r.recordedAt.toISOString().slice(0, 10);
    const window: [string, string] = [shiftDate(recordedDate, -3), shiftDate(recordedDate, HORIZON_DAYS + 30)];
    // Long after the holding period, a history that still cannot be priced goes to manual resolution.
    const giveUp = shiftDate(recordedDate, HORIZON_DAYS + MAX_EXIT_GAP_DAYS + GIVE_UP_DAYS) <= now;
    let spy = spyCache.get(recordedDate);
    if (!spy) {
      try { spy = await bars(BENCHMARK, ...window, "1d"); spyCache.set(recordedDate, spy); } catch { retryLater += 1; continue; }
    }
    const spyEntry = [...spy].sort((x, y) => x.date.localeCompare(y.date)).find((x) => x.date > recordedDate)?.date ?? null;
    if (!spyEntry) { retryLater += 1; continue; }
    const markUnresolved = async (note: string) => {
      await dbm.db.insert(dbm.callOutcomeTable).values({ ledgerId: r.id, status: "unresolved", horizonDays: HORIZON_DAYS, entryDate: spyEntry, note });
      unresolved += 1;
    };
    let stockBars: Awaited<ReturnType<typeof bars>>;
    try {
      stockBars = await bars(r.symbol, ...window, "1d");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isMissingHistory(msg)) await markUnresolved(`No price history under ${r.symbol}: delisted or renamed. Enter the final proceeds by hand.`);
      else if (giveUp) await markUnresolved(`Price history could not be retrieved ${GIVE_UP_DAYS} days after the holding period ended (${msg}). Enter the total return by hand.`);
      else retryLater += 1;
      continue;
    }
    const stock = forwardReturnFromBars(stockBars, recordedDate, now);
    if (stock.status === "pending") {
      if (giveUp) await markUnresolved("The price history does not cover the holding period. Enter the total return by hand.");
      else retryLater += 1;
      continue;
    }
    if (stock.status === "unresolved") { await markUnresolved(stock.reason); continue; }
    // The benchmark over exactly the stock's own entry and exit dates.
    const spyReturn = returnOverDates(spy, stock.entryDate, stock.exitDate);
    if (spyReturn == null) { retryLater += 1; continue; }
    const excess = ((1 + stock.returnPct / 100) / (1 + spyReturn / 100) - 1) * 100;
    await dbm.db.insert(dbm.callOutcomeTable).values({ ledgerId: r.id, status: "scored", horizonDays: HORIZON_DAYS, entryDate: stock.entryDate, exitDate: stock.exitDate,
      stockReturnPct: stock.returnPct, benchmarkReturnPct: spyReturn, excessPct: excess });
    scored += 1;
  }
  res.json({ scored, unresolved, retryLater, remaining: Math.max(0, due.length - scored - unresolved) });
}));

router.post("/ledger/resolve", handle(async (req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const parsed = ResolveLedgerBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Enter the total return (at least −100%) and a note naming the source of the final proceeds." }); return; }
  const { ledgerId, stockReturnPct, note } = parsed.data;
  const outcomes = latestOutcomes(await dbm.db.select().from(dbm.callOutcomeTable).where(sql`${dbm.callOutcomeTable.ledgerId} = ${ledgerId}`));
  const current = outcomes.get(ledgerId);
  if (!current || current.status !== "unresolved" || !current.entryDate) {
    res.status(409).json({ error: "Only calls marked unresolved can be completed by hand." });
    return;
  }
  // The benchmark return over the same holding period, from the entry close.
  try {
    const entry = current.entryDate;
    const spy = forwardReturnFromBars(await bars(BENCHMARK, shiftDate(entry, -3), shiftDate(entry, HORIZON_DAYS + 30), "1d"), shiftDate(entry, -1), today());
    if (spy.status !== "scored") { res.status(409).json({ error: "The benchmark period has not finished yet." }); return; }
    const excess = ((1 + stockReturnPct / 100) / (1 + spy.returnPct / 100) - 1) * 100;
    await dbm.db.insert(dbm.callOutcomeTable).values({ ledgerId, status: "manual", horizonDays: HORIZON_DAYS, entryDate: spy.entryDate, exitDate: spy.exitDate,
      stockReturnPct, benchmarkReturnPct: spy.returnPct, excessPct: excess, note });
    res.status(201).json({ ledgerId, excessPct: excess });
  } catch (error) {
    res.status(502).json({ error: `Benchmark history unavailable: ${error instanceof Error ? error.message : "unknown error"}` });
  }
}));

router.get("/ledger/results", handle(async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const ledger = await dbm.db.select().from(dbm.callLedgerTable).orderBy(asc(dbm.callLedgerTable.id));
  const outcomes = latestOutcomes(await dbm.db.select().from(dbm.callOutcomeTable));
  const entries: SummaryEntry[] = ledger.map((r) => {
    const o = outcomes.get(r.id);
    return { cohort: r.cohort, band: r.band, modelVersion: r.modelVersion, callLabel: r.callLabel, price: r.price, value: r.value,
      outcome: o ? { status: o.status as "scored" | "unresolved" | "manual", excessPct: o.excessPct } : null,
      symbol: r.symbol, signals: signalsOf(r.detail) };
  });
  const unresolved = ledger.filter((r) => outcomes.get(r.id)?.status === "unresolved")
    .map((r) => ({ ledgerId: r.id, symbol: r.symbol, name: r.name, cohort: r.cohort, call: r.callLabel, entryDate: outcomes.get(r.id)!.entryDate, note: outcomes.get(r.id)!.note }));
  res.json({ asOf: today(), horizonDays: HORIZON_DAYS, benchmark: BENCHMARK, ...summarize(entries, today()), unresolved });
}));

router.get("/ledger/meta-label-data", handle(async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const ledger = await dbm.db.select().from(dbm.callLedgerTable).orderBy(asc(dbm.callLedgerTable.id));
  const outcomes = latestOutcomes(await dbm.db.select().from(dbm.callOutcomeTable));
  const number = (object: unknown, key: string): number | null => {
    if (!object || typeof object !== "object") return null;
    const value = (object as Record<string, unknown>)[key];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const entries = ledger.filter((row) => row.callLabel === "Buy" && row.band === "large").map((row) => {
    const detail = row.detail as Record<string, unknown>;
    const signals = signalsOf(detail);
    const outcome = outcomes.get(row.id);
    const status = outcome?.status === "scored" || outcome?.status === "manual" || outcome?.status === "unresolved"
      ? outcome.status : "pending";
    return {
      id: row.id, recordedAt: row.recordedAt.toISOString(), cohort: row.cohort, modelVersion: row.modelVersion,
      band: row.band, callLabel: row.callLabel, confidence: row.confidence, dataGrade: row.dataGrade,
      price: row.price, value: row.value, expectedReturnPct: number(detail, "expectedReturnPct"),
      ebitYield: signals?.ebitYield ?? null, roic: signals?.roic ?? null, return12mPct: signals?.return12mPct ?? null,
      earningsZ: signals?.earningsZ ?? null, earningsDaysAgo: signals?.earningsDaysAgo ?? null, accountingFlags: signals?.accountingFlags ?? null,
      outcomeStatus: status, outcomeExcessPct: outcome?.excessPct ?? null, outcomeExitDate: outcome?.exitDate ?? null,
    };
  });
  res.json(GetMetaLabelingDataResponse.parse({ asOf: today(), horizonDays: HORIZON_DAYS, benchmark: BENCHMARK, entries }));
}));

const csvCell = (v: unknown) => {
  const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get("/ledger.csv", handle(async (_req, res): Promise<void> => {
  const dbm = await database();
  if (!dbm) { res.status(503).json(NO_DB); return; }
  const ledger = await dbm.db.select().from(dbm.callLedgerTable).orderBy(asc(dbm.callLedgerTable.id));
  const outcomes = latestOutcomes(await dbm.db.select().from(dbm.callOutcomeTable));
  const head = ["id", "recorded_at", "cohort", "band", "model_version", "symbol", "name", "call", "data_grade", "confidence", "price", "value", "buy_below",
    "outcome_status", "entry_date", "exit_date", "stock_return_pct", "spy_return_pct", "excess_pct", "outcome_note", "detail_json", "prev_hash", "row_hash"];
  const lines = ledger.map((r) => {
    const o = outcomes.get(r.id);
    return [r.id, r.recordedAt, r.cohort, r.band, r.modelVersion, r.symbol, r.name, r.callLabel, r.dataGrade, r.confidence, r.price, r.value, r.buyBelow,
      o?.status, o?.entryDate, o?.exitDate, o?.stockReturnPct, o?.benchmarkReturnPct, o?.excessPct, o?.note, canonicalJson(r.detail), r.prevHash, r.rowHash].map(csvCell).join(",");
  });
  res.setHeader("content-type", "text/csv; charset=utf-8");
  res.setHeader("content-disposition", `attachment; filename="forward-test-ledger-${today()}.csv"`);
  res.send([head.join(","), ...lines].join("\n") + "\n");
}));

export default router;
