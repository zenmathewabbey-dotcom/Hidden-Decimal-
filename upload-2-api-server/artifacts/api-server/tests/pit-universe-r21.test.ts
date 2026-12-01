// R21: point-in-time backtest universe from SEC data, including companies that are no longer listed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_WINDOW_DAYS, MIN_FLOAT_AGE_DAYS, bandAsOf, bankruptcyAfter, classifyDeparture, floatPeriods, goneBeforeDate, listingsByCik, reportingAt, samplePit, universeAsOf, type FloatRow,
} from "../src/lib/stock-valuation/pit-universe";

test("float periods: only figures old enough to be public and recent enough to be current", () => {
  const p = floatPeriods("2020-01-01");
  // 300 to 730 days before (with a month of slack): mid-2018 to early 2019.
  assert.ok(p.includes("CY2018Q2I") && p.includes("CY2018Q4I") && p.includes("CY2019Q1I"));
  assert.ok(!p.includes("CY2019Q2I"), "June 2019 float is not public on 1 January 2020");
  assert.ok(!p.includes("CY2017Q3I"), "more than 730 days (and the month of slack) before");
  assert.equal(MIN_FLOAT_AGE_DAYS, 300);
});

const row = (cik: number, name: string, valB: number, end: string): FloatRow => ({ cik, entityName: name, val: valB * 1e9, end });

test("the band as of a date: latest public float in the window, by registrant, funds left out", () => {
  const rows = [
    row(1, "Big Co", 50, "2018-06-30"), row(1, "Big Co", 60, "2019-06-30"), // the 2019 figure is not public yet
    row(2, "Failed Co", 12, "2018-06-30"),
    row(3, "Small Co", 3, "2018-06-30"),
    row(4, "SPDR Gold Trust", 40, "2018-06-30"),
    row(5, "Old Co", 30, "2017-06-30"), // more than 730 days old
  ];
  const large = bandAsOf(rows, "2020-01-01", "large");
  assert.deepEqual(large.map((c) => [c.cik, c.floatB]), [["0000000001", 50], ["0000000002", 12]]);
  assert.deepEqual(bandAsOf(rows, "2020-01-01", "all").map((c) => c.cik), ["0000000001", "0000000002", "0000000003"]);
});

test("the sample is random but fixed for a date and band", () => {
  const xs = Array.from({ length: 100 }, (_, i) => ({ cik: String(i).padStart(10, "0") }));
  const a = samplePit(xs, 10, "2020-01-01|large"), b = samplePit([...xs].reverse(), 10, "2020-01-01|large");
  assert.deepEqual(a, b, "independent of input order");
  assert.equal(new Set(a.map((x) => x.cik)).size, 10);
  assert.notDeepEqual(a, samplePit(xs, 10, "2021-01-01|large"));
  assert.equal(samplePit(xs, 500, "x").length, 100);
});

test("why a company left: bankruptcy, acquisition or other, from its filings after the date", () => {
  const recent = (rows: [string, string, string][]) => ({ form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), items: rows.map((r) => r[2]) });
  assert.deepEqual(classifyDeparture(recent([["10-Q", "2022-11-01", ""], ["8-K", "2023-03-17", "1.03,7.01"], ["15-12G", "2023-06-01", ""]]), "2022-01-01"),
    { kind: "bankruptcy", date: "2023-03-17", evidence: "8-K Item 1.03 (bankruptcy or receivership) filed 2023-03-17" });
  assert.equal(classifyDeparture(recent([["DEFM14A", "2021-05-01", ""], ["8-K", "2021-08-02", "2.01,3.01,5.01,5.03"], ["25-NSE", "2021-08-02", ""]]), "2021-01-01").kind, "acquired");
  // A merger proxy before the date does not count; an 8-K Item 12.02 is not 1.03 or 5.01.
  const other = classifyDeparture(recent([["DEFM14A", "2019-05-01", ""], ["8-K", "2021-01-05", "12.02"], ["15-12B", "2021-06-01", ""]]), "2020-01-01");
  assert.equal(other.kind, "other");
  assert.match(other.evidence, /15-12B \(delisting or deregistration\) filed 2021-06-01/);
  assert.match(classifyDeparture(null, "2020-01-01").evidence, /no filings after the date/);
});

