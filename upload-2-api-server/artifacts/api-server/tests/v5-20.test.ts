// Version 5.20: fixes from the IONQ, VRT, APLD and CBRS reports of 17 October 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFundamentals, parseCrwvDebtBreakdown, parseNoBorrowingFinanceObligations, ttmFromFacts, type Fact } from '../src/lib/stock-valuation/sec';
import { extractProfile, interimOperatingMargin } from '../src/lib/stock-valuation/profile';

type Cf = Parameters<typeof extractFundamentals>[0];
const q = (end: string, val: number, start?: string, form = '10-Q'): Fact => ({ end, val, start, form, filed: '2026-10-07', accn: 'x' });
const usd = (...facts: Fact[]) => ({ units: { USD: facts } });
const cf = (tags: Record<string, ReturnType<typeof usd>>): Cf => ({ cik: 1, entityName: 'Test', facts: { 'us-gaap': tags } }) as unknown as Cf;
const BS = '2026-08-31';

test('debt tagged as notes payable includes finance leases but not operating leases (Applied Digital shape)', () => {
  // As in Applied Digital's 10-Q for 31 Aug 2026 ($ thousands): LongTermNotesPayable 6,263,947; NotesPayableCurrent
  // 112,645; finance leases 43,490 + 2,457; operating leases. Rent stays in operating expenses, so operating lease
  // liabilities are not also subtracted as debt.
  const f = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 2_949_909e3)),
    LongTermNotesPayable: usd(q(BS, 6_263_947e3)),
    NotesPayableCurrent: usd(q(BS, 112_645e3)),
    FinanceLeaseLiabilityCurrent: usd(q(BS, 43_490e3)),
    FinanceLeaseLiabilityNoncurrent: usd(q(BS, 2_457e3)),
    OperatingLeaseLiabilityNoncurrent: usd(q(BS, 60_000e3)),
    OperatingLeaseLiabilityCurrent: usd(q(BS, 869e3)),
  }));
  const expected = (6_263_947 + 112_645 + 43_490 + 2_457) * 1e3;
  assert.ok(Math.abs(f.debt!.value - expected) < 1, `${f.debt!.value}`);
  assert.match(f.debt!.tag, /LongTermNotesPayable \+ NotesPayableCurrent \+ FinanceLeaseLiability/);
  assert.match(f.debt!.tag, /operating leases excluded/);
});

test('a consolidated NotesPayable balance is used as total debt without adding its current portion twice', () => {
  const f = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 4_379_000)),
    NotesPayable: usd(q(BS, 589_895_000)),
    NotesPayableCurrent: usd(q(BS, 60_000_000)),
  }));
  assert.equal(f.debt?.value, 589_895_000);
  assert.match(f.debt?.tag ?? '', /NotesPayable/);
  assert.doesNotMatch(f.debt?.tag ?? '', /incomplete/);
});

test('CRWV debt-by-recourse facts reconcile to the 10-Q balance sheet', () => {
  const fact = (name: string, value: string) => `<ix:nonFraction name="crwv:${name}" contextRef="total" unitRef="USD" scale="6">${value}</ix:nonFraction>`;
  const filing = [
    `<xbrli:context id="total"><xbrli:entity><xbrli:identifier>1769628</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>2026-06-30</xbrli:instant></xbrli:period></xbrli:context>`,
    fact('RecourseDebtCurrent', '6,235'), fact('RecourseDebtNonCurrent', '25,170'),
    fact('NonRecourseDebtCurrent', '1,278'), fact('NonRecourseDebtNonCurrent', '2,385'),
    `<ix:nonFraction name="us-gaap:DebtInstrumentCarryingAmount" contextRef="total" unitRef="USD" scale="6">35,551</ix:nonFraction>`,
  ].join('');
  assert.deepEqual(parseCrwvDebtBreakdown(filing, '2026-06-30'), { recourseDebtB: 31.405, nonRecourseDebtB: 3.663, grossDebtB: 35.551 });
});

