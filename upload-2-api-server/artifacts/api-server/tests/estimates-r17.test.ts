// R17: parsing analyst consensus from FMP in either field style, and refusing anything else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEstimates, parseYahooAnalysisPage, parseYahooEstimates } from "../src/lib/stock-valuation/estimates";

test("current ('stable') field names", () => {
  const r = parseEstimates([
    { symbol: "AAPL", date: "2027-09-25", revenueAvg: 450e9, revenueLow: 430e9, revenueHigh: 470e9, ebitAvg: 140e9, epsAvg: 8.1, numAnalystsRevenue: 20, numAnalystsEps: 25 },
    { symbol: "AAPL", date: "2026-09-26", revenueAvg: "420000000000", ebitAvg: 130e9, numAnalystsRevenue: 22 },
  ]);
  assert.equal(r.available, true);
  if (!r.available) return;
  assert.deepEqual(r.years.map((y) => y.fiscalYearEnd), ["2026-09-26", "2027-09-25"], "sorted by year, strings accepted");
  assert.equal(r.years[1].revenueB, 450);
  assert.equal(r.years[1].ebitB, 140);
  assert.equal(r.years[1].analystsRevenue, 20);
  assert.ok(r.fieldsSeen.includes("revenueAvg"));
});

test("legacy v3 field names", () => {
  const r = parseEstimates([{ date: "2026-12-31", estimatedRevenueAvg: 10e9, estimatedEbitAvg: 1e9, estimatedEpsAvg: 2, numberAnalystEstimatedRevenue: 7, numberAnalystsEstimatedEps: 6 }]);
  assert.equal(r.available, true);
  if (!r.available) return;
  assert.equal(r.years[0].revenueB, 10);
  assert.equal(r.years[0].analystsRevenue, 7);
  assert.equal(r.years[0].eps, 2);
});

test("errors, plan limits and empty answers are reported, never guessed", () => {
  const plan = parseEstimates({ "Error Message": "Exclusive Endpoint: this endpoint is not available under your current subscription" });
  assert.equal(plan.available, false);
  if (!plan.available) assert.match(plan.reason, /subscription/);
  assert.equal(parseEstimates([]).available, false);
  assert.equal(parseEstimates([{ date: "2026-12-31", revenueAvg: null }]).available, false);
  assert.equal(parseEstimates([{ date: "bad", revenueAvg: 5e9 }]).available, false);
});

test("Yahoo earnings trend parses annual estimates and preserves analyst coverage", () => {
  const r = parseYahooEstimates({
    quoteSummary: { result: [{
      earningsTrend: { trend: [
        { period: "0q", endDate: "2026-09-30", revenueEstimate: { avg: { raw: 1.9e9 }, numberOfAnalysts: { raw: 20 } } },
        { period: "0y", endDate: "2026-12-31", revenueEstimate: { avg: { raw: 7.45e9 }, low: { raw: 6.3e9 }, high: { raw: 7.9e9 }, numberOfAnalysts: { raw: 23 } }, earningsEstimate: { avg: { raw: -2.43 }, numberOfAnalysts: { raw: 15 } } },
        { period: "+1y", endDate: "2027-12-31", revenueEstimate: { avg: { raw: 11.7e9 }, numberOfAnalysts: { raw: 22 } } },
      ] },
    }] },
  }, "2026-10-25T12:00:00Z");
  assert.equal(r.available, true);
  if (!r.available) return;
  assert.equal(r.source, "Yahoo Finance analyst estimates");
  assert.deepEqual(r.years.map((y) => y.fiscalYearEnd), ["2026-12-31", "2027-12-31"], "quarterly estimates are not mistaken for annual figures");
  assert.equal(r.years[0].revenueB, 7.45);
  assert.equal(r.years[0].analystsRevenue, 23);
  assert.equal(r.years[0].eps, -2.43);
  assert.equal(r.years[1].analystsRevenue, 22);
});

