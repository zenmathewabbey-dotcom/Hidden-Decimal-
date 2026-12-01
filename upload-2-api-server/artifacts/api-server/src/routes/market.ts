import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { GetCurrentMarketPricesQueryParams, GetCurrentMarketPricesResponse, GetMacroValuationInputsResponse } from "@workspace/api-zod";
import { buildMarketContext, degradedMarketContext } from "../lib/stock-valuation/market";
import { currentImpliedErp } from "../lib/stock-valuation/erp";
import { riskFreeRate } from "../lib/stock-valuation/riskfree";
import { adjustEntryPriceForSplits, bars, entryDateStatus, parseAsOf, priceOn, shift, totalReturnSince, riskOf } from "../lib/stock-valuation/history";
import { getPrice } from "../lib/stock-valuation/price";
import { fetchCompanyFacts, lookupCik } from "../lib/stock-valuation/sec";
import { extractProfile } from "../lib/stock-valuation/profile";
import { universe, type ScanBand } from "../lib/stock-valuation/universe";
import { universeAsOf } from "../lib/stock-valuation/pit-universe";

const router: IRouter = Router();
const TICKER = /^[A-Z0-9.-]{1,10}$/;

router.get("/market/current-prices", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const parsed = GetCurrentMarketPricesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide comma-separated ticker symbols." });
    return;
  }
  const symbols = parsed.data.symbols.split(",").map((symbol) => symbol.trim().toUpperCase());
  if (symbols.length > 25 || symbols.some((symbol) => !TICKER.test(symbol)) || new Set(symbols).size !== symbols.length) {
    res.status(400).json({ error: "Provide up to 25 unique valid ticker symbols." });
    return;
  }

  const prices: { symbol: string; price: number | null; asOf: string | null; error: string | null }[] = new Array(symbols.length);
  let next = 0;
  const worker = async () => {
    while (next < symbols.length) {
      const index = next++;
      const symbol = symbols[index];
      try {
        const quote = await getPrice(symbol);
        prices[index] = { symbol, price: quote.price, asOf: quote.asOf, error: null };
      } catch (error) {
        prices[index] = { symbol, price: null, asOf: null, error: error instanceof Error ? error.message : "Price unavailable." };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, symbols.length) }, () => worker()));
  res.json(GetCurrentMarketPricesResponse.parse({ prices, retrievedAt: new Date() }));
});

router.get("/macro-valuation-inputs", async (_req, res): Promise<void> => {
  const [riskFree, erp] = await Promise.all([riskFreeRate(), currentImpliedErp()]);
  res.json(GetMacroValuationInputsResponse.parse({ riskFree, erp }));
});

type UniverseTask = {
  id: string;
  status: "running" | "completed" | "failed";
  phase: "float-data" | "company-filings" | "complete";
  done: number;
  total: number;
  percent: number;
  detail: string;
  updatedAt: number;
  result?: Awaited<ReturnType<typeof universeAsOf>>;
  error?: string;
};
const universeTasks = new Map<string, UniverseTask>();
const pruneUniverseTasks = () => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, task] of universeTasks) {
    if (task.status !== "running" && task.updatedAt < cutoff) universeTasks.delete(id);
  }
  while (universeTasks.size > 100) {
    const oldest = [...universeTasks.values()].find((task) => task.status !== "running");
    if (!oldest) break;
    universeTasks.delete(oldest.id);
  }
};

// Lightweight S&P 500 ETF price for tracked-stock return comparisons.
router.get("/market/benchmark-price", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const asOf = req.query.asOf;
  try {
    if (asOf === undefined) {
      const quote = await getPrice("SPY");
      res.json({ symbol: "SPY", price: quote.price, asOf: quote.asOf });
      return;
    }
    const timestamp = typeof asOf === "string" ? Date.parse(`${asOf}T00:00:00Z`) : NaN;
    if (typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
        !Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== asOf ||
        timestamp > Date.now()) {
      res.status(400).json({ error: "Enter a valid date (YYYY-MM-DD)." });
      return;
    }
    const bar = await priceOn("SPY", asOf);
    res.json({ symbol: "SPY", price: bar.close, asOf: bar.date });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "S&P 500 price unavailable." });
  }
});

// Re-express the tracked purchase price in today's share units after splits.
router.get("/market/adjusted-entry-price", async (req, res): Promise<void> => {
  const symbol = typeof req.query.symbol === "string" ? req.query.symbol.toUpperCase() : "";
  const asOf = typeof req.query.asOf === "string" ? req.query.asOf : "";
  const price = typeof req.query.price === "string" ? Number(req.query.price) : NaN;
  const today = new Date().toISOString().slice(0, 10);
  const timestamp = Date.parse(`${asOf}T00:00:00Z`);
  if (!TICKER.test(symbol) || !Number.isFinite(price) || price <= 0
      || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(timestamp)
      || new Date(timestamp).toISOString().slice(0, 10) !== asOf || asOf > today) {
    res.status(400).json({ error: "Provide a valid symbol, positive entry price, and entry date." });
    return;
  }
  try {
    const adjustedPrice = await adjustEntryPriceForSplits(symbol, price, asOf);
    res.json({ symbol, price: adjustedPrice, asOf });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Split-adjusted entry price unavailable." });
  }
});