test('SFM inline finance obligations replace stale debt only when the filing confirms no credit-facility debt', () => {
  const filing = [
    `<xbrli:context id="current"><xbrli:period><xbrli:instant>2026-06-28</xbrli:instant></xbrli:period></xbrli:context>`,
    `<ix:nonFraction name="sfm:FinanceLeaseLiabilityAndFinanceObligationsCurrent" contextRef="current" scale="3">3,025</ix:nonFraction>`,
    `<ix:nonFraction name="us-gaap:FinanceLeaseLiabilityNoncurrent" contextRef="current" scale="3">11,618</ix:nonFraction>`,
    `The Company had no outstanding debt under the Credit Agreement as of June 28, 2026.`,
  ].join('');
  assert.equal(parseNoBorrowingFinanceObligations(filing, '2026-06-28'), 14_643_000);
  assert.equal(parseNoBorrowingFinanceObligations(filing.replace('no outstanding debt', 'outstanding debt'), '2026-06-28'), null);
});

test('gross debt is found when standard debt facts are only available on dimensional rows', () => {
  const f = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)),
    DebtInstrumentCarryingAmount: usd(q(BS, 35.551e9)),
    FinanceLeaseLiability: usd(q(BS, 0.221e9)),
    OperatingLeaseLiability: usd(q(BS, 16.319e9)),
  }));
  assert.equal(f.debt!.value, 35.772e9);
  assert.match(f.debt!.tag, /DebtInstrumentCarryingAmount \+ FinanceLeaseLiability/);
  assert.match(f.debt!.tag, /operating leases excluded/);
});

test('current quarter balance-sheet claims replace stale preferred equity and lease values', () => {
  const p = extractProfile(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q('2026-06-30', 5e9)),
    TemporaryEquityCarryingAmountAttributableToParent: usd(q('2025-03-31', 1.722e9)),
    PreferredStockValue: usd(q('2026-06-30', 0)),
    OperatingLeaseLiability: usd(q('2025-12-31', 8.195e9), q('2026-06-30', 16.319e9)),
  }), 0.5e9);
  assert.equal(p.preferredB, 0);
  assert.equal(p.leaseLiabilityB, 16.319);
});

test('operating-lease liabilities do not trigger a false missing-debt warning', () => {
  const facts = {
    StockholdersEquity: usd(q('2025-12-28', 1_000e6, undefined, '10-K')),
    Liabilities: usd(q('2025-12-28', 2_200e6, undefined, '10-K')),
    LiabilitiesCurrent: usd(q('2025-12-28', 500e6, undefined, '10-K')),
    OperatingLeaseLiabilityNoncurrent: usd(q('2025-12-28', 1_500e6, undefined, '10-K')),
  };
  const profile = extractProfile(cf(facts), 100e6);
  assert.equal(profile.debtUnverified, false);
  assert.doesNotMatch(profile.notes.join(' '), /unusually small versus non-current liabilities/i);
});

test('a reported long-term debt total still wins over notes payable, so nothing is counted twice', () => {
  const f = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)),
    LongTermDebtNoncurrent: usd(q(BS, 5e9)),
    LongTermNotesPayable: usd(q(BS, 3e9)), // a footnote component of the same borrowings
    FinanceLeaseLiabilityNoncurrent: usd(q(BS, 0.2e9)),
  }));
  assert.equal(f.debt!.value, 5.2e9, "Separate finance leases are included; notes are not counted twice");
});

test('long-term investments count with cash, less stakes valued separately (IonQ shape)', () => {
  const base = { CashAndCashEquivalentsAtCarryingValue: usd(q('2026-06-30', 1_235_729e3)), ShortTermInvestments: usd(q('2026-06-30', 883_240e3)) };
  const plain = extractFundamentals(cf(base));
  const withLt = extractFundamentals(cf({ ...base, LongTermInvestments: usd(q('2026-06-30', 840_365e3)) }));
  assert.ok(Math.abs(withLt.cash!.value - plain.cash!.value - 840_365e3) < 1);
  const withStake = extractFundamentals(cf({ ...base, LongTermInvestments: usd(q('2026-06-30', 840_365e3)), EquityMethodInvestments: usd(q('2026-06-30', 40_365e3)) }));
  assert.ok(Math.abs(withStake.cash!.value - plain.cash!.value - 800_000e3) < 1, 'equity-method stakes are added once, elsewhere');
  // Marketable-securities tags, when present, take priority (unchanged).
  const both = extractFundamentals(cf({ ...base, MarketableSecuritiesNoncurrent: usd(q('2026-06-30', 500e6)), LongTermInvestments: usd(q('2026-06-30', 840_365e3)) }));
  assert.ok(Math.abs(both.cash!.value - plain.cash!.value - 500e6) < 1);
});

