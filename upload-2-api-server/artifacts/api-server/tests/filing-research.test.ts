import assert from "node:assert/strict";
import test from "node:test";
import { extractFilingEvidence, plainFilingText } from "../src/lib/stock-valuation/filing-research";

test("SEC filing text cleanup preserves paragraph boundaries and decodes entities", () => {
  assert.equal(plainFilingText("<p>Products &amp; services</p><p>AI&#39;s impact</p>"), "Products & services\nAI's impact");
});

test("annual filing evidence separates business, competition, management outlook, and risk factors", () => {
  const annual = `ITEM 1. BUSINESS
Our platform provides cloud services and advertising products to customers around the world. It also operates several business segments that serve different customer needs.
We face competition from established technology companies and new entrants, which may reduce our market share and increase pricing pressure.
ITEM 1A. RISK FACTORS
Changing privacy regulation could limit our ability to personalize advertising and may materially affect revenue and operating results.
ITEM 7. MANAGEMENT'S DISCUSSION AND ANALYSIS
We expect capital expenditures to increase next year as we invest in data centers and artificial intelligence infrastructure.
ITEM 7A. QUANTITATIVE AND QUALITATIVE DISCLOSURES`;
  const e = extractFilingEvidence(annual, annual, false);
  assert.equal(e.business.length, 1);
  assert.equal(e.competition.length, 1);
  assert.equal(e.outlook.length, 1);
  assert.equal(e.risks.length, 1);
  assert.match(e.outlook[0], /capital expenditures/);
});

test("quarterly risk extraction ends before the MD&A outlook", () => {
  const q = `ITEM 1A. RISK FACTORS
New regulation could materially affect our services and customer relationships over the coming reporting periods.
ITEM 2. MANAGEMENT'S DISCUSSION AND ANALYSIS
We expect to continue investing in infrastructure and anticipate higher costs during the next fiscal year.
ITEM 3. QUANTITATIVE AND QUALITATIVE DISCLOSURES`;
  const e = extractFilingEvidence("", q, true);
  assert.equal(e.risks.length, 1);
  assert.equal(e.outlook.length, 1);
  assert.doesNotMatch(e.risks[0], /investing in infrastructure/);
});
