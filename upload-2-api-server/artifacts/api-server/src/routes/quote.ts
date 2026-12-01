import { historicalIdentityIssue } from "../lib/stock-valuation/historical-identity";
import { Router, type IRouter } from "express";
import {
  GetQuoteQueryParams,
  GetQuoteResponse,
} from "@workspace/api-zod";
import {
  extractFundamentals,
  unverifiedListedShareBasis,
  fetchBerkshireEquivalentShares,
  fetchCompanyFacts,
  fetchCrwvDebtBreakdown,
  fetchCoverPageSharesForAccession,
  fetchNoBorrowingFinanceObligations,
  lookupCik,
  type Sourced,
} from "../lib/stock-valuation/sec";
import { getPrice, type PriceQuote } from "../lib/stock-valuation/price";
import { factsAsOf, parseAsOf, priceOn } from "../lib/stock-valuation/history";
import { extractProfile } from "../lib/stock-valuation/profile";
import { industryOf } from "../lib/stock-valuation/market";
import { fetchYahooFundamentals } from "../lib/stock-valuation/yahoo-fundamentals";

const router: IRouter = Router();

const edgarLink = (cik: string, accn: string) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, "")}/`;

const toBillions = (source: Sourced | null) =>
  source ? source.value / 1e9 : null;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}

router.get("/quote", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const parsed = GetQuoteQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid ticker symbol." });
    return;
  }

  const symbol = parsed.data.symbol.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,10}$/.test(symbol)) {
    res.status(400).json({ error: "Enter a valid ticker symbol." });
    return;
  }

  // Historical mode: value the company as it stood on a past date, using only filings filed by then
  // and the closing price that day.
  const asOf = parseAsOf(req.query.asOf);
  if (req.query.asOf !== undefined && !asOf) {
    res.status(400).json({ error: "The as-of date must be a past date (YYYY-MM-DD) after 2010." });
    return;
  }
  const identityIssue=historicalIdentityIssue(symbol,asOf);
  if(identityIssue){res.status(422).json({error:identityIssue});return;}
  const historicalPrice = async (): Promise<PriceQuote> => {
    const bar = await priceOn(symbol, asOf!);
    return {
      price: bar.close, currency: "USD", asOf: bar.date, source: "Yahoo Finance (historical close)",
      sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/history`,
      entryDate: bar.nextTradingDate, entryPrice: bar.nextTradingClose,
    };
  };

  // Resolve company identity separately from company facts. A temporary failure of
  // the heavy XBRL endpoint must not turn a known ticker into an unknown business.
  const [priceResult, companyResult] = await Promise.allSettled([
    asOf ? historicalPrice() : getPrice(symbol),
    lookupCik(symbol),
  ]);

  const company = companyResult.status === "fulfilled" ? companyResult.value : null;
  let sic: string | null = null;
  let sicDescription: string | null = null;
  let fundamentals: (ReturnType<typeof extractFundamentals> & { profile: ReturnType<typeof extractProfile> | null }) | null = null;
  let yahooFundamentals: Awaited<ReturnType<typeof fetchYahooFundamentals>> = null;
  const warnings: string[] = [];

  if (company) {
    try {
      const [allFacts, industry] = await Promise.all([
        fetchCompanyFacts(company.cik),
        industryOf(company.cik).catch(() => null),
      ]);
      sic = industry?.sic ?? null;
      sicDescription = industry?.sicDescription ?? null;
      const facts = asOf ? factsAsOf(allFacts, asOf) : allFacts;
      const base = extractFundamentals(facts);
      const shareAccession = base.cash?.accn ?? base.debt?.accn ?? base.shares?.accn;
      if (base.cash && base.debt && base.debt.periodEnd < base.cash.periodEnd
        && base.cash.accn === shareAccession) {
        try {
          const currentFinanceDebt = await fetchNoBorrowingFinanceObligations(company.cik, shareAccession, base.cash.periodEnd);
          if (currentFinanceDebt) {
            base.debt = currentFinanceDebt;
            base.warnings = base.warnings.filter((warning) => !warning.startsWith("Debt taken from "));
          }
        } catch {
          // Keep the existing stale-debt warning; failure to read the filing must not turn missing current debt into zero.
        }
      }
      const coverShares = shareAccession
        ? await fetchCoverPageSharesForAccession(company.cik, shareAccession).catch(() => null)
        : null;
      if (!unverifiedListedShareBasis(facts) && coverShares && (!asOf || coverShares.filed < asOf)) {
        const weightedAverage = base.shares;
        base.shares = {
          ...coverShares,
          method: `${coverShares.method}; period-end common shares are used, potential dilution is not separately included`,
        };
        if (weightedAverage && weightedAverage.value > 0
          && Math.abs(weightedAverage.value / coverShares.value - 1) > 0.02) {
          base.warnings.push("Period-end common shares differ by more than 2% from weighted-average diluted shares; review recent issuance, buybacks and potential dilution.");
        }
        base.warnings = base.warnings.filter((warning) => !warning.startsWith("The company-facts share count is a weighted-average diluted count"));
      }
      if (company.cik === "0001067983" && /^(BRK[-.]A|BRK[-.]B)$/.test(symbol)) {
        const shareClass = /B$/.test(symbol) ? "B" : "A";
        base.shares = await fetchBerkshireEquivalentShares(company.cik, shareClass, asOf);
        if (!base.shares) {
          base.warnings.push("Current Berkshire share-class counts could not be read from the latest filing; the stale single-class share count was discarded.");
        }
        if (base.debt?.tag === "none found" || base.debt?.value === 0) {
          base.debt = null;
          base.warnings = base.warnings.filter((warning) => !warning.startsWith("No debt concepts found — assumed $0"));
          base.warnings.push("Debt could not be reconciled from standardized filing facts; verify it against Berkshire's latest filing before valuing the stock.");
        }
      }
      let profile = null;
      try {
        profile = extractProfile(facts, base.shares?.value ?? null);
        const debtBreakdown = base.debt?.periodEnd && base.debt.accn
          ? await fetchCrwvDebtBreakdown(company.cik, base.debt.accn, base.debt.periodEnd).catch(() => null)
          : null;
        if (company.cik === "0001769628" && !debtBreakdown) {
          base.warnings.push("CRWV's current filing debt-classification facts were unavailable; the gross SEC debt total plus leases is shown, but the recourse split needs verification.");
        }
        if (debtBreakdown && base.debt?.tag.includes("DebtInstrumentCarryingAmount")) {
          // Replace gross instrument debt with the filing's classified balance-sheet
          // totals while preserving finance and operating leases already included.
          const classifiedDebtB = debtBreakdown.recourseDebtB + debtBreakdown.nonRecourseDebtB;
          const grossToClassifiedGapB = debtBreakdown.grossDebtB - classifiedDebtB;
          if (grossToClassifiedGapB > 0.25) {
            base.warnings.push(`CRWV's gross debt fact ($${debtBreakdown.grossDebtB.toFixed(3)}bn) exceeds classified debt ($${classifiedDebtB.toFixed(3)}bn) by $${grossToClassifiedGapB.toFixed(3)}bn; classified debt is used and the gross-to-carrying reconciliation should be reviewed.`);
          }
          const leasesAndOtherDebt = base.debt.value - debtBreakdown.grossDebtB * 1e9;
          base.debt = {
            ...base.debt,
            value: classifiedDebtB * 1e9 + leasesAndOtherDebt,
            tag: "CRWV recourse + non-recourse debt + finance leases; operating leases excluded",
            method: "Classified debt from the latest 10-Q plus finance-lease liabilities; operating-lease liabilities are excluded because rent remains in operating expenses.",
          };
          profile.longTermDebtB = classifiedDebtB;
          profile.nonRecourseDebtB = debtBreakdown.nonRecourseDebtB;
        }
      } catch (error) {
        base.warnings.push(`Company history could not be built: ${errorMessage(error, "unknown error")}`);
      }
      fundamentals = { ...base, profile };
      warnings.push(...base.warnings);
    } catch (error) {
      warnings.push(`${errorMessage(error, "SEC fundamentals unavailable.")} Company identity was retained; retry will reuse cached metadata.`);
    }
  } else if (companyResult.status === "rejected") {
    warnings.push(errorMessage(companyResult.reason, "SEC company identity unavailable."));
  } else {
    warnings.push(`${symbol} not found in SEC EDGAR (non-US listings, ETFs and funds aren't covered).`);
  }

  // Yahoo is an explicitly lower-confidence fallback for live quotes only.
  // Historical mode stays SEC-only to avoid look-ahead and filing-date errors.
  // The tracked review also needs cash and debt. Fetch the lower-confidence
  // fallback when any core field is absent, not only when revenue or shares
  // are missing; the response keeps SEC values field-by-field where available.
  if (!asOf && (!fundamentals?.revenue || !fundamentals?.shares || !fundamentals?.cash || !fundamentals?.debt)) {
    try {
      yahooFundamentals = await fetchYahooFundamentals(symbol);
      if (yahooFundamentals) {
        warnings.push("SEC fundamentals were unavailable or incomplete. Yahoo Finance figures are shown as an unverified backup; verify them against company filings. No firm Buy call should rely on this source.");
      }
    } catch (error) {
      warnings.push(`Yahoo Finance backup unavailable: ${errorMessage(error, "request failed")}`);
    }
  }

  if (priceResult.status === "rejected" && !company) {
    res.status(502).json({
      error: `${errorMessage(priceResult.reason, "Price unavailable.")} ${warnings.join(" ")}`,
    });
    return;
  }

  const price = priceResult.status === "fulfilled" ? priceResult.value : null;
  if (priceResult.status === "rejected") {
    warnings.push(errorMessage(priceResult.reason, "Price unavailable."));
  }
  if (price && price.currency !== "USD") {
    warnings.push(`Price is quoted in ${price.currency}; SEC figures are in USD.`);
  }

  const sourceRow = (field: string, source: Sourced | null) =>
    source && fundamentals
      ? {
          field,
          tag: source.tag,
          method: source.method || null,
          periodEnd: source.periodEnd,
          form: source.form,
          filed: source.filed,
           unit: source.unit,
          url: edgarLink(fundamentals.cik, source.accn),
        }
      : null;

  const preferredDilutionB = fundamentals?.profile?.mandatoryConvertibleSharesHighB ?? 0;
  const reportedSharesB = toBillions(fundamentals?.shares ?? null);
  const sharesUsedB = reportedSharesB == null ? null : reportedSharesB + preferredDilutionB;
  const sharesSource = sourceRow("Shares used in per-share value", fundamentals?.shares ?? null);
  const sharesSourceMethod = sharesSource?.method?.replace(/, potential dilution is not separately included/i, "");
  const secSources = [
    sourceRow("Revenue (TTM)", fundamentals?.revenue ?? null),
    sharesSource && preferredDilutionB > 0
      ? {
          ...sharesSource,
          method: `${sharesSourceMethod ?? "Cover-page common shares"}; includes the upper contractual mandatory-conversion share estimate (${preferredDilutionB.toFixed(3)}bn), before capped-call offset`,
        }
      : sharesSource,
    sourceRow("Cash + short-term investments", fundamentals?.cash ?? null),
    sourceRow("Total debt", fundamentals?.debt ?? null),
  ].filter((row): row is NonNullable<typeof row> => row !== null);
  const yahooFields = new Set(secSources.map((row) => row.field));
  const fallbackSources = (yahooFundamentals?.sources ?? []).filter((row) => !yahooFields.has(row.field));

  const response = GetQuoteResponse.parse({
    symbol,
    name: fundamentals?.entityName || company?.title || price?.name || yahooFundamentals?.name || symbol,
    sic,
    sicDescription,
    price: price?.price ?? null,
    entryDate: price?.entryDate ?? null,
    entryPrice: price?.entryPrice ?? null,
    revenueB: toBillions(fundamentals?.revenue ?? null) ?? yahooFundamentals?.revenueB ?? null,
    sharesB: sharesUsedB ?? yahooFundamentals?.sharesB ?? null,
    cashB: toBillions(fundamentals?.cash ?? null) ?? yahooFundamentals?.cashB ?? null,
    debtB: toBillions(fundamentals?.debt ?? null) ?? yahooFundamentals?.debtB ?? null,
    priceSource: price
      ? {
          source: price.source,
          url: price.sourceUrl,
          asOf: price.asOf,
          currency: price.currency,
          exchange: price.exchange,
        }
      : null,
    sources: [...secSources, ...fallbackSources],
    cik: fundamentals?.cik ?? company?.cik ?? null,
    profile: fundamentals?.profile ?? yahooFundamentals?.profile ?? null,
    warnings: asOf ? [`Historical valuation as of ${asOf}: only filings filed before that date (same-day acceptance timing unverified) and that day's closing price are used.`, ...warnings] : warnings,
    retrievedAt: new Date(),
  });

  res.json(response);
});

export default router;