test('standard available-for-sale current securities count with cash', () => {
  const plain = extractFundamentals(cf({ CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 6.9e9)) }));
  const withSecurities = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 6.9e9)),
    AvailableForSaleSecuritiesCurrent: usd(q(BS, 1.5e9)),
  }));
  assert.equal(withSecurities.cash!.value - plain.cash!.value, 1.5e9);
});

test('current available-for-sale debt securities reported by Nike count with cash', () => {
  const result = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 6.903e9)),
    DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent: usd(q(BS, 1.465e9)),
  }));
  assert.equal(result.cash!.value, 8.368e9);
  assert.match(result.cash!.tag, /short-term investments/);
});

test('a recent listing with one quarterly report gets annualized revenue, marked and warned (Cerebras shape)', () => {
  // First 10-Q: six months to 30 June 2026 and the quarter, with prior-year comparatives; no annual report.
  const facts = [
    q('2026-06-30', 900e6, '2026-01-01'), q('2026-06-30', 500e6, '2026-04-01'),
    q('2025-06-30', 400e6, '2025-01-01'), q('2025-06-30', 220e6, '2025-04-01'),
  ];
  const r = ttmFromFacts(facts, 'us-gaap:Revenues', 'USD')!;
  assert.equal(r.value, 900e6 * 2); // the six-month figure, x 12/6
  assert.match(r.method!, /^Annualized: 6 months to 2026-06-30/);
  const f = extractFundamentals(cf({ Revenues: usd(...facts), CashAndCashEquivalentsAtCarryingValue: usd(q('2026-06-30', 7.9e9)) }));
  assert.ok(f.revenue);
  assert.ok(f.warnings.some((w) => /annualized from the latest quarterly report/.test(w)));
  assert.ok(!f.warnings.some((w) => /Revenue not found/.test(w)));
  // An established filer is unchanged: the annual figure is still used.
  const annual = ttmFromFacts([q('2025-12-31', 2e9, '2025-01-01', '10-K'), ...facts], 'us-gaap:Revenues', 'USD')!;
  assert.doesNotMatch(annual.method!, /Annualized/);
});

test('with no annual report, the operating margin comes from the latest quarterly report and is labelled', () => {
  const tags = {
    Revenues: usd(q('2026-06-30', 900e6, '2026-01-01'), q('2026-06-30', 500e6, '2026-04-01')),
    OperatingIncomeLoss: usd(q('2026-06-30', -90e6, '2026-01-01'), q('2026-06-30', -20e6, '2026-04-01')),
  };
  const m = interimOperatingMargin(cf(tags) as unknown as Parameters<typeof interimOperatingMargin>[0])!;
  assert.equal(m.end, '2026-06-30');
  assert.equal(m.months, 6, 'the longer (year-to-date) period is preferred');
  assert.ok(Math.abs(m.pct - -10) < 1e-9);
  const p = extractProfile(cf(tags) as unknown as Parameters<typeof extractProfile>[0], 0.15e9);
  assert.equal(p.operatingMarginPct, -10);
  assert.equal(p.operatingMarginHistory.length, 0, 'no annual history is invented');
  assert.ok(p.notes.some((n) => /latest quarterly report, 6 months to 2026-06-30/.test(n)));
  assert.equal(interimOperatingMargin(cf({ Revenues: tags.Revenues }) as unknown as Parameters<typeof interimOperatingMargin>[0]), null);
});

// Claims ahead of common shareholders.
const yfact = (y: number, v: number, start = false): Fact => ({ end: `${y}-12-31`, val: v * 1e9, start: start ? `${y}-01-01` : undefined, form: '10-K', filed: `${y + 1}-02-20`, accn: 'x' });
const years = [2021, 2022, 2023, 2024, 2025];
const annual = (f: (y: number, i: number) => number, duration = false) => ({ units: { USD: years.map((y, i) => yfact(y, f(y, i), duration)) } });
const company = (extra: Record<string, unknown>) => ({ cik: 1, entityName: 'Test', facts: { 'us-gaap': {
  Revenues: annual((_, i) => 1 + 0.2 * i, true),
  OperatingIncomeLoss: annual((_, i) => -0.3 + 0.05 * i, true),
  StockholdersEquity: annual(() => 3),
  CashAndCashEquivalentsAtCarryingValue: annual(() => 1),
  ...extra,
} } }) as unknown as Parameters<typeof extractProfile>[0];

