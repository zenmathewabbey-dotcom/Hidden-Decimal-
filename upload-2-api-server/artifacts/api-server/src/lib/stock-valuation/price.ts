// Live share price. Primary: Yahoo Finance chart endpoint (no key, unofficial — may change).
// Fallback: Financial Modeling Prep if FMP_API_KEY is set.

export type PriceQuote = {
  price: number; currency: string; name?: string; exchange?: string;
  asOf: string | null; source: string; sourceUrl: string;
  entryDate?: string | null; entryPrice?: number | null;
};

type YahooMeta = {
  regularMarketPrice?: unknown;
  currency?: string;
  longName?: string;
  shortName?: string;
  fullExchangeName?: string;
  exchangeName?: string;
  regularMarketTime?: number;
};

type YahooPayload = {
  chart?: {
    result?: Array<{ meta?: YahooMeta }> | null;
    error?: { description?: string | null } | null;
  };
};

async function yahoo(symbol: string): Promise<PriceQuote> {
  const s = encodeURIComponent(symbol.replace(/\./g, "-"));
  let lastErr = "";
  for (const host of ["query1", "query2"]) {
    const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${s}?range=5d&interval=1d`;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; stock-valuation-dashboard/1.0)", Accept: "application/json" },
        cache: "no-store"
      });
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const j = (await res.json()) as YahooPayload;
      const meta = j?.chart?.result?.[0]?.meta;
      const price = Number(meta?.regularMarketPrice);
      if (!meta || !Number.isFinite(price) || price <= 0) { lastErr = j?.chart?.error?.description || "no price"; continue; }
      return {
        price,
        currency: meta.currency || "USD",
        name: meta.longName || meta.shortName,
        exchange: meta.fullExchangeName || meta.exchangeName,
        asOf: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
        source: "Yahoo Finance",
        sourceUrl: `https://finance.yahoo.com/quote/${s}`
      };
    } catch (e) { lastErr = e instanceof Error ? e.message : String(e); }
  }
  throw new Error(`Yahoo Finance: ${lastErr}`);
}

async function fmp(symbol: string, key: string): Promise<PriceQuote> {
  const url = `https://financialmodelingprep.com/stable/quote?symbol=${encodeURIComponent(symbol)}&apikey=${key}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`FMP: HTTP ${res.status}`);
  const payload: unknown = await res.json();
  const q = Array.isArray(payload)
    ? (payload[0] as Record<string, unknown> | undefined)
    : undefined;
  const price = Number(q?.price);
  if (!q || !Number.isFinite(price) || price <= 0) throw new Error("FMP: no valid positive price");
  return {
    price,
    currency: "USD",
    name: typeof q.name === "string" ? q.name : undefined,
    exchange: typeof q.exchange === "string" ? q.exchange : undefined,
    asOf: q.timestamp
      ? new Date(Number(q.timestamp) * 1000).toISOString()
      : null,
    source: "Financial Modeling Prep", sourceUrl: "https://financialmodelingprep.com"
  };
}

export async function getPrice(symbol: string): Promise<PriceQuote> {
  const errors: string[] = [];
  try { return await yahoo(symbol); } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  const key = process.env.FMP_API_KEY;
  if (key) {
    try { return await fmp(symbol, key); } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }
  throw new Error(`Price unavailable (${errors.join("; ")}). Enter the price manually${key ? "" : " or add FMP_API_KEY as a fallback"}.`);
}