// Daily total return for an equal-weighted portfolio versus SPY.
router.get("/market/tracked-portfolio-performance", async (req, res): Promise<void> => {
  let holdings: { symbol: string; addedAt: string }[];
  try {
    holdings = JSON.parse(String(req.query.holdings ?? "")) as typeof holdings;
  } catch {
    res.status(400).json({ error: "Provide tracked holdings as a JSON array." });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(`${date}T00:00:00Z`))
    && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
    && date >= "2010-01-01" && date <= today;
  if (!Array.isArray(holdings) || holdings.length < 1 || holdings.length > 30
    || holdings.some((item) => !item || typeof item.symbol !== "string" || !TICKER.test(item.symbol)
      || typeof item.addedAt !== "string" || !validDate(item.addedAt.slice(0, 10)))
    || new Set(holdings.map((item) => item.symbol)).size !== holdings.length) {
    res.status(400).json({ error: "Provide 1–30 unique tracked stocks with valid added dates from 2010 through today." });
    return;
  }
  try {
    const from = holdings.map((item) => item.addedAt.slice(0, 10)).sort()[0];
    const historyFrom = shift(from, -10);
    const [spyBars, ...holdingBars] = await Promise.all([
      bars("SPY", historyFrom, today, "1d"),
      ...holdings.map((item) => bars(item.symbol, historyFrom, today, "1d")),
    ]);
    const portfolioStartDate = spyBars.filter((bar) => bar.date <= from).at(-1)?.date;
    const spyAnchor = portfolioStartDate ? spyBars.find((bar) => bar.date === portfolioStartDate) : undefined;
    if (!portfolioStartDate || !spyAnchor) {
      res.status(502).json({ error: "No S&P 500 price is available for the portfolio start date." });
      return;
    }
    const dayMap = (rows: typeof spyBars) => {
      const result = new Map<string, typeof rows[number]>();
      for (const row of rows) result.set(row.date, row);
      return result;
    };
    const portfolioBySymbol = holdings.map((item, index) => ({
      ...item,
      anchor: holdingBars[index].filter((row) => row.date <= item.addedAt.slice(0, 10)).at(-1) ?? null,
      byDay: dayMap(holdingBars[index]),
      lastClose: 0,
    }));
    if (portfolioBySymbol.some((item) => !item.anchor)) {
      res.status(502).json({ error: "A tracked stock has no price on or before its added date." });
      return;
    }
    const points = [{ date: portfolioStartDate!, portfolioPct: 0, benchmarkPct: 0 }];
    let portfolioIndex = 1;
    for (const spyBar of spyBars) {
      if (spyBar.date <= portfolioStartDate) continue;
      const dailyFactors: number[] = [];
      for (const holding of portfolioBySymbol) {
        if (holding.addedAt.slice(0, 10) > spyBar.date) continue;
        const current = holding.byDay.get(spyBar.date);
        if (!current) {
          dailyFactors.push(1);
          continue;
        }
        const priorClose = holding.lastClose || holding.anchor!.adjClose;
        dailyFactors.push(current.adjClose / priorClose);
        holding.lastClose = current.adjClose;
      }
      if (dailyFactors.length) {
        portfolioIndex *= dailyFactors.reduce((sum, factor) => sum + factor, 0) / dailyFactors.length;
      }
      points.push({
        date: spyBar.date,
        portfolioPct: (portfolioIndex - 1) * 100,
        benchmarkPct: (spyBar.adjClose / spyAnchor.adjClose - 1) * 100,
      });
    }
    res.json({
      holdings: holdings.map((item) => item.symbol),
      benchmark: "SPY",
      from: portfolioStartDate,
      trackedSince: from,
      through: spyBars.at(-1)?.date ?? portfolioStartDate,
      points,
    });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Tracked-portfolio performance history unavailable." });
  }
});