test("a company no longer listed counts only if it was still reporting on the date", () => {
  const r = { form: ["10-Q", "10-K", "8-K"], filingDate: ["2019-08-01", "2019-03-01", "2020-02-01"], items: ["", "", "5.01"] };
  assert.equal(reportingAt(r, "2020-01-01"), true, "10-Q 153 days before");
  assert.equal(reportingAt(r, "2020-06-01"), false, "last periodic report 305 days before");
  assert.equal(reportingAt({ form: ["8-K"], filingDate: ["2021-01-01"] }, "2020-01-01"), null, "the index does not reach back");
  assert.equal(ACTIVE_WINDOW_DAYS, 200);
});

test("today's listing by registrant, NYSE and Nasdaq first", () => {
  const m = listingsByCik({ fields: ["cik", "name", "ticker", "exchange"], data: [[1, "A", "AAAF", "OTC"], [1, "A", "AAA", "NYSE"], [2, "B", "BB", "Nasdaq"], [3, "C", "bad ticker!", "NYSE"]] });
  assert.deepEqual(m.get("0000000001"), { ticker: "AAA", exchange: "NYSE" });
  assert.equal(m.get("0000000003"), undefined);
});

test("the universe for a date: listed companies get today's ticker; gone ones are classified, not dropped", async () => {
  const original = globalThis.fetch;
  const agent = process.env.SEC_USER_AGENT;
  process.env.SEC_USER_AGENT = "Test Runner tests@example.com";
  const frame = { data: [row(11, "Listed Co", 80, "2018-06-30"), row(22, "Bankrupt Co", 20, "2018-06-30"), row(33, "Bought Co", 15, "2018-06-30"), row(44, "Gone Early Co", 12, "2018-06-30")] };
  const subs: Record<string, unknown> = {
    "0000000022": { filings: { recent: { form: ["10-Q", "8-K"], filingDate: ["2019-11-01", "2020-05-04"], items: ["", "1.03"] } } },
    "0000000033": { filings: { recent: { form: ["10-Q", "8-K"], filingDate: ["2019-10-30", "2021-02-01"], items: ["", "5.01"] } } },
    // Still listed, but its recent index starts in 2024; an older page shows a bankruptcy filing in 2021.
    "0000000011": { filings: { recent: { form: ["10-Q"], filingDate: ["2024-05-01"], items: [""] }, files: [{ name: "CIK0000000011-submissions-001.json", filingFrom: "2015-01-01", filingTo: "2024-04-30" }] } },
    "0000000044": { filings: { recent: { form: ["10-K", "8-K"], filingDate: ["2019-02-20", "2019-07-01"], items: ["", "5.01"] } } },
  };
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u.includes("/frames/")) return new Response(JSON.stringify(u.includes("CY2018Q2I") ? frame : { data: [] }), { status: 200 });
    if (u.endsWith("company_tickers_exchange.json")) return new Response(JSON.stringify({ fields: ["cik", "name", "ticker", "exchange"], data: [[11, "Listed Co", "LST", "NYSE"]] }), { status: 200 });
    if (u.endsWith("CIK0000000011-submissions-001.json")) return new Response(JSON.stringify({ form: ["4", "8-K", "10-Q"], filingDate: ["2021-01-05", "2021-03-01", "2021-05-01"], items: ["", "1.03", ""] }), { status: 200 });
    const m = /CIK(\d{10})\.json$/.exec(u);
    if (m && subs[m[1]]) return new Response(JSON.stringify(subs[m[1]]), { status: 200 });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  try {
    const progress: { phase: string; done: number; total: number }[] = [];
    const u = await universeAsOf("2020-01-02", "large", 10, (step) => progress.push(step));
    assert.equal(u.count, 4);
    assert.ok(progress.some((step) => step.phase === "float-data" && step.total > 0 && step.done > 0));
    assert.deepEqual(progress.filter((step) => step.phase === "company-filings").map((step) => step.done), [0, 1, 2, 3, 4]);
    const by = new Map(u.members.map((m) => [m.name, m]));
    assert.equal(by.get("Listed Co")!.ticker, "LST");
    assert.equal(by.get("Listed Co")!.bankruptcy?.date, "2021-03-01", "found in the older page of the filing index");
    assert.equal(by.get("Bankrupt Co")!.status, "gone");
    assert.equal(by.get("Bankrupt Co")!.departure!.kind, "bankruptcy");
    assert.equal(by.get("Bought Co")!.departure!.kind, "acquired");
    // Gone Early Co last reported 316 days before the date: not in the universe on the date.
    assert.equal(by.get("Gone Early Co"), undefined);
    assert.deepEqual(u.stoppedBefore.map((x) => x.name), ["Gone Early Co"]);
    assert.match(u.stoppedBefore[0].reason, /5\.01 \(change in control\) filed 2019-07-01, before the date/);
    assert.equal(u.sampleSize, 3);
    const full = await universeAsOf("2020-01-02", "large", 0);
    assert.equal(full.count, 4);
    assert.equal(full.sampleSize, 3);
    assert.deepEqual(full.members.map((m) => m.name).sort(), ["Bankrupt Co", "Bought Co", "Listed Co"]);
  } finally {
    globalThis.fetch = original;
    if (agent === undefined) delete process.env.SEC_USER_AGENT; else process.env.SEC_USER_AGENT = agent;
  }
});

