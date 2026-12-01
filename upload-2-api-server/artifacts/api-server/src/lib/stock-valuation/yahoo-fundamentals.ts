import type { CompanyProfile, FinancialsBlock, YearValue } from "./profile";

const BASE = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries";
const UA = "Mozilla/5.0 (compatible; Hidden Decimal stock research/1.0)";
const TYPES = [
  "annualTotalRevenue", "annualOperatingIncome", "annualOperatingCashFlow",
  "annualCapitalExpenditure", "annualNetIncome", "annualDilutedAverageShares",
  "annualDepreciationAndAmortization", "annualWorkingCapital",
  "annualCashCashEquivalentsAndShortTermInvestments", "annualCurrentDebt",
  "annualPurchaseOfBusiness", "annualTaxProvision", "annualPretaxIncome",
  "quarterlyTotalRevenue", "quarterlyOrdinarySharesNumber", "quarterlyCashAndCashEquivalents",
  "quarterlyCashCashEquivalentsAndShortTermInvestments", "quarterlyCurrentDebt",
  "quarterlyLongTermDebt",
].join(",");
const DAY = 86400000;

type YValue = { asOfDate?: unknown; reportedValue?: { raw?: unknown } };
type YSeries = { meta?: { symbol?: string[]; type?: string[] }; [key: string]: unknown };
type YPayload = { timeseries?: { result?: YSeries[]; error?: { description?: string } | null } };
type Point = { end: string; value: number };

function parseSeries(payload: YPayload, type: string): Point[] {
  const series = payload.timeseries?.result?.find((row) => row.meta?.type?.[0] === type);
  if (!series) return [];
  const values = series[type];
  if (!Array.isArray(values)) return [];
  return values.flatMap((entry) => {
    const row = entry as YValue;
    const value = Number(row.reportedValue?.raw);
    const end = typeof row.asOfDate === "string" ? row.asOfDate.slice(0, 10) : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(end) && Number.isFinite(value) ? [{ end, value }] : [];
  }).sort((a, b) => a.end.localeCompare(b.end));
}

function latest(points: Point[]) { return points.at(-1) ?? null; }
function toB(value: number | null | undefined) { return value == null ? null : value / 1e9; }
function pct(num: number | null, den: number | null) { return num == null || den == null || den <= 0 ? null : num / den * 100; }

const emptyFinancials: FinancialsBlock = {
  years: 0, commonEquityB: [], netIncomeCommonB: [], roePct: [], preferredB: null,
  goodwillB: null, intangiblesB: null, tangibleCommonB: null, payoutPct3y: null,
  dividendPayoutPct3y: null, dpsHistory: [], bookGrowth5yPct: null, ffoB: [],
  ffoPerShare: [], affoPerShare: [], capImprovementsB: null, operatingCashFlowB: null,
  burnB: null, rdB: null, totalAssetsB: null, notes: [],
};

