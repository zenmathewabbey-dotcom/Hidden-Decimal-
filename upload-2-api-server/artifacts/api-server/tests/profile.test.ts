import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateOperatingMarginPct, extractProfile, fiscalYearOf, guardOperatingIncome, marginSpread, operatingIncomeWithFallback, splicedAnnual, type Annual } from '../src/lib/stock-valuation/profile';

test('operating margin history excludes zero or invalid revenue years', () => {
  assert.equal(calculateOperatingMarginPct(4, 0), null);
  assert.equal(calculateOperatingMarginPct(4, null), null);
  assert.equal(calculateOperatingMarginPct(Number.POSITIVE_INFINITY, 4), null);
  assert.equal(calculateOperatingMarginPct(-2, 10), -20);
  assert.equal(calculateOperatingMarginPct(25, 100), 25);
});

const series = (rows: [number, number][]): Annual => new Map(rows.map(([fy, value]) => [fy, { end: `${fy}-12-31`, value }]));
const none: Annual = new Map();
const inputs = (o: Partial<Parameters<typeof operatingIncomeWithFallback>[0]>) => ({
  reported: none, pretaxAfterEquityIncome: none, pretaxBeforeEquityIncome: none, interestExpense: none, equityIncome: none, interestIncome: none, financial: false, ...o,
});

test('operating income is estimated from pre-tax income when the filings show no operating-income line', () => {
  const { opInc, estimatedYears } = operatingIncomeWithFallback(inputs({
    pretaxAfterEquityIncome: series([[2021, 100], [2022, 120], [2023, 90]]),
    interestExpense: series([[2021, 10], [2022, 12], [2023, 11]]),
    equityIncome: series([[2021, 5], [2022, 6], [2023, 4]]),
    interestIncome: series([[2021, 2], [2022, 3], [2023, 1]]),
  }));
  assert.deepEqual(estimatedYears, [2021, 2022, 2023]);
  assert.equal(opInc.get(2021)!.value, 100 + 10 - 5 - 2);
  assert.equal(opInc.get(2022)!.value, 120 + 12 - 6 - 3);
  assert.equal(opInc.get(2023)!.value, 90 + 11 - 4 - 1);
});

test('pre-tax income already before equity-affiliate income is not reduced by it a second time', () => {
  const { opInc } = operatingIncomeWithFallback(inputs({
    pretaxAfterEquityIncome: series([[2022, 106]]),
    pretaxBeforeEquityIncome: series([[2022, 100], [2023, 104]]),
    interestExpense: series([[2022, 10], [2023, 10]]),
    equityIncome: series([[2022, 6], [2023, 7]]),
  }));
  assert.equal(opInc.get(2022)!.value, 110); // before-equity tag preferred: 100 + 10, no subtraction
  assert.equal(opInc.get(2023)!.value, 114);
});

test('reported operating income always wins and is never mixed with estimates', () => {
  const reported = series([[2022, 50], [2023, 55]]);
  const { opInc, estimatedYears } = operatingIncomeWithFallback(inputs({ reported, pretaxAfterEquityIncome: series([[2020, 40], [2021, 42], [2022, 45], [2023, 48]]) }));
  assert.deepEqual(estimatedYears, []);
  assert.equal(opInc, reported);
  assert.equal(opInc.has(2020), false);
});

test('operating income reported only long ago does not block the estimate for recent years', () => {
  const { opInc, estimatedYears } = operatingIncomeWithFallback(inputs({
    reported: series([[2012, 30]]),
    pretaxAfterEquityIncome: series([[2019, 40], [2020, 41], [2021, 42], [2022, 43], [2023, 44]]),
  }));
  assert.deepEqual(estimatedYears, [2019, 2020, 2021, 2022, 2023]);
  assert.equal(opInc.has(2012), false);
  assert.equal(opInc.get(2023)!.value, 44);
});