router.get("/market-context", async (req, res): Promise<void> => {
  const symbol = String(req.query.symbol ?? "").trim().toUpperCase();
  if (!TICKER.test(symbol)) {
    res.status(400).json({ error: "Enter a valid ticker symbol." });
    return;
  }
  const peers = String(req.query.peers ?? "")
    .split(/[\s,]+/)
    .map((p) => p.trim().toUpperCase())
    .filter((p) => TICKER.test(p) && p !== symbol);
  const asOf = req.query.asOf === undefined ? null : parseAsOf(req.query.asOf);
  if (req.query.asOf !== undefined && !asOf) {
    res.status(400).json({ error: "The as-of date must be a past date (YYYY-MM-DD) after 2010." });
    return;
  }
  try {
    res.json(await buildMarketContext(symbol, peers, 10, asOf));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    // SIC, peers, and segments are secondary to the quote. In particular, a shared
    // SEC 403 cooldown must not make an independently successful quote look unloaded.
    res.json(await degradedMarketContext(symbol, reason, asOf));
  }
});

// Scanner universe: NYSE / Nasdaq companies in a size band (by the public float reported on 10-K covers).
router.get("/scan/universe", async (req, res): Promise<void> => {
  const band = String(req.query.band ?? "");
  if (band !== "all" && band !== "large" && band !== "small") {
    res.status(400).json({ error: "Choose band=all, band=large or band=small." });
    return;
  }
  try {
    res.json(await universe(band as ScanBand));
  } catch (error) {
    res.status(502).json({ error: `Company list unavailable: ${error instanceof Error ? error.message : "unknown error"}` });
  }
});

// Point-in-time backtest universe: companies in a size band as of a past date. n=0 requests the full band;
// positive n returns a fixed random sample.
router.get("/backtest/universe", async (req, res): Promise<void> => {
  const date = parseAsOf(req.query.date);
  const band = String(req.query.band ?? "large");
  const n = Number(req.query.n ?? 40);
  if (!date || (band !== "all" && band !== "large" && band !== "small") || !Number.isInteger(n) || n < 0 || n > 200) {
    res.status(400).json({ error: "Give a past date (YYYY-MM-DD), band=large, small or all, and n=0 for the full band or 1 to 200 for a sample." });
    return;
  }
  try {
    res.json(await universeAsOf(date, band as ScanBand, n));
  } catch (error) {
    res.status(502).json({ error: `Point-in-time universe unavailable: ${error instanceof Error ? error.message : "unknown error"}` });
  }
});

// Full point-in-time universe preparation runs as a background task so callers can poll real progress
// rather than holding one long request open while every SEC filing index is checked.
router.post("/backtest/universe-jobs", (req, res): void => {
  const date = parseAsOf(req.body?.date);
  const band = String(req.body?.band ?? "large");
  const n = Number(req.body?.n ?? 0);
  if (!date || (band !== "all" && band !== "large" && band !== "small") || !Number.isInteger(n) || n < 0 || n > 200) {
    res.status(400).json({ error: "Give a past date (YYYY-MM-DD), band=large, small or all, and n=0 for the full band or 1 to 200 for a sample." });
    return;
  }
  pruneUniverseTasks();
  const id = randomUUID();
  const task: UniverseTask = { id, status: "running", phase: "float-data", done: 0, total: 1, percent: 0, detail: "Starting historical SEC data lookup", updatedAt: Date.now() };
  universeTasks.set(id, task);
  void universeAsOf(date, band as ScanBand, n, (progress) => {
    task.phase = progress.phase;
    task.done = progress.done;
    task.total = progress.total;
    task.percent = progress.phase === "float-data"
      ? Math.round((progress.done / Math.max(1, progress.total)) * 15)
      : 15 + Math.round((progress.done / Math.max(1, progress.total)) * 84);
    task.detail = progress.detail;
    task.updatedAt = Date.now();
  }).then((result) => {
    task.status = "completed";
    task.phase = "complete";
    task.done = task.total = 1;
    task.percent = 100;
    task.detail = "Historical market list ready";
    task.result = result;
    task.updatedAt = Date.now();
  }).catch((error: unknown) => {
    task.status = "failed";
    task.error = error instanceof Error ? error.message : "Historical company list could not be loaded.";
    task.detail = "Historical market list failed";
    task.updatedAt = Date.now();
  });
  res.status(202).json({ id });
});

router.get("/backtest/universe-jobs/:id", (req, res): void => {
  // Progress is polled repeatedly; a cached 304 response has no job JSON for the client to parse.
  res.setHeader("Cache-Control", "no-store");
  pruneUniverseTasks();
  const task = universeTasks.get(req.params.id);
  if (!task) {
    res.status(404).json({ error: "This historical scan progress record expired. Start the scan again." });
    return;
  }
  const { id, status, phase, done, total, percent, detail, result, error } = task;
  res.json({ id, status, phase, done, total, percent, detail, ...(result ? { result } : {}), ...(error ? { error } : {}) });
});