test('redeemable stakes in subsidiaries, preferred stock and warrant liabilities are reported as claims', () => {
  const p = extractProfile(company({
    RedeemableNoncontrollingInterestEquityCarryingAmount: annual(() => 2.01),
    TemporaryEquityCarryingAmountAttributableToParent: annual(() => 0.18),
    DerivativeLiabilitiesNoncurrent: annual(() => 3.05),
  }), 0.3e9);
  assert.equal(p.redeemableNciB, 2.01);
  assert.equal(p.preferredB, 0.18);
  assert.equal(p.derivativeLiabilitiesB, 3.05);
  const none = extractProfile(company({}), 0.3e9);
  assert.equal(none.redeemableNciB, null);
  assert.equal(none.preferredB, null);
  assert.equal(none.derivativeLiabilitiesB, null);
});

test('large nonmarketable investments and convertible preferred are flagged for reconciliation, not silently adjusted', () => {
  const p = extractProfile(company({
    OtherLongTermInvestments: annual(() => 131.461),
    EquityMethodInvestments: annual(() => 2.3),
    ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue: annual(() => 18.023),
  }), 0.3e9);
  assert.equal(p.equityInvestmentsB, null, 'the broad investment balance is not double-counted as an equity-method stake');
  assert.equal(p.preferredB, null, 'convertible preferred is not subtracted before dilution is reconciled');
  assert.ok(p.notes.some((n) => /Unreconciled long-term\/nonmarketable investments of \$131\.46bn/.test(n)));
  assert.ok(p.notes.some((n) => /Mandatory convertible preferred stock of \$18\.02bn/.test(n)));
});

test('insurer investment assets are included in common equity, not treated as a missing bridge adjustment', () => {
  const p = extractProfile(company({
    Assets: annual(() => 31.563),
    PremiumsEarnedNet: annual(() => 6, true),
    OtherLongTermInvestments: annual(() => 1.467),
    StockholdersEquity: annual(() => 6.156),
  }), 0.077e9);
  assert.equal(p.equityInvestmentsB, null, 'the insurer excess-return model starts from common equity, which already reflects these assets');
  assert.ok(p.notes.some((n) => /already reflected in common equity used by the equity model/.test(n)));
  assert.ok(!p.notes.some((n) => n.startsWith('Unreconciled long-term/nonmarketable investments')));
});

test("a lender's derivatives are its trade, not a claim on shareholders", () => {
  const bank = extractProfile(company({
    Deposits: annual(() => 500), Assets: annual(() => 800),
    DerivativeLiabilitiesNoncurrent: annual(() => 3.05),
  }), 0.3e9);
  assert.equal(bank.derivativeLiabilitiesB, null);
});

// Independent review of v5.20.
test('a 10-K filer that moves revenue to a new tag in a 10-Q keeps its reported year, not an annualized quarter', () => {
  const f = extractFundamentals(cf({
    Revenues: usd(q('2025-12-31', 40e9, '2025-01-01', '10-K'), q('2024-12-31', 36e9, '2024-01-01', '10-K')),
    RevenueFromContractWithCustomerExcludingAssessedTax: usd(q('2026-03-31', 8e9, '2026-01-01')),
    CashAndCashEquivalentsAtCarryingValue: usd(q('2026-03-31', 1e9)),
  }));
  assert.equal(f.revenue!.value, 40e9);
  assert.ok(!f.warnings.some((w) => /annualized/.test(w)));
});

test('net financial revenue takes precedence over a smaller customer-contract revenue component', () => {
  const f = extractFundamentals(cf({
    RevenuesNetOfInterestExpense: usd(
      q('2025-12-31', 4.0e9, '2025-01-01', '10-K'),
      q('2026-06-30', 2.5e9, '2026-01-01'),
      q('2025-06-30', 2.2e9, '2025-01-01'),
    ),
    RevenueFromContractWithCustomerExcludingAssessedTax: usd(
      q('2025-12-31', 0.55e9, '2025-01-01', '10-K'),
      q('2026-06-30', 0.34e9, '2026-01-01'),
      q('2025-06-30', 0.28e9, '2025-01-01'),
    ),
  }));
  assert.equal(f.revenue?.value, 4.3e9);
  assert.equal(f.revenue?.tag, 'us-gaap:RevenuesNetOfInterestExpense');
});