test('lenders and insurers get no estimate: interest is an operating cost for a bank', () => {
  const { opInc, estimatedYears } = operatingIncomeWithFallback(inputs({
    pretaxAfterEquityIncome: series([[2023, 10]]), interestExpense: series([[2023, 40]]), financial: true,
  }));
  assert.deepEqual(estimatedYears, []);
  assert.equal(opInc.size, 0);
});

test('one unusual year does not make a steady business look cyclical; repeated swings still do', () => {
  const steady = marginSpread([33, 31, 28, 19, 29])!; // one write-down year
  assert.ok(steady < 5, `steady spread ${steady}`);
  const cyclical = marginSpread([14, 4, 12, 3, 13])!; // swings every year
  assert.ok(cyclical > 5, `cyclical spread ${cyclical}`);
  assert.equal(marginSpread([10, 11]), null);
  assert.ok(Math.abs(marginSpread([10, 12, 14])! - 2) < 1e-9); // fewer than 4 years: plain standard deviation
});

test('a 52/53-week year that ends in the first days of January belongs to the year before', () => {
  assert.equal(fiscalYearOf('2016-01-03'), 2015);
  assert.equal(fiscalYearOf('2017-01-01'), 2016);
  assert.equal(fiscalYearOf('2017-12-31'), 2017); // the next year no longer collides with the one before
  assert.equal(fiscalYearOf('2016-01-31'), 2016); // a January year-end (retailers) keeps its own year, as before
  assert.equal(fiscalYearOf('2015-09-26'), 2015);
});

test('a 1 January opening balance does not replace the 31 December year-end balance', () => {
  const fact = (end: string, val: number, start?: string) => ({ end, val, start, form: '10-K', filed: '2019-02-20', fy: 2018, fp: 'FY', accn: 'x' });
  const cf = { cik: 1, entityName: 'Test', facts: { 'us-gaap': {
    Revenues: { units: { USD: [fact('2017-12-31', 1000e9, '2017-01-01'), fact('2018-12-31', 1100e9, '2018-01-01')] } },
    StockholdersEquity: { units: { USD: [fact('2017-12-31', 100e9), fact('2018-01-01', 95e9), fact('2018-12-31', 110e9)] } },
  } } } as unknown as Parameters<typeof extractProfile>[0];
  const equity = extractProfile(cf, 1e9).financials.commonEquityB;
  assert.deepEqual(equity.map((e) => [e.fy, e.value]), [[2017, 100], [2018, 110]]);
});

// Version 5.14: invested capital is operating capital only.
const yfact = (end: string, val: number, start?: string) => ({ end, val, start, form: '10-K', filed: `${Number(end.slice(0, 4)) + 1}-02-20`, fy: Number(end.slice(0, 4)), fp: 'FY', accn: 'x' });
const usd = (rows: [number, number][], duration = false) => ({ units: { USD: rows.map(([y, v]) => yfact(`${y}-12-31`, v * 1e9, duration ? `${y}-01-01` : undefined)) } });
const yrs = [2019, 2020, 2021, 2022, 2023, 2024];
const companyFacts = (securities: number[], extra: Record<string, unknown> = {}) => ({ cik: 1, entityName: 'Test', facts: { 'us-gaap': {
  Revenues: usd(yrs.map((y, i) => [y, 100 + 10 * i]), true),
  OperatingIncomeLoss: usd(yrs.map((y, i) => [y, 25 + 2.5 * i]), true),
  // Operating capital grows 5 a year; equity also carries the securities pile.
  StockholdersEquity: usd(yrs.map((y, i) => [y, 50 + 5 * i + securities[i]])),
  CashAndCashEquivalentsAtCarryingValue: usd(yrs.map((y) => [y, 10])),
  MarketableSecuritiesCurrent: usd(yrs.map((y, i) => [y, securities[i]])),
  ...extra,
} } }) as unknown as Parameters<typeof extractProfile>[0];