test("a frames failure other than a missing quarter stops the request instead of shrinking the universe", async () => {
  const original = globalThis.fetch;
  const agent = process.env.SEC_USER_AGENT;
  process.env.SEC_USER_AGENT = "Test Runner tests@example.com";
  globalThis.fetch = (async (url: string | URL) => (String(url).includes("CY2021Q3I") ? new Response("bad", { status: 400 }) : new Response(JSON.stringify({ data: [] }), { status: 200 }))) as typeof fetch;
  try {
    await assert.rejects(universeAsOf("2023-01-03", "large", 5), /SEC request failed \(400\)/);
  } finally {
    globalThis.fetch = original;
    if (agent === undefined) delete process.env.SEC_USER_AGENT; else process.env.SEC_USER_AGENT = agent;
  }
});

const recentOf = (rows: [string, string, string][]) => ({ form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), items: rows.map((r) => r[2]) });

test("a merger proxy counts only once the deal is confirmed; an acquirer's own completion 8-K is not a takeover", () => {
  assert.equal(classifyDeparture(recentOf([["DEFM14A", "2021-05-01", ""], ["10-Q", "2021-08-01", ""]]), "2021-01-01").kind, "other", "deal not confirmed");
  const done = classifyDeparture(recentOf([["DEFM14A", "2021-05-01", ""], ["25-NSE", "2021-07-15", ""]]), "2021-01-01");
  assert.deepEqual([done.kind, done.date], ["acquired", "2021-07-15"]);
  assert.match(done.evidence, /acquired, merged or reorganized/);
  assert.equal(classifyDeparture(recentOf([["8-K", "2021-03-01", "2.01,9.01"]]), "2021-01-01").kind, "other", "2.01 without 3.01: the company bought something");
  assert.equal(classifyDeparture(recentOf([["8-K", "2021-03-01", "2.01,3.01,5.03"]]), "2021-01-01").kind, "acquired", "completion with delisting");
});

test("left before the date: bankruptcy, change in control, or deregistration with no report after it", () => {
  assert.match(goneBeforeDate(recentOf([["10-Q", "2019-08-01", ""], ["8-K", "2019-11-01", "1.03"]]), "2018-06-30", "2020-01-01")!, /1\.03.*before the date/);
  assert.match(goneBeforeDate(recentOf([["10-Q", "2019-08-01", ""], ["15-12B", "2019-10-01", ""]]), "2018-06-30", "2020-01-01")!, /15-12B .* no periodic report after it/);
  assert.equal(goneBeforeDate(recentOf([["25-NSE", "2019-03-01", ""], ["10-Q", "2019-08-01", ""]]), "2018-06-30", "2020-01-01"), null, "a delisted note or preferred class, still reporting");
  assert.equal(goneBeforeDate(recentOf([["8-K", "2017-05-01", "1.03"]]), "2018-06-30", "2020-01-01"), null, "before the float was measured: an old reorganization");
});

