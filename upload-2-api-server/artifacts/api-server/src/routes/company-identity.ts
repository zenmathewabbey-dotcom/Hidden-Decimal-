import { Router, type IRouter } from "express";
import { lookupCik } from "../lib/stock-valuation/sec";
import { getPrice } from "../lib/stock-valuation/price";

const router: IRouter = Router();
const TICKER = /^[A-Z0-9.-]{1,10}$/;

// Resolve the company label independently of the full fundamentals and market-context
// requests, so a slow valuation lookup does not leave the page without an identity.
router.get("/company-identity", async (req, res): Promise<void> => {
  const symbol = String(req.query.symbol ?? "").trim().toUpperCase();
  if (!TICKER.test(symbol)) {
    res.status(400).json({ error: "Enter a valid ticker symbol." });
    return;
  }

  const [secResult, priceResult] = await Promise.allSettled([
    lookupCik(symbol),
    getPrice(symbol),
  ]);
  const company = secResult.status === "fulfilled" ? secResult.value : null;
  const priceName = priceResult.status === "fulfilled" ? priceResult.value.name : null;
  const name = company?.title || priceName || null;

  if (name) {
    res.json({ symbol, name, cik: company?.cik ?? null });
    return;
  }

  const errors = [secResult, priceResult]
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map(({ reason }) => reason instanceof Error ? reason.message : "Unknown lookup error");
  res.status(company || secResult.status === "fulfilled" || priceResult.status === "fulfilled" ? 404 : 502).json({
    error: errors.length ? errors.join("; ") : `${symbol} company name was not found.`,
  });
});

export default router;
