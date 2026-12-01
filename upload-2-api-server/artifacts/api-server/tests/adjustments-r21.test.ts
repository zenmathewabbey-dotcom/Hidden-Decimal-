// R21: filing-specific checks come from a register with a source and a review date, the same way for every company,
// so a new quarterly filing no longer blanks a company whose items were checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractProfile } from "../src/lib/stock-valuation/profile";
import { ADJUSTMENTS, adjustmentFor, adjustmentStatus, convertibleScale, type FilingAdjustment } from "../src/lib/stock-valuation/adjustments";
import type { CompanyFacts } from "../src/lib/stock-valuation/sec";

const facts = (cik: number, end: string, values: Record<string, number>): CompanyFacts => ({
  cik, entityName: "Test", facts: { "us-gaap": Object.fromEntries(Object.entries(values).map(([k, val]) => [k, { units: { USD: [{ val, end, form: "10-Q", filed: "2026-11-01", accn: "test" }] } }])) },
} as unknown as CompanyFacts);
const alphabet = (end: string, extra: Record<string, number> = {}) => facts(1652044, end, {
  Assets: 500e9, OtherLongTermInvestments: 140e9, ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue: 18.023e9, ...extra,
});

test("a check applies on its balance sheet, carries forward to the review date while the item is reported, and stops after", () => {
  const a: FilingAdjustment = { cik: 1, company: "X", checkedBalanceSheet: "2026-06-30", source: "10-Q", reviewBy: "2027-06-30" };
  assert.equal(adjustmentStatus(a, "2026-06-30", ["2026-06-30"]), "verified");
  assert.equal(adjustmentStatus(a, "2026-09-30", ["2026-09-30"]), "carried");
  assert.equal(adjustmentStatus(a, "2027-06-30", ["2027-06-30"]), "carried");
  assert.equal(adjustmentStatus(a, "2027-09-30", ["2027-09-30"]), "none", "past the review date");
  assert.equal(adjustmentStatus(a, "2026-03-31", ["2026-03-31"]), "none", "never backwards");
  assert.equal(adjustmentStatus(a, "2026-09-30", ["2026-09-30", "2026-06-30"]), "none", "one of the items is not reported on this balance sheet: none of the check applies");
  assert.equal(adjustmentStatus(undefined, "2026-09-30", ["2026-09-30"]), "none");
  assert.equal(adjustmentFor("0001652044")?.company, "Alphabet Inc.");
  assert.equal(adjustmentFor(1), undefined);
  // Every entry names its source and a review date after the balance sheet checked.
  for (const e of ADJUSTMENTS) assert.ok(e.source.length > 10 && e.reviewBy > e.checkedBalanceSheet);
});