// What happened after a historical valuation: total return of the stock and of the S&P 500 fund since the date.
router.get("/backtest/outcome", async (req, res): Promise<void> => {
  const symbol = String(req.query.symbol ?? "").trim().toUpperCase();
  const asOf = parseAsOf(req.query.asOf);
  if (!TICKER.test(symbol) || !asOf) {
    res.status(400).json({ error: "Enter a valid ticker and a past date (YYYY-MM-DD)." });
    return;
  }
  try {
    const requestedEntry = req.query.entryDate;
    const entryStatus = requestedEntry === undefined ? null : entryDateStatus(requestedEntry, asOf);
    if (requestedEntry !== undefined && entryStatus === "invalid") {
      res.status(400).json({ error: "The tradable entry date must be a valid past date after the signal date." });
      return;
    }
    if (entryStatus === "pending") {
      res.status(409).json({
        code: "ENTRY_SESSION_PENDING",
        error: "The next trading session has not closed yet. Its return will be available after that session.",
      });
      return;
    }
    const entryDate = typeof requestedEntry === "string" ? requestedEntry : null;
    const outcomeStart = entryDate ?? asOf;
    // Optional fixed horizon (1-10 years) so results from different start dates are comparable.
    const horizon = Number(req.query.years);
    let until: string | undefined;
    if (Number.isFinite(horizon) && horizon >= 1 && horizon <= 10) {
      const d = new Date(`${outcomeStart}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + Math.round(horizon)); until = d.toISOString().slice(0, 10);
    }
    // Optional sector fund for a like-for-like comparison; missing history (a fund launched later) just leaves it out.
    const sectorEtf = String(req.query.sector ?? "").trim().toUpperCase();
    const [stock, market, sector] = await Promise.all([
      totalReturnSince(symbol, outcomeStart, until),
      totalReturnSince("SPY", outcomeStart, until),
      TICKER.test(sectorEtf) && sectorEtf !== "SPY" ? totalReturnSince(sectorEtf, outcomeStart, until).catch(() => null) : Promise.resolve(null),
    ]);
    const years = (Date.parse(stock.end) - Date.parse(stock.start)) / (365.25 * 86400000);
    const ann = (r: number) => (years > 0 ? (Math.pow(1 + r / 100, 1 / years) - 1) * 100 : null);
    res.json({ symbol, asOf, entryDate: stock.start, start: stock.start, end: stock.end, years, priceThen: stock.priceThen, priceNow: stock.priceNow,
      returnPct: stock.returnPct, benchmark: "SPY", benchmarkReturnPct: market.returnPct, excessPct: stock.returnPct - market.returnPct,
      annualizedPct: ann(stock.returnPct), benchmarkAnnualizedPct: ann(market.returnPct),
      horizonYears: until ? Math.round(horizon) : null, complete: until ? stock.end >= shift(until, -7) : true,
      risk: riskOf(stock.monthly, market.monthly),
      sector: sector && sector.start <= shift(asOf, 7) ? { symbol: sectorEtf, returnPct: sector.returnPct, annualizedPct: ann(sector.returnPct) } : null });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Price history unavailable." });
  }
});

// What the company's fundamentals actually turned out to be, to check the valuation's forecasts: revenue and operating
// margin for the fiscal year that ends closest to the as-of date plus the holding period, from today's filings.
router.get("/backtest/fundamentals", async (req, res): Promise<void> => {
  const symbol = String(req.query.symbol ?? "").trim().toUpperCase();
  const asOf = parseAsOf(req.query.asOf);
  const years = Number(req.query.years);
  if (!TICKER.test(symbol) || !asOf || !(years >= 1 && years <= 10)) {
    res.status(400).json({ error: "Enter a valid ticker, a past date and a holding period of 1-10 years." });
    return;
  }
  try {
    const company = await lookupCik(symbol);
    if (!company) { res.status(404).json({ error: `${symbol} not found in SEC data.` }); return; }
    const profile = extractProfile(await fetchCompanyFacts(company.cik), null);
    const target = Date.parse(`${asOf}T00:00:00Z`) + years * 365.25 * 86400000;
    const rows = profile.revenueHistory.map((r) => ({ fy: r.fy, end: r.end, revenueB: r.value, marginPct: profile.operatingMarginHistory.find((m) => m.fy === r.fy)?.value ?? null }));
    const near = rows.filter((r) => Math.abs(Date.parse(`${r.end}T00:00:00Z`) - target) <= 200 * 86400000).sort((a, b) => Math.abs(Date.parse(a.end) - target) - Math.abs(Date.parse(b.end) - target))[0];
    if (!near) { res.status(404).json({ error: "The fiscal year at the end of the holding period has not been reported yet." }); return; }
    res.json({ symbol, asOf, years, fy: near.fy, end: near.end, revenueB: near.revenueB, marginPct: near.marginPct });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Fundamentals unavailable." });
  }
});

export default router;