test('tax-rate and diluted-share assumptions retain the filing rows used to calculate them', () => {
  const shares = yrs.map((y, i) => yfact(`${y}-12-31`, (100 + i * 10) * 1e6, `${y}-01-01`));
  const profile = extractProfile(companyFacts([0, 0, 0, 0, 0, 0], {
    IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: usd(yrs.map((y) => [y, 100]), true),
    IncomeTaxExpenseBenefit: usd(yrs.map((y) => [y, 21]), true),
    WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares } },
  }), 1e9);
  assert.equal(profile.taxHistory?.at(-1)?.value, 21);
  assert.deepEqual(profile.taxHistory?.at(-1)?.sources?.map((source) => source.tag).sort(), [
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
    'IncomeTaxExpenseBenefit',
  ]);
  assert.equal(profile.dilutedShareHistory?.at(-1)?.value, 0.15);
  assert.equal(profile.dilutedShareHistory?.at(-1)?.sources?.[0]?.unit, 'shares');
});

test('oil and gas development spending is recognized as capital spending when generic PP&E tags are absent', () => {
  const facts = companyFacts([0, 0, 0, 0, 0, 0], {
    PaymentsToAcquireOilAndGasPropertyAndEquipment: usd(yrs.map((y, i) => [y, i + 1]), true),
  });
  const profile = extractProfile(facts, 1e9);
  assert.equal(profile.capexB, 6);
  assert.equal(profile.operatingHistory?.at(-1)?.capexB, 6);
  assert.deepEqual(profile.revenueHistory.at(-1)?.sources?.[0], {
    tag: 'Revenues', form: '10-K', filed: '2025-02-20', accession: 'x', unit: 'USD', provider: 'sec',
  });
  assert.deepEqual(profile.operatingMarginHistory.at(-1)?.sources?.map((source) => source.tag).sort(), ['OperatingIncomeLoss', 'Revenues']);
  assert.ok(profile.operatingHistory?.at(-1)?.sources?.some((source) => source.tag === 'Revenues'));
});

test('other property and equipment spending is recognized as capital spending', () => {
  const facts = companyFacts([0, 0, 0, 0, 0, 0], {
    PaymentsToAcquireOtherPropertyPlantAndEquipment: usd(yrs.map((y, i) => [y, i + 1]), true),
  });
  const profile = extractProfile(facts, 1e9);
  assert.equal(profile.capexB, 6);
  assert.equal(profile.operatingHistory?.at(-1)?.capexB, 6);
  assert.ok(profile.operatingHistory?.at(-1)?.sources?.some((source) => source.tag === 'PaymentsToAcquireOtherPropertyPlantAndEquipment'));
});

test('a growing or shrinking securities pile does not change sales-to-capital or return on capital', () => {
  const flat = extractProfile(companyFacts([0, 0, 0, 0, 0, 0]), 1e9);
  const growing = extractProfile(companyFacts([0, 20, 40, 60, 80, 100]), 1e9);
  const shrinking = extractProfile(companyFacts([100, 80, 60, 40, 20, 0]), 1e9);
  assert.ok(flat.salesToCapital != null && Math.abs(flat.salesToCapital - 2) < 1e-6, `flat ${flat.salesToCapital}`); // +30 revenue / +15 capital
  assert.equal(growing.salesToCapital, flat.salesToCapital);
  assert.equal(shrinking.salesToCapital, flat.salesToCapital);
  assert.equal(growing.roicAvgPct, flat.roicAvgPct);
});

test('stakes in unconsolidated companies are not operating capital either', () => {
  // Equity carries the operating capital plus stakes that grow 30 a year.
  const facts = companyFacts([0, 0, 0, 0, 0, 0], { EquityMethodInvestments: usd(yrs.map((y, i) => [y, 30 * i])) }) as unknown as { facts: { 'us-gaap': Record<string, ReturnType<typeof usd>> } };
  facts.facts['us-gaap'].StockholdersEquity = usd(yrs.map((y, i) => [y, 50 + 5 * i + 30 * i]));
  const p = extractProfile(facts as unknown as Parameters<typeof extractProfile>[0], 1e9);
  const flat = extractProfile(companyFacts([0, 0, 0, 0, 0, 0]), 1e9);
  assert.equal(p.salesToCapital, flat.salesToCapital);
  assert.equal(p.roicAvgPct, flat.roicAvgPct);
});

