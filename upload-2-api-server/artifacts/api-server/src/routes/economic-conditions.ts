import { Router, type IRouter } from "express";
import { GetEconomicConditionsResponse } from "@workspace/api-zod";

const router: IRouter = Router();
const TTL = 15 * 60 * 1000;
let cached: { at: number; value: unknown } | null = null;

type Observation = { date: string; value: number };
type Series = { id: string; label: string; unit: string; sourceName: string; sourceUrl: string; values: Observation[] };

async function fred(id: string, label: string, unit: string, days = 1825): Promise<Series> {
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${start}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": "HiddenDecimal/1.0 contact research dashboard" } });
  if (!response.ok) throw new Error(`FRED ${id} returned ${response.status}`);
  const lines = (await response.text()).trim().split(/\r?\n/).slice(1);
  const values = lines.flatMap((line) => {
    const [date, raw] = line.split(",");
    const value = Number(raw);
    return date && raw && raw !== "." && Number.isFinite(value) ? [{ date, value }] : [];
  });
  if (!values.length) throw new Error(`FRED ${id} has no recent observations`);
  return { id, label, unit, sourceName: "Federal Reserve Bank of St. Louis (FRED)", sourceUrl: `https://fred.stlouisfed.org/series/${id}`, values };
}

function indicator(series: Series, values = series.values) {
  const latest = values.at(-1) ?? null;
  const previous = values.at(-2) ?? null;
  const historicalPercentile = latest && values.length > 1
    ? (values.filter((entry) => entry.value <= latest.value).length / values.length) * 100
    : null;
  return {
    id: series.id, label: series.label, unit: series.unit,
    latestValue: latest?.value ?? null, latestDate: latest?.date ?? null,
    previousValue: previous?.value ?? null, previousDate: previous?.date ?? null,
    change: latest && previous ? latest.value - previous.value : null,
    historicalPercentile,
    sourceName: series.sourceName, sourceUrl: series.sourceUrl,
    observations: values.slice(-18),
  };
}

function yearOverYear(series: Series, label: string): Series {
  const byMonth = new Map(series.values.map((entry) => [entry.date.slice(0, 7), entry]));
  const values = series.values.flatMap((entry) => {
    const prior = byMonth.get(`${Number(entry.date.slice(0, 4)) - 1}${entry.date.slice(4, 7)}`);
    return prior && prior.value !== 0
      ? [{ date: entry.date, value: (entry.value / prior.value - 1) * 100 }]
      : [];
  });
  return { ...series, label, unit: "% year over year", values };
}

function yieldCurve(tenYear: Series, twoYear: Series): Series {
  const twoYearByDate = new Map(twoYear.values.map((entry) => [entry.date, entry.value]));
  const values = tenYear.values.flatMap((entry) => {
    const shortYield = twoYearByDate.get(entry.date);
    return shortYield == null ? [] : [{ date: entry.date, value: entry.value - shortYield }];
  });
  return {
    id: "DGS10-DGS2",
    label: "10-year minus 2-year Treasury spread",
    unit: "percentage points",
    sourceName: "Federal Reserve Bank of St. Louis (FRED)",
    sourceUrl: "https://fred.stlouisfed.org/series/T10Y2Y",
    values,
  };
}

async function tariffNotices() {
  const url = "https://www.federalregister.gov/api/v1/documents.json?conditions%5Bterm%5D=tariff&per_page=20&order=newest";
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": "HiddenDecimal/1.0" } });
  if (!response.ok) throw new Error(`Federal Register returned ${response.status}`);
  const body = await response.json() as { results?: Array<{ title?: string; publication_date?: string; abstract?: string; html_url?: string; agencies?: Array<{ name?: string }> }> };
  const today = new Date().toISOString().slice(0, 10);
  return (body.results ?? []).filter((doc) => doc.publication_date && doc.publication_date <= today).slice(0, 6).map((doc) => ({
    title: doc.title ?? "Untitled notice",
    publishedAt: doc.publication_date ?? "",
    abstract: (doc.abstract ?? "").slice(0, 420),
    url: doc.html_url ?? "https://www.federalregister.gov/",
    agency: (doc.agencies ?? []).map((agency) => agency.name).filter(Boolean).join(", ") || "Federal Register",
  }));
}

router.get("/economic-conditions", async (_req, res): Promise<void> => {
  if (cached && Date.now() - cached.at < TTL) { res.json(cached.value); return; }
  const definitions = [
    ["PAYEMS", "Nonfarm payrolls", "thousand jobs", 1825],
    ["UNRATE", "Unemployment rate", "%", 1825],
    ["DFF", "Effective federal funds rate", "%", 1825],
    ["DGS10", "10-year Treasury yield", "%", 1825],
    ["DGS2", "2-year Treasury yield", "%", 1825],
    ["CPIAUCSL", "Consumer price index", "index points", 1825],
    ["PCEPILFE", "Core PCE price index", "index points", 1825],
    ["GDPC1", "Real GDP", "billions of chained dollars", 2190],
    ["ICSA", "Initial unemployment claims", "claims", 1825],
    ["RSAFS", "Retail sales", "millions of dollars", 2190],
    ["BAMLH0A0HYM2", "High-yield credit spread", "%", 1825],
    ["DFII10", "10-year real Treasury yield", "%", 1825],
  ] as const;
  const [seriesResults, noticesResult] = await Promise.all([
    Promise.allSettled(definitions.map(([id, label, unit, days]) => fred(id, label, unit, days))),
    tariffNotices().then((value) => ({ value }), (error: unknown) => ({ error })),
  ]);
  const warnings: string[] = [];
  const series = seriesResults.flatMap((result, index) => {
    if (result.status === "fulfilled") return [result.value];
    warnings.push(`${definitions[index][0]} unavailable: ${result.reason instanceof Error ? result.reason.message : "provider error"}`);
    return [];
  });
  const indicators = series
    .filter((item) => !["CPIAUCSL", "PCEPILFE", "GDPC1", "RSAFS"].includes(item.id))
    .map((item) => indicator(item));
  const cpi = series.find((item) => item.id === "CPIAUCSL");
  if (cpi) indicators.push(indicator(yearOverYear(cpi, "CPI inflation")));
  const corePce = series.find((item) => item.id === "PCEPILFE");
  if (corePce) indicators.push(indicator(yearOverYear(corePce, "Core PCE inflation")));
  const gdp = series.find((item) => item.id === "GDPC1");
  if (gdp) indicators.push(indicator(yearOverYear(gdp, "Real GDP growth")));
  const retailSales = series.find((item) => item.id === "RSAFS");
  if (retailSales) indicators.push(indicator(yearOverYear(retailSales, "Retail sales growth")));
  const tenYear = series.find((item) => item.id === "DGS10");
  const twoYear = series.find((item) => item.id === "DGS2");
  if (tenYear && twoYear) indicators.push(indicator(yieldCurve(tenYear, twoYear)));
  const tariffItems = "value" in noticesResult ? noticesResult.value : [];
  if ("value" in noticesResult && tariffItems.length === 0) warnings.push("No tariff-related notices dated today or earlier were returned by the Federal Register search.");
  if ("error" in noticesResult) warnings.push(`Tariff notices unavailable: ${noticesResult.error instanceof Error ? noticesResult.error.message : "provider error"}`);
  const value = GetEconomicConditionsResponse.parse({ updatedAt: new Date(), indicators, tariffNotices: tariffItems, warnings });
  cached = { at: Date.now(), value };
  res.json(value);
});

export default router;