function buildProfile(
  revenue: Point[], operatingIncome: Point[], operatingCashFlow: Point[], capex: Point[], netIncome: Point[],
  dna: Point[], workingCapital: Point[], annualCash: Point[], currentDebt: Point[],
  acquisitions: Point[], taxProvision: Point[], pretaxIncome: Point[],
): CompanyProfile {
  const revByEnd = new Map(revenue.map((x) => [x.end, x]));
  const byEnd = (points: Point[]) => new Map(points.map((x) => [x.end, x]));
  const dnaByEnd = byEnd(dna), wcByEnd = byEnd(workingCapital), cashByEnd = byEnd(annualCash);
  const currentDebtByEnd = byEnd(currentDebt), acquisitionsByEnd = byEnd(acquisitions);
  const marginHistory = operatingIncome.flatMap((op): YearValue[] => {
    const rev = revByEnd.get(op.end);
    return rev && rev.value > 0 ? [{ fy: Number(op.end.slice(0, 4)), end: op.end, value: op.value / rev.value * 100, sources: [
      { tag: "annualOperatingIncome", form: null, filed: null, accession: null, unit: "USD", provider: "yahoo" },
      { tag: "annualTotalRevenue", form: null, filed: null, accession: null, unit: "USD", provider: "yahoo" },
    ] }] : [];
  });
  const revenueHistory: YearValue[] = revenue.map((x) => ({ fy: Number(x.end.slice(0, 4)), end: x.end, value: toB(x.value)!, sources: [
    { tag: "annualTotalRevenue", form: null, filed: null, accession: null, unit: "USD", provider: "yahoo" },
  ] }));
  const latestRev = revenue.at(-1)?.value ?? null;
  const latestOp = operatingIncome.at(-1)?.value ?? null;
  const latestOcf = operatingCashFlow.at(-1)?.value ?? null;
  const latestCapex = capex.at(-1)?.value ?? null;
  const latestNet = netIncome.at(-1)?.value ?? null;
  const growth = revenue.length > 1 && revenue.at(-2)!.value > 0 ? (revenue.at(-1)!.value / revenue.at(-2)!.value - 1) * 100 : null;
  const taxByEnd = byEnd(taxProvision), pretaxByEnd = byEnd(pretaxIncome);
  const taxHistory: YearValue[] = revenue.slice(-3).flatMap((row) => {
    const tax = taxByEnd.get(row.end), pretax = pretaxByEnd.get(row.end);
    return tax && pretax && pretax.value > 0 ? [{
      fy: Number(row.end.slice(0, 4)), end: row.end, value: tax.value / pretax.value * 100,
      sources: [
        { tag: 'annualTaxProvision', form: null, filed: null, accession: null, unit: 'USD', provider: 'yahoo' as const },
        { tag: 'annualPretaxIncome', form: null, filed: null, accession: null, unit: 'USD', provider: 'yahoo' as const },
      ],
    }] : [];
  });
  const taxRates = revenue.slice(-3).flatMap((row) => {
    const pretax = pretaxByEnd.get(row.end)?.value;
    const tax = taxByEnd.get(row.end)?.value;
    return pretax != null && pretax > 0 && tax != null ? [tax / pretax * 100] : [];
  });
  const averageTax = taxRates.length ? taxRates.reduce((sum, value) => sum + value, 0) / taxRates.length : null;
  const effectiveTaxPct = averageTax == null ? null : Math.min(35, Math.max(5, averageTax));
  const acquisitionsHistory = acquisitions.flatMap((point) => {
    const value = toB(Math.abs(point.value));
    return value == null ? [] : [{ fy: Number(point.end.slice(0, 4)), end: point.end, value }];
  });
  const acquisitionCoverageComplete = revenue.length >= 4 && revenue.slice(-3).every((row) => acquisitionsByEnd.has(row.end));
  const operatingHistory = revenueHistory.map((row) => {
    const capexValue = capex.find((x) => x.end === row.end)?.value;
    const working = wcByEnd.get(row.end)?.value;
    const cashValue = cashByEnd.get(row.end)?.value;
    const debtValue = currentDebtByEnd.get(row.end)?.value;
    // Yahoo working capital includes cash and current debt; remove cash and add back current debt
    // to approximate non-cash operating working capital. Keep it missing if any component is absent.
    const nwc = working != null && cashValue != null && debtValue != null ? (working - cashValue + debtValue) / 1e9 : null;
    return {
      fy: row.fy, end: row.end, revenueB: row.value,
      ebitB: toB(operatingIncome.find((x) => x.end === row.end)?.value ?? null),
      dnaB: toB(dnaByEnd.get(row.end)?.value ?? null),
      capexB: capexValue == null ? null : toB(Math.abs(capexValue)),
      nwcB: nwc,
    };
  });
  const notes = [`Yahoo Finance annual history is used because SEC data was unavailable. ${revenue.length} matched annual revenue observations; figures are not verified against filings.`];
  if (effectiveTaxPct != null && averageTax !== effectiveTaxPct) notes.push(`Yahoo effective tax rate averaged ${averageTax!.toFixed(1)}%; capped to ${effectiveTaxPct}% as a sustainable rate.`);
  if (operatingHistory.some((row) => row.nwcB != null)) notes.push("Yahoo operating reinvestment uses a non-cash working-capital proxy (working capital less cash plus current debt).");
  if (!acquisitionCoverageComplete) notes.push("Yahoo acquisition data do not cover every year in the latest reinvestment window; sales-to-capital is withheld rather than treating missing acquisition spending as zero.");
  return {
    historyYears: revenue.length, revenueHistory, operatingMarginHistory: marginHistory,
    quarterlyOperatingMarginHistory: [], roicHistory: [], operatingMarginPct: pct(latestOp, latestRev),
    operatingMarginEstimated: false, debtUnverified: true, operatingMarginVolatilityPts: null,
    grossMarginPct: null, rdIntensityPct: null, effectiveTaxPct, salesToCapital: null,
    taxHistory,
    roicPct: null, roicAvgPct: null, revenueCagr5yPct: null, revenueCagr10yPct: null,
    eps3yrAvg: null, eps3yrAvgTenYearsAgo: null, profitableYearsOf10: null, dividendYears: null,
    bookValuePerShare: null, currentAssetsB: null, currentLiabilitiesB: null, totalLiabilitiesB: null,
    longTermDebtB: null, interestCoverage: null, operatingCashFlowB: toB(latestOcf),
    capexB: latestCapex == null ? null : toB(Math.abs(latestCapex)), freeCashFlowB: latestOcf == null || latestCapex == null ? null : toB(latestOcf - Math.abs(latestCapex)),
    fcfPositiveYearsOf5: null, revenueGrowth1yPct: growth, sectorFlag: null, stockCompB: null,
    stockCompPctRevenue: null, freeCashFlowAfterStockCompB: null, dilutedSharesCagr3yPct: null,
    operatingMarginAvg10yPct: marginHistory.length ? marginHistory.reduce((sum, x) => sum + x.value, 0) / marginHistory.length : null,
    amortizationPctRevenue: null, depreciationPctRevenue: null, depreciableAssetsB: null,
    adjustedOperatingMarginPct: pct(latestOp, latestRev), acquisitionsHistory, acquisitionsPctRevenue3y: null,
    salesToCapitalHistory: [], salesToCapitalExAcquisitions: null, financials: { ...emptyFinancials },
    leaseLiabilityB: null, minorityInterestB: null, equityInvestmentsB: null,
    operatingHistory,
    nwcPctRevenue: null, qualityHistory: [],
    notes,
  };
}