test("Alphabet: the next 10-Q keeps a value, with the check flagged as carried forward", () => {
  const cf = alphabet("2026-09-30");
  // The convertible was also reported on the balance sheet checked, at the same carrying amount.
  (cf.facts["us-gaap"].ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue.units.USD as unknown[]).push({ val: 18.023e9, end: "2026-06-30", form: "10-Q", filed: "2026-07-25", accn: "june" });
  const p = extractProfile(cf, 12e9);
  assert.equal(p.equityInvestmentsB, 140);
  assert.ok(p.mandatoryConvertibleSharesHighB! > 0.05);
  const notes = p.notes.join(" ");
  assert.doesNotMatch(notes, /withheld/);
  assert.match(notes, /Carried forward: Alphabet Inc\.'s filing check \(the composition of long-term investments and the convertible preferred terms\) was made against the 2026-06-30 balance sheet; the amounts are from the 2026-09-30 filing\. Re-check by 2027-06-30\./);
  assert.equal(p.notes.filter((n) => n.startsWith("Carried forward:")).length, 1, "one warning for the entry");
  assert.match(notes, /Terms checked against the 2026-06-30 balance sheet and carried forward/);
});

test("Alphabet: the balance sheet checked is verified; later than the review date is withheld again", () => {
  const verified = extractProfile(alphabet("2026-06-30"), 12e9);
  assert.equal(verified.equityInvestmentsB, 140);
  assert.doesNotMatch(verified.notes.join(" "), /Carried forward/);
  const stale = extractProfile(alphabet("2027-09-30"), 12e9);
  assert.equal(stale.equityInvestmentsB, null);
  assert.equal(stale.mandatoryConvertibleSharesHighB, null);
  assert.match(stale.notes.join(" "), /more than a year before this one \(2027-09-30\); re-check them against the latest filing and update the adjustments register\. Common-equity fair value is withheld/);
});

test("companies without a check are unchanged: their long-term investments stay unreconciled", () => {
  const p = extractProfile(facts(1234, "2026-09-30", { Assets: 100e9, OtherLongTermInvestments: 5e9 }), 1e9);
  assert.equal(p.equityInvestmentsB, null);
  assert.match(p.notes.join(" "), /Unreconciled long-term\/nonmarketable investments of \$5\.00bn/);
  assert.doesNotMatch(p.notes.join(" "), /Carried forward/);
});

// Review fixes: the check applies to all of an entry's items together, never half of it.
const series = (cik: number, rows: Record<string, [string, number][]>): CompanyFacts => ({
  cik, entityName: "Test", facts: { "us-gaap": Object.fromEntries(Object.entries(rows).map(([k, xs]) => [k, { units: { USD: xs.map(([end, val]) => ({ val, end, form: "10-Q", filed: `${end.slice(0, 4)}-12-01`, accn: end })) } }])) },
} as unknown as CompanyFacts);
const CONV = "ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue";

test("convertible scale: the share of the preferred still outstanding", () => {
  assert.equal(convertibleScale(null, null), 1, "not tagged when checked: the checked terms apply");
  assert.equal(convertibleScale(18e9, 18e9), 1);
  assert.equal(convertibleScale(18e9, 9e9), 0.5);
  assert.equal(convertibleScale(18e9, 0), null, "converted");
  assert.equal(convertibleScale(18e9, null), null, "no longer reported");
  assert.equal(convertibleScale(18e9, 25e9), null, "larger than checked: new terms");
  assert.equal(convertibleScale(null, 30e9), null, "tagged now but not when checked: the structure changed");
});

test("Alphabet: a later 10-Q without the convertible withholds the whole check, not just the conversion shares", () => {
  const p = extractProfile(series(1652044, { Assets: [["2026-06-30", 500e9], ["2026-09-30", 510e9]], OtherLongTermInvestments: [["2026-06-30", 131e9], ["2026-09-30", 140e9]], [CONV]: [["2026-06-30", 18e9]] }), 12e9);
  assert.equal(p.equityInvestmentsB, null);
  assert.equal(p.mandatoryConvertibleSharesHighB, null);
  assert.match(p.notes.join(" "), /no longer matches this balance sheet \(2026-09-30\).*Common-equity fair value is withheld/);
});

test("Alphabet: preferred converted (tagged zero) is not counted again as conversion shares", () => {
  const p = extractProfile(series(1652044, { Assets: [["2026-06-30", 500e9], ["2026-12-31", 510e9]], OtherLongTermInvestments: [["2026-06-30", 131e9], ["2026-12-31", 140e9]], [CONV]: [["2026-06-30", 18e9], ["2026-12-31", 0]] }), 12.1e9);
  assert.equal(p.mandatoryConvertibleSharesHighB, null);
  assert.match(p.notes.join(" "), /withheld/);
});

test("Alphabet: part converted early scales the conversion shares; the preferred is not also subtracted", () => {
  const all = extractProfile(series(1652044, { Assets: [["2026-06-30", 500e9], ["2026-09-30", 510e9]], OtherLongTermInvestments: [["2026-06-30", 131e9], ["2026-09-30", 140e9]], [CONV]: [["2026-06-30", 18e9], ["2026-09-30", 18e9]], PreferredStockValue: [["2026-09-30", 18e9]] }), 12e9);
  const half = extractProfile(series(1652044, { Assets: [["2026-06-30", 500e9], ["2026-09-30", 510e9]], OtherLongTermInvestments: [["2026-06-30", 131e9], ["2026-09-30", 140e9]], [CONV]: [["2026-06-30", 18e9], ["2026-09-30", 9e9]] }), 12e9);
  assert.equal(all.mandatoryConvertibleSharesHighB, ADJUSTMENTS[0].convertible!.highSharesB);
  assert.ok(Math.abs(half.mandatoryConvertibleSharesHighB! - ADJUSTMENTS[0].convertible!.highSharesB / 2) < 1e-12);
  assert.match(half.notes.join(" "), /scaled to the 50% of the preferred still outstanding/);
  assert.equal(all.preferredB, 0, "counted as conversion shares, so not subtracted as preferred too");
});

test("Alphabet on the balance sheet checked: terms apply as before, even if the convertible is not tagged", () => {
  const p = extractProfile(series(1652044, { Assets: [["2026-06-30", 500e9]], OtherLongTermInvestments: [["2026-06-30", 131.461e9]] }), 12e9);
  assert.equal(p.equityInvestmentsB, 131.461);
  assert.equal(p.mandatoryConvertibleSharesLowB, (9.5e6 * 2.252 + 9.5e6 * 2.274) / 1e9);
  assert.equal(p.mandatoryConvertibleSharesHighB, (9.5e6 * 2.816 + 9.5e6 * 2.842) / 1e9);
});
