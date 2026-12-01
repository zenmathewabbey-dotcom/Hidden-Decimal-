// Version 5.21: business type from what the company does, unsupported values not shown as prices, funding facts and
// contracted backlog beside the forecast (from the CRWV and IONQ reviews of 17 October 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { classifyArchetype, combinedGuide, assetHeavy } from '../src/lib/archetypes';
import { specialKindFor } from '../src/lib/special-models';
import { industryOf } from '../src/lib/industry-formula';
import { runDcf, dcfDefaults, moatLink, recordBasedStableRoc, terminalSectorFor, monteCarloDcf, monteCarloSpreads, fundamentalScenarios } from '../src/lib/valuation-engine';
import MonteCarloPanel from '../src/components/monte-carlo-panel';
import { reportedRunway } from '../src/lib/funding';
import CashFlowValuationPanel, { backlogCheck, sensitivityAxis } from '../src/components/cash-flow-valuation-panel';
import { summaryBaseValueText, summaryRangeText, buildSummary } from '../src/components/valuation-summary';

test('blank stable return uses filing history only and keeps the manual input available', () => {
  assert.equal(dcfDefaults.stableRocPct, '');
  assert.equal(recordBasedStableRoc(10, 7, {
    recordMedianRocPct: 20, recordYears: 10, recordRocPct: 18, forecastRocPct: 16,
  }).stableRocPct, 15);
  assert.equal(recordBasedStableRoc(10, 7, {
    recordMedianRocPct: 9, recordYears: 10,
  }).stableRocPct, 10);
  assert.equal(recordBasedStableRoc(10, 7, {
    recordMedianRocPct: 20, recordYears: 2,
  }).stableRocPct, 10);
});

const input = (o: Partial<Parameters<typeof classifyArchetype>[0]>) => classifyArchetype({ sic: '7372', sicDescription: 'Services-Prepackaged Software', financialClass: 'growth', operatingMarginPct: 10, financialsAvailable: true, ...o });

test('a software-coded company that owns heavy infrastructure is classified as infrastructure (CoreWeave, SIC 7372)', () => {
  const crwv = input({ capexPctRevenue: 300 });
  assert.equal(crwv.primary.archetype, 'infrastructure');
  assert.match(crwv.primary.reason, /Filed as software, but capital spending is 300% of revenue/);
  assert.equal(input({ fixedAssetsToRevenue: 2.5 }).primary.archetype, 'infrastructure');
  // Hyperscale platforms spend heavily too, but far less than revenue: they stay software.
  assert.equal(input({ capexPctRevenue: 37, fixedAssetsToRevenue: 1.3 }).primary.archetype, 'software');
  assert.equal(input({}).primary.archetype, 'software');
  assert.equal(assetHeavy({ capexPctRevenue: 74.9 }), false);
  assert.equal(terminalSectorFor('infrastructure', null), 'ai-infrastructure');
  // Loss-making: the profit stage leads, and the industry part of the label is infrastructure, not software.
  const preprofit = input({ capexPctRevenue: 300, financialClass: 'preprofit', operatingMarginPct: -20 });
  assert.equal(preprofit.primary.archetype, 'preprofit');
  const guide = combinedGuide('preprofit', preprofit.tags, false);
  assert.match(guide.label, /Cloud \/ data-centre infrastructure/);
  assert.doesNotMatch(guide.label, /Software/);
  assert.ok(guide.drivers.includes('Contracted backlog'));
});

test('systems design and integration (IonQ, SIC 7373) is not called software, nor guessed to be biotech', () => {
  const ionq = classifyArchetype({ sic: '7373', sicDescription: 'Services-Computer Integrated Systems Design', financialClass: 'preprofit', operatingMarginPct: -486, rdIntensityPct: 235, marginVolatilityPts: 1360, financialsAvailable: true });
  assert.equal(ionq.primary.archetype, 'preprofit');
  assert.ok(!ionq.tags.some((t) => ['software', 'biotech', 'industrial'].includes(t.archetype)), ionq.tags.map((t) => t.archetype).join(','));
  assert.doesNotMatch(combinedGuide('preprofit', ionq.tags, false).label, /Software/);
  // A profitable integrator is an ordinary operating business, with its code shown as the reason.
  const integrator = classifyArchetype({ sic: '7373', sicDescription: 'Services-Computer Integrated Systems Design', financialClass: 'mature', operatingMarginPct: 9, financialsAvailable: true });
  assert.equal(integrator.primary.archetype, 'mature');
  assert.match(integrator.primary.reason, /7373/);
});