test('a lender keeps its securities in invested capital', () => {
  const bankish = { Deposits: usd(yrs.map((y) => [y, 500])), Assets: usd(yrs.map((y) => [y, 800])) };
  const a = extractProfile(companyFacts([0, 20, 40, 60, 80, 100], bankish), 1e9);
  const b = extractProfile(companyFacts([0, 0, 0, 0, 0, 0], bankish), 1e9);
  assert.notEqual(a.salesToCapital, b.salesToCapital, 'for a deposit-taker the securities are the business, so they stay in');
});

// Version 5.16: tag-change guard.
const yrSeries = (start: number, vals: number[]): Annual => new Map(vals.map((value, i) => [start + i, { end: `${start + i}-12-31`, value }]));
const rev6 = yrSeries(2019, [100, 110, 120, 130, 140, 150]);

test('a jump in operating income that pre-tax income does not show is restated as a tag change', () => {
  // Margins 20% for five years, then 45% in the latest year; pre-tax income stays about 2 points below.
  const reported = yrSeries(2019, [20, 22, 24, 26, 28, 67.5]);
  const proxy = yrSeries(2019, [18, 19.8, 21.6, 23.4, 25.2, 27]);
  const g = guardOperatingIncome({ revenue: rev6, reported, proxy });
  assert.deepEqual(g.restated, [2024]);
  assert.ok(Math.abs(g.opInc.get(2024)!.value / 150 * 100 - 20) < 0.01, 'rebuilt on the usual 2-point gap: 18% + 2');
  assert.equal(g.opInc.get(2023)!.value, 28, 'other years untouched');
});

test('a real downturn that pre-tax income also shows is left alone', () => {
  const reported = yrSeries(2019, [20, 22, 24, 26, 28, 3]);
  const proxy = yrSeries(2019, [18, 19.8, 21.6, 23.4, 25.2, 0]);
  const g = guardOperatingIncome({ revenue: rev6, reported, proxy });
  assert.deepEqual(g.restated, []);
  assert.equal(g.opInc.get(2024)!.value, 3);
});

test('a one-off gain below operating income does not trigger a restatement', () => {
  const reported = yrSeries(2019, [20, 22, 24, 26, 28, 30]);
  const proxy = yrSeries(2019, [18, 19.8, 21.6, 23.4, 25.2, 75]); // a large gain on a sale in pre-tax income
  const g = guardOperatingIncome({ revenue: rev6, reported, proxy });
  assert.deepEqual(g.restated, []);
});

test('years missing after the line was last reported are rebuilt when the rebuild tracks closely', () => {
  const reported = yrSeries(2019, [20, 22, 24, 26]); // stops after 2022
  const proxy = yrSeries(2019, [18, 19.8, 21.6, 23.4, 25.2, 27]);
  const g = guardOperatingIncome({ revenue: rev6, reported, proxy });
  assert.deepEqual(g.filled, [2023, 2024]);
  assert.ok(Math.abs(g.opInc.get(2024)!.value - 30) < 0.01, '18% + 2-point gap on 150');
  // With fewer than 3 shared years nothing is filled.
  assert.deepEqual(guardOperatingIncome({ revenue: rev6, reported: yrSeries(2019, [20, 22]), proxy }).filled, []);
});