export type YahooFundamentals = {
  name: string;
  revenueB: number | null;
  sharesB: number | null;
  cashB: number | null;
  debtB: number | null;
  profile: CompanyProfile;
  sources: { field: string; tag: string; method: string | null; periodEnd: string; form: string; filed: string; unit: string; url: string; provider: "yahoo" }[];
};

export async function fetchYahooFundamentals(symbol: string): Promise<YahooFundamentals | null> {
  const url = new URL(`${BASE}/${encodeURIComponent(symbol.replace(/\./g, "-"))}`);
  const now = Math.floor(Date.now() / 1000);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("period1", String(Math.floor(Date.UTC(2000, 0, 1) / 1000)));
  url.searchParams.set("period2", String(now));
  url.searchParams.set("type", TYPES);
  const response = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Yahoo Finance fundamentals request failed (HTTP ${response.status}).`);
  const payload = await response.json() as YPayload;
  const result = payload.timeseries?.result ?? [];
  if (result.some((row) => row.meta?.symbol?.[0]?.toUpperCase() !== symbol.toUpperCase())) throw new Error("Yahoo Finance returned data for a different symbol.");
  const annualRevenue = parseSeries(payload, "annualTotalRevenue");
  const annualOp = parseSeries(payload, "annualOperatingIncome");
  const annualOcf = parseSeries(payload, "annualOperatingCashFlow");
  const annualCapex = parseSeries(payload, "annualCapitalExpenditure");
  const annualNet = parseSeries(payload, "annualNetIncome");
  const annualDna = parseSeries(payload, "annualDepreciationAndAmortization");
  const annualWorkingCapital = parseSeries(payload, "annualWorkingCapital");
  const annualCash = parseSeries(payload, "annualCashCashEquivalentsAndShortTermInvestments");
  const annualCurrentDebt = parseSeries(payload, "annualCurrentDebt");
  const annualAcquisitions = parseSeries(payload, "annualPurchaseOfBusiness");
  const annualTax = parseSeries(payload, "annualTaxProvision");
  const annualPretax = parseSeries(payload, "annualPretaxIncome");
  const annualShares = parseSeries(payload, "annualDilutedAverageShares");
  const quarterlyRevenue = parseSeries(payload, "quarterlyTotalRevenue");
  const quarterlyShares = parseSeries(payload, "quarterlyOrdinarySharesNumber");
  const cashSeries = parseSeries(payload, "quarterlyCashCashEquivalentsAndShortTermInvestments");
  const cash = cashSeries.length ? latest(cashSeries) : latest(parseSeries(payload, "quarterlyCashAndCashEquivalents"));
  const currentDebt = latest(parseSeries(payload, "quarterlyCurrentDebt"));
  const longDebt = latest(parseSeries(payload, "quarterlyLongTermDebt"));
  const debtValues = [currentDebt, longDebt].filter((point): point is Point => point !== null);
  if (!annualRevenue.length) return null;
  const matchedRevenue = annualRevenue.filter((row) => annualOp.some((op) => op.end === row.end));
  const latestAnnual = latest(annualRevenue)!;
  const recentQuarters = quarterlyRevenue.slice(-4);
  const quarterSpan = recentQuarters.length === 4 ? Date.parse(recentQuarters[3].end) - Date.parse(recentQuarters[0].end) : 0;
  const quarterFresh = recentQuarters.length === 4 && Date.now() - Date.parse(recentQuarters[3].end) <= 270 * DAY;
  const hasTtm = quarterFresh && quarterSpan >= 240 * DAY && quarterSpan <= 400 * DAY;
  const ttmPoint = hasTtm
    ? { end: recentQuarters[3].end, value: recentQuarters.reduce((sum, row) => sum + row.value, 0) }
    : latestAnnual;
  const sharePoint = latest(quarterlyShares) ?? latest(annualShares);
  const retrievedDate = new Date().toISOString().slice(0, 10);
  const baseUrl = `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials`;
  const addSource = (field: string, tag: string, point: Point | null) => point && ({
    field, tag, method: "Yahoo Finance reported-value series; not independently checked against a filing.",
    periodEnd: point.end, form: "Yahoo Finance", filed: retrievedDate,
    unit: field === "Shares used in per-share value" ? "shares" : "USD",
    url: baseUrl, provider: "yahoo" as const,
  });
  const profile = buildProfile(matchedRevenue, annualOp, annualOcf, annualCapex, annualNet, annualDna, annualWorkingCapital, annualCash, annualCurrentDebt, annualAcquisitions, annualTax, annualPretax);
  return {
    name: symbol, revenueB: toB(ttmPoint.value), sharesB: toB(sharePoint?.value ?? null),
    cashB: toB(cash?.value ?? null), debtB: debtValues.length ? toB(debtValues.reduce((sum, point) => sum + point.value, 0)) : null,
    profile,
    sources: [
      addSource("Revenue (TTM)", hasTtm ? "sum of latest four quarterlyTotalRevenue observations" : "annualTotalRevenue (TTM proxy; annual only)", ttmPoint),
      addSource("Shares used in per-share value", sharePoint === latest(quarterlyShares) ? "quarterlyOrdinarySharesNumber" : "annualDilutedAverageShares", sharePoint),
      addSource("Cash + short-term investments", cashSeries.length ? "quarterlyCashCashEquivalentsAndShortTermInvestments" : "quarterlyCashAndCashEquivalents", cash),
      addSource("Total debt", "quarterlyCurrentDebt + quarterlyLongTermDebt", longDebt ?? currentDebt),
    ].filter((item): item is NonNullable<typeof item> => item !== null),
  };
}