test("Yahoo analysis-page parser reads the annual estimate state and skips quarterly and non-GAAP data", () => {
  const state = JSON.stringify(JSON.stringify({
    earningsTrendNonGaap: { trend: [] },
    earningsTrend: { trend: [
      { period: "0q", endDate: "2026-09-30", revenueEstimate: { avg: { raw: 1.9e9 }, numberOfAnalysts: { raw: 20 } } },
      { period: "0y", endDate: "2026-12-31", revenueEstimate: { avg: { raw: 7.45e9 }, numberOfAnalysts: { raw: 23 } } },
      { period: "+1y", endDate: "2027-12-31", revenueEstimate: { avg: { raw: 11.72e9 }, numberOfAnalysts: { raw: 23 } } },
    ] },
  }));
  const page = `<script>window.preloaded=${state}</script>`;
  const result = parseYahooAnalysisPage(page, "2026-10-25T12:00:00Z");
  assert.equal(result.available, true);
  if (!result.available) return;
  assert.equal(result.source, "Yahoo Finance analyst estimates");
  assert.deepEqual(result.years.map((year) => year.fiscalYearEnd), ["2026-12-31", "2027-12-31"]);
  assert.deepEqual(result.years.map((year) => year.analystsRevenue), [23, 23]);
});

test("repeated source failures pause requests for every company instead of waiting on each one", async () => {
  const { fetchEstimates, resetEstimatesState } = await import("../src/lib/stock-valuation/estimates");
  const realFetch = globalThis.fetch;
  const realKey = process.env.FMP_API_KEY;
  let calls = 0;
  process.env.FMP_API_KEY = "test-key";
  resetEstimatesState();
  try {
    globalThis.fetch = (async () => { calls += 1; throw new Error("timeout"); }) as typeof fetch;
    for (const s of ["AAA", "BBB", "CCC"]) assert.equal((await fetchEstimates(s)).available, false);
    assert.equal(calls, 3);
    const paused = await fetchEstimates("DDD");
    assert.equal(calls, 3, "no request while paused");
    assert.match((paused as { reason: string }).reason, /paused after repeated failures/);
    resetEstimatesState();
    globalThis.fetch = (async () => { calls += 1; return new Response(JSON.stringify({ "Error Message": "Limit Reach . Please upgrade your plan" }), { status: 200 }); }) as typeof fetch;
    assert.equal((await fetchEstimates("EEE")).available, false);
    assert.match((await fetchEstimates("FFF") as { reason: string }).reason, /paused/, "a daily limit pauses at once");
    resetEstimatesState();
    // Refusals for single companies (not in the plan, bad parameter) and display-only lookups never pause anything.
    globalThis.fetch = (async () => { calls += 1; return new Response(JSON.stringify({ "Error Message": "Exclusive Endpoint: not available under your current subscription" }), { status: 402 }); }) as typeof fetch;
    for (const s of ["H1", "H2", "H3", "H4"]) await fetchEstimates(s);
    globalThis.fetch = (async () => { calls += 1; return new Response(JSON.stringify({ "Error Message": "Invalid value for the 'limit' parameter" }), { status: 400 }); }) as typeof fetch;
    await fetchEstimates("H5");
    globalThis.fetch = (async () => { calls += 1; throw new Error("timeout"); }) as typeof fetch;
    for (const s of ["P1", "P2", "P3", "P4"]) await fetchEstimates(s, { displayOnly: true });
    globalThis.fetch = (async () => { calls += 1; return new Response(JSON.stringify([{ date: "2026-12-31", revenueAvg: 1e10, numAnalystsRevenue: 5 }]), { status: 200 }); }) as typeof fetch;
    assert.equal((await fetchEstimates("GGG")).available, true, "not paused");
    globalThis.fetch = (async () => { calls += 1; return new Response("busy", { status: 503 }); }) as typeof fetch;
    for (const s of ["S1", "S2", "S3"]) await fetchEstimates(s);
    assert.match((await fetchEstimates("S4") as { reason: string }).reason, /paused/, "server errors are an outage");
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.FMP_API_KEY; else process.env.FMP_API_KEY = realKey;
    resetEstimatesState();
  }
});