test('revenue from an older tag is rescaled to the current tag at the switch', () => {
  const current = yrSeries(2021, [95, 105, 115]);       // e.g. revenue excluding excise taxes, from 2021
  const older = yrSeries(2017, [80, 85, 90, 95, 100]);   // revenue including them, 2017–2021
  const { values, spliced } = splicedAnnual([current, older]);
  assert.equal(values.get(2023)!.value, 115);
  assert.ok(Math.abs(values.get(2020)!.value - 95 * 0.95) < 1e-9, 'scaled by 95/100 from the shared year 2021');
  assert.deepEqual(spliced.map((s) => s.years), [[2017, 2018, 2019, 2020]]);
  // Same definition (within 2%): no rescale.
  assert.deepEqual(splicedAnnual([yrSeries(2021, [100, 110]), yrSeries(2019, [90, 95, 101])]).spliced, []);
});

test('a single mis-tagged year in the middle is restated; its neighbours are not', () => {
  const reported = yrSeries(2019, [20, 22, 6, 26, 28, 30]); // 2021 tagged a sub-total: 5% instead of about 20%
  const proxy = yrSeries(2019, [18, 19.8, 21.6, 23.4, 25.2, 27]);
  const g = guardOperatingIncome({ revenue: rev6, reported, proxy });
  assert.deepEqual(g.restated, [2021]);
  assert.ok(Math.abs(g.opInc.get(2021)!.value - 24) < 0.01, '18% + 2-point gap on 120');
});

test('depreciation and depreciable assets in service come from the filings', () => {
  const facts = companyFacts([0, 0, 0, 0, 0, 0], {
    DepreciationDepletionAndAmortization: usd(yrs.map((y) => [y, 12]), true),
    AmortizationOfIntangibleAssets: usd(yrs.map((y) => [y, 2]), true),
    PropertyPlantAndEquipmentGross: usd(yrs.map((y) => [y, 80])),
    ConstructionInProgressGross: usd(yrs.map((y) => [y, 15])),
    Land: usd(yrs.map((y) => [y, 5])),
  });
  const p = extractProfile(facts, 1e9);
  assert.ok(Math.abs((p.depreciationPctRevenue ?? 0) - (10 / 150) * 100) < 0.01, `depreciation is D&A less amortization: ${p.depreciationPctRevenue}`);
  assert.equal(p.depreciableAssetsB, 60, 'gross 80 less 15 under construction and 5 of land');
});

test('a lasting change of definition in the latest years puts only those years back on the earlier basis', () => {
  const rev8 = yrSeries(2017, [100, 110, 120, 130, 140, 150, 160, 170]);
  const proxy = yrSeries(2017, [18, 19.8, 21.6, 23.4, 25.2, 27, 28.8, 30.6]); // 18% every year
  // Reported 20% until 2022, then 40% for 2023-2024 (the line started including something else).
  const two = guardOperatingIncome({ revenue: rev8, reported: yrSeries(2017, [20, 22, 24, 26, 28, 30, 64, 68]), proxy });
  assert.deepEqual(two.restated, [2023, 2024], 'normal years 2017-2022 are left alone');
  assert.ok(Math.abs(two.opInc.get(2024)!.value - 34) < 0.01, '18% + 2-point gap on 170');
  const three = guardOperatingIncome({ revenue: rev8, reported: yrSeries(2017, [20, 22, 24, 26, 28, 60, 64, 68]), proxy });
  assert.deepEqual(three.restated, [2022, 2023, 2024]);
  assert.equal(three.opInc.get(2021)!.value, 28);
});

test('when the company moves to a lower-priority tag, the latest years keep their reported revenue', () => {
  const contract = yrSeries(2018, [95, 100, 105, 110]);          // preferred tag, 2018-2021, then dropped
  const revenues = yrSeries(2020, [110.5, 115.5, 125, 135, 145]); // used from 2020 on, about 5% higher
  const { values } = splicedAnnual([contract, revenues]);
  assert.equal(values.get(2024)!.value, 145, 'the current tag is not rescaled');
  assert.ok(Math.abs(values.get(2018)!.value - 95 * (110.5 / 105)) < 1e-9, 'older years move to the current definition, at the nearest shared year (2020)');
});
