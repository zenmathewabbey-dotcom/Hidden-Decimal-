import { test } from "node:test";
import assert from "node:assert/strict";
import { DATA_SOURCE_MAP } from "../src/lib/stock-valuation/data-source-map";
import { getPrice } from "../src/lib/stock-valuation/price";

test("source map covers critical inputs and distinguishes independent providers from host retries", () => {
  const fields = new Set(DATA_SOURCE_MAP.map((row) => row.field));
  for (const field of [
    "Live share price",
    "Historical share price and total-return bars",
    "Reported revenue, shares, cash, and debt",
    "Analyst consensus estimates",
    "Current risk-free rate",
    "Historical risk-free rate",
    "Equity risk premium",
    "Company identity and SEC CIK",
  ]) assert.ok(fields.has(field), `missing source map entry: ${field}`);

  const historical = DATA_SOURCE_MAP.find((row) => row.field === "Historical share price and total-return bars")!;
  assert.equal(historical.independentBackupCount, 0);
  assert.match(historical.knownGap ?? "", /independent/i);
  assert.ok(DATA_SOURCE_MAP.every((row) => row.independentBackupCount <= row.backups.length));
});

test("price lookup falls back to FMP after both Yahoo hosts fail", async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.FMP_API_KEY;
  process.env.FMP_API_KEY = "test-key";
  const urls: string[] = [];
  globalThis.fetch = (async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("finance.yahoo.com")) return new Response("unavailable", { status: 503 });
    return new Response(JSON.stringify([{ price: 123.45, name: "Example Inc.", timestamp: 1792800000 }]), { status: 200 });
  }) as typeof fetch;
  try {
    const quote = await getPrice("TEST");
    assert.equal(quote.price, 123.45);
    assert.equal(quote.source, "Financial Modeling Prep");
    assert.equal(urls.filter((url) => url.includes("finance.yahoo.com")).length, 2);
    assert.equal(urls.filter((url) => url.includes("financialmodelingprep.com")).length, 1);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.FMP_API_KEY;
    else process.env.FMP_API_KEY = oldKey;
  }
});

test("price lookup rejects malformed backup values rather than returning NaN", async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.FMP_API_KEY;
  process.env.FMP_API_KEY = "test-key";
  globalThis.fetch = (async (input) => String(input).includes("finance.yahoo.com")
    ? new Response("unavailable", { status: 503 })
    : new Response(JSON.stringify([{ price: "not-a-number" }]), { status: 200 })) as typeof fetch;
  try {
    await assert.rejects(getPrice("TEST"), /Price unavailable/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.FMP_API_KEY;
    else process.env.FMP_API_KEY = oldKey;
  }
});