test('footwear SIC codes use branded consumer economics, not factory utilization', () => {
  const nike = classifyArchetype({ sic: '3021', sicDescription: 'Rubber and Plastics Footwear', financialClass: 'mature', operatingMarginPct: 10, financialsAvailable: true });
  assert.equal(nike.primary.archetype, 'consumer');
});

test('sensitivity axes always include the current company assumptions', () => {
  assert.ok(sensitivityAxis(0.8, [-2, -1, 1, 2]).includes(0.8));
  assert.ok(sensitivityAxis(8.73, [-5, -2, 2, 5]).includes(8.73));
});

test('the reinvestment narrative names average invested capital when used as an incremental fallback', () => {
  const s = buildSummary({
    price: 25,
    dcf: null,
    safety: null,
    revenueMultipleBase: 20,
    revenueMultipleWeighted: 20,
    revenueMultipleBear: 15,
    revenueMultipleBull: 25,
    priceImpliedGrowthPct: Number.NaN,
    exitMultiple: 1,
    currentEvRevenue: 1,
    company: { cls: 'mature', label: 'Mature', framework: 'DCF', reasons: [], auto: true, confidence: 'High', archetype: 'consumer', archetypeLabel: 'Consumer', support: 'full', method: 'DCF', cautions: [], drivers: [], tags: [] },
    dataQuality: { grade: 'A', label: 'Filings', mode: 'Full valuation', checks: [] },
    marketMultipleWeighted: 20,
    peerEvRevenue: null,
    sotp: null,
    impliedMargin: null,
    targetMarginPct: 10,
    provenance: { loaded: true },
    salesToCapital: { used: 3.04, history: [], exAcquisitions: null, averageCapitalFallback: true },
  });
  assert.match(s.debate.find((item) => item.topic === 'Reinvestment')?.text ?? '', /average-capital proxy/);
  assert.match(s.debate.find((item) => item.topic === 'Reinvestment')?.text ?? '', /not incremental/);
});

test('insurance carriers use the equity model without requiring generic operating-margin data', () => {
  const allstate = classifyArchetype({
    sic: '6331',
    sicDescription: 'Fire, Marine & Casualty Insurance',
    financialClass: 'financial',
    operatingMarginPct: Number.NaN,
    financialsAvailable: true,
  });
  assert.equal(allstate.primary.archetype, 'insurance');
  assert.equal(specialKindFor('insurance', { commercialPharma: false, preRevenue: false }), 'equity');
});

test('oilfield services and contract drillers (BORR, SIC 1381) use an operating model, not a reserve model', () => {
  const borr = classifyArchetype({
    sic: '1381',
    sicDescription: 'Drilling Oil & Gas Wells',
    financialClass: 'mature',
    operatingMarginPct: 25.98,
    financialsAvailable: true,
  });
  assert.equal(borr.primary.archetype, 'oilfieldServices');
  assert.match(borr.primary.reason, /contract drilling, not ownership of the produced reserves/);
  assert.equal(combinedGuide(borr.primary.archetype, borr.tags, false).label, 'Oilfield services / contract drilling');
  assert.equal(specialKindFor(borr.primary.archetype, { commercialPharma: false, preRevenue: false }), null);
  assert.equal(industryOf(borr.primary.archetype), 'mature');
  assert.equal(classifyArchetype({ sic: '1311', sicDescription: 'Crude Petroleum and Natural Gas', financialClass: 'mature', operatingMarginPct: 20, financialsAvailable: true }).primary.archetype, 'commodity');
});