test("a truncated filing index cannot show that a company had stopped reporting", () => {
  const r = recentOf([["8-K", "2019-11-01", "7.01"], ["8-K", "2020-03-01", "5.01"]]);
  assert.equal(reportingAt(r, "2020-01-01"), null, "the index starts 61 days before the date");
  assert.equal(reportingAt(r, "2020-01-01", "2019-01-01"), false, "an index known to reach back a year shows no report");
});

test("listed companies: a later bankruptcy is found; preferred shares are not taken for the common", () => {
  assert.equal(bankruptcyAfter(recentOf([["8-K", "2019-01-01", "1.03"], ["8-K", "2021-03-01", "1.03"]]), "2020-01-01")?.date, "2021-03-01");
  assert.equal(bankruptcyAfter(recentOf([["8-K", "2021-03-01", "2.02"]]), "2020-01-01"), null);
  const m = listingsByCik({ fields: ["cik", "name", "ticker", "exchange"], data: [[5, "Bank", "BAC-PL", "NYSE"], [5, "Bank", "BAC", "NYSE"], [6, "Berkshire", "BRK-B", "NYSE"], [6, "Berkshire", "BRK-A", "NYSE"]] });
  assert.equal(m.get("0000000005")?.ticker, "BAC");
  assert.equal(m.get("0000000006")?.ticker, "BRK-B", "a share class is not a preferred");
});

// Second review round.
test("still reporting after a bankruptcy or change-in-control filing: still in the sample on the date", () => {
  const r = recentOf([["8-K", "2019-06-15", "5.01"], ["10-Q", "2019-08-01", ""], ["10-Q", "2019-11-01", ""], ["15-12B", "2021-03-01", ""]]);
  assert.equal(goneBeforeDate(r, "2018-06-30", "2020-01-02"), null);
  assert.equal(reportingAt(r, "2020-01-02"), true);
  // In Chapter 11 on the date and still filing: in the sample, and counted as a bankruptcy.
  const ch11 = recentOf([["8-K", "2019-10-01", "1.03"], ["10-Q", "2019-11-10", ""], ["15-12G", "2020-09-01", ""]]);
  assert.equal(goneBeforeDate(ch11, "2018-06-30", "2020-01-02"), null);
  const d = classifyDeparture(ch11, "2020-01-02", "2018-06-30");
  assert.deepEqual([d.kind, d.date], ["bankruptcy", "2019-10-01"]);
  assert.match(d.evidence, /before the date, while still reporting/);
  assert.equal(classifyDeparture(ch11, "2020-01-02").kind, "other", "without the float date, only filings after the date count");
});

test("an acquirer's own completion 8-K does not confirm its merger proxy", () => {
  assert.equal(classifyDeparture(recentOf([["DEFM14A", "2016-03-01", ""], ["8-K", "2016-06-01", "2.01,9.01"], ["15-12B", "2020-05-01", ""]]), "2016-01-01").kind, "other");
});

test("preferred shares, warrants and units are never taken for the common", () => {
  const m = listingsByCik({ fields: ["cik", "name", "ticker", "exchange"], data: [[7, "Abc", "ABC-PA", "NYSE"], [7, "Abc", "ABCD", "OTC"], [8, "Pref only", "SPX-PR", "NYSE"], [9, "Units", "XYZ-U", "NYSE"]] });
  assert.equal(m.get("0000000007")?.ticker, "ABCD");
  assert.equal(m.get("0000000008"), undefined, "listed only through a preferred: treated as no longer listed");
  assert.equal(m.get("0000000009"), undefined);
});

test("a listed company's bankruptcy counts only within the period searched", () => {
  const r = recentOf([["8-K", "2030-01-01", "1.03"]]);
  assert.equal(bankruptcyAfter(r, "2016-01-04", "2021-01-04"), null);
  assert.equal(bankruptcyAfter(r, "2016-01-04")?.date, "2030-01-01");
});
