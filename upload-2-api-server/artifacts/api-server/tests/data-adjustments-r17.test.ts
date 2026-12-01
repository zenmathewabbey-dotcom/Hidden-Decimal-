// R17: cleaner inputs — one-off restructuring charges and unfunded pensions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractProfile } from "../src/lib/stock-valuation/profile";
import type { CompanyFacts } from "../src/lib/stock-valuation/sec";

const load = (s: string) => JSON.parse(readFileSync(`tests/fixtures/${s}-facts.json`, "utf8")) as CompanyFacts;
type Fact = { start?: string; end: string; val: number; fy?: number; fp?: string; form: string; filed: string; accn?: string; frame?: string };

test("the unfunded pension is a claim, after tax, from the balance-sheet funded status", () => {
  const cf = load("XOM");
  const g = cf.facts["us-gaap"] as Record<string, { units: Record<string, Fact[]> }>;
  const latest = (tag: string) => (g[tag]?.units.USD ?? []).filter((f) => !f.start && f.form.startsWith("10-")).sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
  const nonCurrent = latest("PensionAndOtherPostretirementDefinedBenefitPlansLiabilitiesNoncurrent");
  const current = latest("PensionAndOtherPostretirementDefinedBenefitPlansCurrentLiabilities");
  assert.ok(nonCurrent, "fixture carries the recognized liability");
  const expected = Math.round((nonCurrent.val + (current?.end === nonCurrent.end ? current.val : 0)) / 1e9 * 1000) / 1000 * 0.79;
  const p = extractProfile(cf, null);
  assert.ok(Math.abs(p.pensionDeficitB! - expected) < 0.01, `${p.pensionDeficitB} vs ${expected}`);
  assert.equal(extractProfile(load("JPM"), null).pensionDeficitB, null, "lenders are excluded");
  assert.equal(extractProfile(load("AAPL"), null).pensionDeficitB, null, "no plan, no claim");
});

test("a one-off restructuring charge is added back to that year's operating margin only", () => {
  const base = load("AAPL");
  const before = extractProfile(base, null);
  const year = before.operatingMarginHistory.at(-3)!;
  const revenueTag = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues"].find((t) => (base.facts["us-gaap"] as Record<string, unknown>)[t])!;
  const revFact = ((base.facts["us-gaap"] as Record<string, { units: Record<string, Fact[]> }>)[revenueTag].units.USD)
    .filter((f) => f.end === year.end && f.form.startsWith("10-K") && f.start && (Date.parse(f.end) - Date.parse(f.start)) > 300 * 86400000)[0];
  const charge = 0.03 * revFact.val;
  const withCharge: CompanyFacts = JSON.parse(JSON.stringify(base));
  (withCharge.facts["us-gaap"] as Record<string, unknown>).RestructuringCharges = { units: { USD: [{ ...revFact, val: charge }] } };
  const after = extractProfile(withCharge, null);
  const m = (p: typeof before, end: string) => p.operatingMarginHistory.find((x) => x.end === end)!.value;
  assert.ok(Math.abs(m(after, year.end) - m(before, year.end) - 3) < 0.02, `${m(after, year.end)} vs ${m(before, year.end)}`);
  for (const other of before.operatingMarginHistory.filter((x) => x.end !== year.end)) assert.equal(m(after, other.end), other.value);
  assert.ok(after.notes.some((n) => /restructuring/.test(n)));
  // An impairment reported in the same year may be part of the restructuring charge: only the larger is added back.
  const both: CompanyFacts = JSON.parse(JSON.stringify(withCharge));
  (both.facts["us-gaap"] as Record<string, unknown>).AssetImpairmentCharges = { units: { USD: [{ ...revFact, val: 0.02 * revFact.val }] } };
  assert.ok(Math.abs(m(extractProfile(both, null), year.end) - m(before, year.end) - 3) < 0.02, "not 3 + 2 points");
});