test('old annualized revenue is withheld when later income statements show the source is stale', () => {
  const f = extractFundamentals(cf({
    Revenues: usd(q('2024-06-30', 0.8e6, '2024-01-01')),
    OperatingIncomeLoss: usd(
      q('2025-12-31', -140e6, '2025-01-01', '10-K'),
      q('2026-06-30', -105e6, '2026-01-01'),
    ),
  }));
  assert.equal(f.revenue, null);
  assert.ok(f.warnings.some((warning) => /Revenue data is stale/.test(warning)));
});

test('current debt is not counted twice, and a total that includes its current portion takes none', () => {
  const both = extractFundamentals(cf({ CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)), DebtCurrent: usd(q(BS, 0.5e9)), ShortTermBorrowings: usd(q(BS, 0.5e9)) }));
  assert.equal(both.debt!.value, 0.5e9, 'DebtCurrent already includes short-term borrowings');
  const conv = extractFundamentals(cf({ CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)), ConvertibleNotesPayable: usd(q(BS, 1e9)), ConvertibleNotesPayableCurrent: usd(q(BS, 0.3e9)) }));
  assert.equal(conv.debt!.value, 1e9);
  const notes = extractFundamentals(cf({ CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)), LongTermNotesPayable: usd(q(BS, 4e9)), LongTermDebtCurrent: usd(q(BS, 0.2e9)) }));
  assert.equal(notes.debt!.value, 4.2e9, 'notes payable fill the non-current part when only LongTermDebtCurrent is tagged');
  const ltnpCur = extractFundamentals(cf({ CashAndCashEquivalentsAtCarryingValue: usd(q(BS, 1e9)), LongTermNotesPayable: usd(q(BS, 4e9)), LongTermNotesPayableCurrent: usd(q(BS, 0.1e9)) }));
  assert.equal(ltnpCur.debt!.value, 4.1e9);
});

test('long-term investments are netted against stakes even when the stake is tagged only in the annual report', () => {
  const f = extractFundamentals(cf({
    CashAndCashEquivalentsAtCarryingValue: usd(q('2026-06-30', 1e9)),
    LongTermInvestments: usd(q('2026-06-30', 2e9)),
    InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures: usd(q('2025-12-31', 1.5e9, undefined, '10-K')),
  }));
  assert.equal(f.cash!.value, 1.5e9, '$2bn of long-term investments less the $1.5bn stake the bridge adds');
});

test('claims count only while current, and derivatives are netted', () => {
  const old = (y: number, v: number): Fact => ({ end: `${y}-12-31`, val: v * 1e9, form: '10-K', filed: `${y + 1}-02-20`, accn: 'x' });
  const p = extractProfile(company({
    DerivativeLiabilitiesNoncurrent: { units: { USD: [old(2021, 0.6), old(2022, 0.6)] } }, // warrants redeemed in 2023
    TemporaryEquityCarryingAmountAttributableToParent: { units: { USD: [old(2021, 1.2)] } }, // converted at the listing
  }), 0.3e9);
  assert.equal(p.derivativeLiabilitiesB, null);
  assert.equal(p.preferredB, null);
  const hedged = extractProfile(company({ DerivativeLiabilitiesNoncurrent: annual(() => 0.4), DerivativeAssetsNoncurrent: annual(() => 0.3) }), 0.3e9);
  assert.equal(hedged.derivativeLiabilitiesB, 0.1);
  const netAsset = extractProfile(company({ DerivativeLiabilitiesNoncurrent: annual(() => 0.2), DerivativeAssetsNoncurrent: annual(() => 0.5) }), 0.3e9);
  assert.equal(netAsset.derivativeLiabilitiesB, 0, 'a net derivative asset is not added');
});

// Version 5.21: contracted backlog for the check against the forecast.
test('remaining performance obligations are reported as backlog while current', () => {
  const p = extractProfile(company({ RevenueRemainingPerformanceObligation: annual(() => 55.6) }), 0.5e9);
  assert.equal(p.backlogB, 55.6);
  const old = (y: number, v: number): Fact => ({ end: `${y}-12-31`, val: v * 1e9, form: '10-K', filed: `${y + 1}-02-20`, accn: 'x' });
  assert.equal(extractProfile(company({ RevenueRemainingPerformanceObligation: { units: { USD: [old(2021, 9)] } } }), 0.5e9).backlogB, null);
});
