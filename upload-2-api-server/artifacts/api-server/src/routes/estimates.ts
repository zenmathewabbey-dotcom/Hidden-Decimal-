import { Router, type IRouter } from "express";
import { fetchEstimates } from "../lib/stock-valuation/estimates";

// R17: consensus for several companies at once (peer forward multiples). Today's estimates only.
const router: IRouter = Router();
const TICKER = /^[A-Z0-9.-]{1,10}$/;

router.get("/estimates", async (req, res): Promise<void> => {
  const symbols = [...new Set(String(req.query.symbols ?? "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => TICKER.test(s)))].slice(0, 15);
  if (!symbols.length) {
    res.status(400).json({ error: "Give up to 15 tickers, e.g. ?symbols=AAPL,MSFT." });
    return;
  }
  const out: Record<string, Awaited<ReturnType<typeof fetchEstimates>>> = {};
  for (const s of symbols) out[s] = await fetchEstimates(s, { displayOnly: true }); // display only: never pauses scans
  res.json(out);
});

export default router;