test('runway at last year\'s actual cash burn is a fact from the filings, beside the forecast scenario', () => {
  assert.deepEqual(reportedRunway(-0.5, 2.0), { burnB: 0.5, years: 4 });
  assert.deepEqual(reportedRunway(0.3, 2.0), { burnB: 0, years: null });
  assert.equal(reportedRunway(null, 2.0), null);
  assert.equal(reportedRunway(-0.5, Number.NaN), null);
});

test('contracted backlog is checked against the forecast revenue', () => {
  const rows = [10, 14, 18, 21, 23].map((revenue) => ({ revenue })) as never;
  assert.match(backlogCheck({ rows }, 60)[0].text, /more than the forecast's revenue for the next 3 years \(\$42\.0bn\)/);
  assert.equal(backlogCheck({ rows }, 60)[0].level, 'warn');
  assert.match(backlogCheck({ rows }, 20)[0].text, /cover 23% of the forecast's revenue over 5 years/);
  assert.deepEqual(backlogCheck({ rows }, 5), [], 'immaterial backlog: no line');
  assert.deepEqual(backlogCheck({ rows }, null), []);
});

// IonQ-like inputs from the 17 Oct 2026 report: the forecast does not support a positive value.
const ionqBase = { price: 31.28, revenueB: 0.246, sharesB: 0.3677, cashB: 2.119, debtB: 0.0545, years: 10, growthPct: 40, exitMultiple: 38.3 };
const ionqForm = { ...dcfDefaults, riskFreePct: '5.09', erpPct: '4.23', beta: '2.6', preTaxDebtPct: '6', taxPct: '24', marginNowPct: '-486', marginTargetPct: '10', salesToCapital: '0.2', stableGrowthPct: '3', stableRocPct: '9.3', yearsToTargetMargin: '7', marginPath: 's-curve' as const };

test('a value below zero is shown as "Not supported", with the number kept in the workings', () => {
  const r = runDcf(ionqBase, ionqForm);
  assert.ok(r.perShare < 0);
  const link = moatLink(11, r.stableWacc * 100, 10, true, { recordRocPct: -300, forecastRocPct: r.steadyStateRoc * 100 });
  const s = fundamentalScenarios(ionqBase, ionqForm, {}, { bear: 35, base: 40, bull: 43 }, { bear: 25, base: 50, bull: 25 }, true);
  const html = renderToStaticMarkup(createElement(CashFlowValuationPanel, {
    base: ionqBase, form: ionqForm, setForm: () => {}, overrides: {}, moat: { linked: true, link, onToggle: () => {} }, requiredReturn: { linked: true, pct: 16 },
    scenarioRows: s.rows, scenarioWeighted: s.weighted, revenueMultiplePv: 46.63, capital: { capexPctRevenue: 20, workingCapitalPctRevenue: 5, freeCashFlowB: -0.5, backlogB: null },
  }));
  assert.match(html, /Not supported/);
  assert.match(html, /This forecast does not support a positive value/);
  assert.match(html, /Cash runway \(forecast\)/);
  assert.match(html, /4\.2 yrs at last year&#x27;s actual burn \(\$0\.50bn\)/);
  const mc = monteCarloDcf(ionqBase, ionqForm, {}, monteCarloSpreads({ stableRocPct: 9.3, stableWaccPct: r.stableWacc * 100 }), { runs: 500, price: ionqBase.price, seed: 1 });
  const mcHtml = renderToStaticMarkup(createElement(MonteCarloPanel, { result: mc, price: ionqBase.price, pointValue: r.perShare }));
  assert.match(mcHtml, /the forecast does not support a positive value\. Figures below zero are not prices/);
  assert.equal(summaryBaseValueText(Number.NaN, r.perShare), 'Not supported');
  assert.equal(summaryRangeText(Number.NaN, Number.NaN, r.perShare), 'Not supported');
  assert.equal(summaryBaseValueText(Number.NaN, Number.NaN), '—');
});
