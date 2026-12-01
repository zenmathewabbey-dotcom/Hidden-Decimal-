// hidden-decimal/validation-r11/extract-production.ts
import { readFileSync, writeFileSync } from "node:fs";

// hidden-decimal/artifacts/api-server/src/lib/stock-valuation/sec.ts
var DAY = 864e5;
var days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
var REPORT_FORMS = /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/;
var SEC_MIN_GAP_MS = Number(process.env.SEC_MIN_GAP_MS || 140);
var SEC_MAX_RETRIES = Number(process.env.SEC_MAX_RETRIES || 5);
var SEC_CACHE_TTL_MS = Number(process.env.SEC_CACHE_TTL_MS || 6 * 60 * 60 * 1e3);
var configuredCacheMb = Number(process.env.SEC_CACHE_MAX_MB ?? 200);
var SEC_CACHE_MAX_BYTES = (Number.isFinite(configuredCacheMb) && configuredCacheMb > 0 ? Math.min(configuredCacheMb, 4096) : 200) * 1024 * 1024;
if (!process.env.SEC_USER_AGENT?.trim()) {
  console.warn('SEC_USER_AGENT is not set. The SEC asks automated tools to identify themselves with a real name and email (for example "Jane Doe jane@company.com"); requests with a generic identity can be blocked.');
}
var secChain = Promise.resolve();
function series(cf, tax, tag) {
  const concept = cf.facts?.[tax]?.[tag];
  if (!concept?.units) return null;
  const unitKeys = Object.keys(concept.units);
  if (!unitKeys.length) return null;
  const unit = unitKeys.includes("USD") ? "USD" : unitKeys.includes("shares") ? "shares" : unitKeys[0];
  const facts = concept.units[unit].filter((f) => Number.isFinite(f.val) && REPORT_FORMS.test(f.form));
  return facts.length ? { facts, unit } : null;
}
function dedupe(facts) {
  const m = /* @__PURE__ */ new Map();
  for (const f of facts) {
    const k = `${f.start || ""}|${f.end}`;
    const cur = m.get(k);
    if (!cur || f.filed > cur.filed) m.set(k, f);
  }
  return [...m.values()];
}
function src(f, tag, unit, extra = {}) {
  return { value: f.val, tag, periodEnd: f.end, periodStart: f.start, form: f.form, filed: f.filed, accn: f.accn, unit, ...extra };
}
function normalizeWeightedShares(value, coverPageShares) {
  if (!Number.isFinite(value) || !Number.isFinite(coverPageShares) || value <= 0 || coverPageShares <= 0) return { value, scaled: false };
  const ratio = value / coverPageShares;
  const thousandScaledRatio = value * 1e3 / coverPageShares;
  return ratio < 0.01 && thousandScaledRatio >= 0.5 && thousandScaledRatio <= 2 ? { value: value * 1e3, scaled: true } : { value, scaled: false };
}
function ttmFromFacts(raw, tag, unit, annualize = true) {
  const facts = dedupe(raw.filter((f) => f.start));
  const dur = (f) => days(f.start, f.end);
  const annuals = facts.filter((f) => dur(f) >= 350 && dur(f) <= 380).sort((a, b) => a.end.localeCompare(b.end));
  const partials = facts.filter((f) => dur(f) < 350);
  const fy = annuals.at(-1);
  if (fy) {
    const ytd2 = partials.filter((f) => f.end > fy.end && Math.abs(days(fy.end, f.start) - 1) <= 10).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    if (ytd2) {
      const len = dur(ytd2);
      const prior = partials.find((f) => Math.abs(dur(f) - len) <= 10 && Math.abs(days(f.end, ytd2.end) - 365) <= 10);
      if (prior) {
        return src(ytd2, tag, unit, {
          value: fy.val + ytd2.val - prior.val,
          periodStart: prior.end,
          method: `TTM = FY ending ${fy.end} + YTD ${ytd2.end} \u2212 prior YTD ${prior.end}`
        });
      }
    }
    return src(fy, tag, unit, { method: "Latest fiscal year" });
  }
  const qs = partials.filter((f) => dur(f) >= 80 && dur(f) <= 100).sort((a, b) => a.end.localeCompare(b.end));
  const last4 = qs.slice(-4);
  if (last4.length === 4 && days(last4[0].start, last4[3].end) >= 350 && days(last4[0].start, last4[3].end) <= 380 && last4.every((f, i) => i === 0 || days(last4[i - 1].end, f.start) === 1)) {
    return src(last4[3], tag, unit, {
      value: last4.reduce((s, f) => s + f.val, 0),
      periodStart: last4[0].start,
      method: "TTM = sum of last 4 quarters"
    });
  }
  const latestEnd = partials.filter((f) => dur(f) >= 80).map((f) => f.end).sort().at(-1);
  const ytd = annualize && latestEnd ? partials.filter((f) => f.end === latestEnd && dur(f) >= 80).sort((a, b) => dur(b) - dur(a))[0] : void 0;
  if (ytd) {
    const months = Math.min(11, Math.max(1, Math.round(dur(ytd) / 30.44)));
    return src(ytd, tag, unit, {
      value: ytd.val * 12 / months,
      periodStart: ytd.start,
      method: `Annualized: ${months} months to ${ytd.end} x 12/${months} (no annual report yet)`
    });
  }
  return null;
}
function instants(cf, tax, tag) {
  const s = series(cf, tax, tag);
  if (!s) return null;
  const facts = dedupe(s.facts.filter((f) => !f.start)).sort((a, b) => a.end.localeCompare(b.end));
  return facts.length ? { facts, unit: s.unit } : null;
}
function latest(cf, tax, tag) {
  const s = instants(cf, tax, tag);
  return s ? { fact: s.facts.at(-1), unit: s.unit } : null;
}
function at(cf, tax, tag, date) {
  const s = instants(cf, tax, tag);
  const f = s?.facts.find((x) => x.end === date);
  return f ? { fact: f, unit: s.unit } : null;
}
var NOTES_NONCURRENT = [
  "LongTermNotesPayable",
  "OtherLongTermDebtNoncurrent",
  "SecuredLongTermDebt",
  "SeniorLongTermNotes",
  "ConvertibleDebtNoncurrent",
  "ConvertibleNotesPayable",
  "LongTermLoansPayable",
  "LongTermLineOfCredit"
];
var NOTES_CURRENT = ["LongTermNotesPayableCurrent", "NotesPayableCurrent", "ConvertibleNotesPayableCurrent", "LoansPayableCurrent", "DebtCurrent"];
var NOTES_TOTALS = ["ConvertibleNotesPayable"];
function currentStakes(cf, bsDate) {
  let best = null;
  for (const tag of ["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"]) {
    const s = instants(cf, "us-gaap", tag);
    const f = s?.facts.filter((x) => x.end <= bsDate && days(x.end, bsDate) <= 460).at(-1);
    if (f && (!best || f.end > best.end)) best = f;
  }
  return best ? Math.max(0, best.val) : 0;
}
var ANNUAL_REPORT = /^(10-K|20-F|40-F|10-KT)(\/A)?$/;
function latestAnnualFlow(cf, tags) {
  let best = null;
  for (const tag of tags) {
    const s = series(cf, "us-gaap", tag);
    if (!s) continue;
    const annual = dedupe(s.facts.filter((f) => f.start && ANNUAL_REPORT.test(f.form) && days(f.start, f.end) >= 350 && days(f.start, f.end) <= 380)).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    if (annual && (!best || annual.end > best.end)) best = annual;
  }
  return best;
}
var DEBT_UNVERIFIED = "Debt is unverified";
function debtConsistencyWarning(debt, interest, revenue, debtAtStart) {
  if (!(interest != null && interest > 0) || !(revenue != null && revenue > 0) || interest < 2e-3 * revenue) return null;
  const borrowed = Math.max(debt ?? 0, debtAtStart ?? 0);
  if (borrowed > 0 && !(debt != null && debt > 0)) return null;
  const bn = (v) => `$${(v / 1e9).toFixed(2)}bn`;
  if (!(debt != null && debt > 0)) return `${DEBT_UNVERIFIED}: interest expense of ${bn(interest)} was reported, but no debt was found under the standard tags. Check borrowings in the latest filing.`;
  const rate = interest / borrowed;
  if (rate > 0.25) return `${DEBT_UNVERIFIED}: interest expense of ${bn(interest)} implies a ${(rate * 100).toFixed(0)}% rate on the ${bn(borrowed)} of debt found, so part of the borrowings is probably tagged under other names (a finance arm, for example), or the interest includes interest paid on customer balances. Check total debt in the latest filing.`;
  return null;
}
var REVENUE_TAGS = [
  ["us-gaap", "RevenuesNetOfInterestExpense"],
  ["us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"],
  ["us-gaap", "Revenues"],
  ["us-gaap", "RevenueFromContractWithCustomerIncludingAssessedTax"],
  ["us-gaap", "SalesRevenueNet"],
  ["us-gaap", "RevenuesNetOfInterestExpense"],
  ["ifrs-full", "Revenue"]
];
function extractFundamentals(cf) {
  const warnings = [];
  const cik = String(cf.cik).padStart(10, "0");
  let revenue = null;
  for (const annualize of [false, true]) {
    for (const [tax, tag] of REVENUE_TAGS) {
      const s = series(cf, tax, tag);
      if (!s) continue;
      const r = ttmFromFacts(s.facts, `${tax}:${tag}`, s.unit, annualize);
      if (r && (!revenue || r.periodEnd > revenue.periodEnd)) revenue = r;
    }
    if (revenue) break;
  }
  if (latest(cf, "us-gaap", "Deposits")) {
    const ni = series(cf, "us-gaap", "InterestIncomeExpenseNet"), fees = series(cf, "us-gaap", "NoninterestIncome");
    const a = ni ? ttmFromFacts(ni.facts, "us-gaap:InterestIncomeExpenseNet", ni.unit, false) : null;
    const b = fees ? ttmFromFacts(fees.facts, "us-gaap:NoninterestIncome", fees.unit, false) : null;
    if (a && b && a.unit === b.unit && a.periodEnd === b.periodEnd && a.periodStart === b.periodStart && (!revenue || a.periodEnd >= revenue.periodEnd) && revenue?.tag !== "us-gaap:RevenuesNetOfInterestExpense")
      revenue = { ...a, value: a.value + b.value, tag: "InterestIncomeExpenseNet + NoninterestIncome", filed: a.filed > b.filed ? a.filed : b.filed, method: "Bank net interest income plus noninterest income; matching periods" };
  }
  const latestIncomeEnd = ["OperatingIncomeLoss", "NetIncomeLoss"].flatMap((tag) => cf.facts?.["us-gaap"]?.[tag]?.units?.USD ?? []).filter((fact) => fact.start && REPORT_FORMS.test(fact.form)).map((fact) => fact.end).sort().at(-1);
  if (revenue && latestIncomeEnd && days(revenue.periodEnd, latestIncomeEnd) > 365) {
    warnings.push(`Revenue data is stale: the latest revenue fact ends ${revenue.periodEnd}, while later income-statement facts extend to ${latestIncomeEnd}. No current revenue tag was found.`);
    revenue = null;
  }
  if (!revenue) warnings.push("Revenue not found in SEC XBRL data \u2014 enter it manually.");
  else if (/^Annualized/.test(revenue.method ?? "")) warnings.push(`Revenue is annualized from the latest quarterly report (${revenue.method.replace(/^Annualized: /, "")}); the value is indicative until an annual report is filed.`);
  let cash = null;
  const cashTags = [
    ["us-gaap", "CashAndCashEquivalentsAtCarryingValue"],
    ["us-gaap", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    ["us-gaap", "Cash"],
    ["ifrs-full", "CashAndCashEquivalents"]
  ];
  let cashBest = null;
  for (const [tax, tag] of cashTags) {
    const l = latest(cf, tax, tag);
    if (l && (!cashBest || l.fact.end > cashBest.fact.end)) cashBest = { ...l, tax, tag };
  }
  const bsDate = cashBest?.fact.end;
  if (cashBest && bsDate) {
    const tax = cashBest.tax;
    const sti = tax === "us-gaap" ? at(cf, tax, "ShortTermInvestments", bsDate) || at(cf, tax, "MarketableSecuritiesCurrent", bsDate) || at(cf, tax, "DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent", bsDate) || at(cf, tax, "AvailableForSaleSecuritiesCurrent", bsDate) || at(cf, tax, "AvailableForSaleSecuritiesDebtSecuritiesCurrent", bsDate) : at(cf, tax, "CurrentInvestments", bsDate);
    const tags = [`${tax}:${cashBest.tag}`];
    let val = cashBest.fact.val;
    if (sti) {
      val += sti.fact.val;
      tags.push("+ short-term investments");
    }
    const lti = tax === "us-gaap" ? at(cf, tax, "MarketableSecuritiesNoncurrent", bsDate) || at(cf, tax, "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent", bsDate) || at(cf, tax, "HeldToMaturitySecuritiesNoncurrent", bsDate) : null;
    if (lti && lti.fact.val > 0) {
      val += lti.fact.val;
      tags.push("+ long-term marketable securities");
    } else if (tax === "us-gaap") {
      const lt = at(cf, tax, "LongTermInvestments", bsDate)?.fact.val ?? 0;
      const stakes = lt > 0 ? currentStakes(cf, bsDate) : 0;
      if (lt - stakes > 0) {
        val += lt - stakes;
        tags.push(stakes > 0 ? "+ long-term investments (less equity-method stakes)" : "+ long-term investments");
      }
    }
    cash = src(cashBest.fact, tags.join(" "), cashBest.unit, { value: val });
  } else {
    warnings.push("Cash not found in SEC XBRL data \u2014 enter it manually.");
  }
  const debtAt = (date) => {
    const g = (tag2, tax = "us-gaap") => at(cf, tax, tag2, date)?.fact.val;
    let total;
    let tag = "";
    let currentIncludesShortTerm = false;
    if (g("LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities") != null) {
      total = g("LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities");
      tag = "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities";
    } else if (g("LongTermDebtAndCapitalLeaseObligations") != null) {
      const current = g("LongTermDebtAndCapitalLeaseObligationsCurrent") ?? g("LongTermDebtCurrent") ?? g("DebtCurrent") ?? 0;
      total = g("LongTermDebtAndCapitalLeaseObligations") + current;
      tag = `LongTermDebtAndCapitalLeaseObligations + current debt (${current ? "included" : "not reported"})`;
    } else if (g("LongTermDebtNoncurrent") != null || g("LongTermDebtCurrent") != null) {
      const notesNc = g("LongTermDebtNoncurrent") == null ? NOTES_NONCURRENT.filter((t) => !NOTES_TOTALS.includes(t)).find((t) => g(t) != null) : void 0;
      if (!g("LongTermDebtCurrent") && g("DebtCurrent")) currentIncludesShortTerm = true;
      total = (g("LongTermDebtNoncurrent") ?? (notesNc ? g(notesNc) : 0)) + (g("LongTermDebtCurrent") || g("DebtCurrent") || 0);
      tag = `${notesNc ?? "LongTermDebtNoncurrent"} + LongTermDebtCurrent`;
    } else if (g("LongTermDebt") != null) {
      if (g("LongTermDebtCurrent") == null && g("DebtCurrent") != null) currentIncludesShortTerm = true;
      total = g("LongTermDebt") + (g("LongTermDebtCurrent") ?? g("DebtCurrent") ?? 0);
      tag = "LongTermDebt + current debt";
    } else if (g("DebtInstrumentCarryingAmount") != null) {
      const financeLease = g("FinanceLeaseLiability") ?? (g("FinanceLeaseLiabilityNoncurrent") != null || g("FinanceLeaseLiabilityCurrent") != null ? (g("FinanceLeaseLiabilityNoncurrent") || 0) + (g("FinanceLeaseLiabilityCurrent") || 0) : 0);
      total = g("DebtInstrumentCarryingAmount") + financeLease;
      tag = financeLease > 0 ? "DebtInstrumentCarryingAmount + FinanceLeaseLiability" : "DebtInstrumentCarryingAmount";
    } else if (NOTES_NONCURRENT.some((t) => g(t) != null) || NOTES_CURRENT.some((t) => g(t) != null)) {
      const nc = NOTES_NONCURRENT.find((t) => g(t) != null);
      const cur = nc && NOTES_TOTALS.includes(nc) ? void 0 : NOTES_CURRENT.find((t) => g(t) != null);
      if (cur === "DebtCurrent") currentIncludesShortTerm = true;
      const finLease = g("FinanceLeaseLiabilityNoncurrent") != null || g("FinanceLeaseLiabilityCurrent") != null ? (g("FinanceLeaseLiabilityNoncurrent") || 0) + (g("FinanceLeaseLiabilityCurrent") || 0) : g("FinanceLeaseLiability");
      total = (nc ? g(nc) : 0) + (cur ? g(cur) : 0) + (finLease && finLease > 0 ? finLease : 0);
      tag = [nc, cur, finLease && finLease > 0 ? "FinanceLeaseLiability" : null].filter(Boolean).join(" + ");
    } else if (g("NoncurrentBorrowings", "ifrs-full") != null || g("CurrentBorrowings", "ifrs-full") != null) {
      total = (g("NoncurrentBorrowings", "ifrs-full") || 0) + (g("CurrentBorrowings", "ifrs-full") || 0);
      tag = "ifrs-full:NoncurrentBorrowings + CurrentBorrowings";
    }
    const st = currentIncludesShortTerm ? void 0 : g("ShortTermBorrowings") ?? (g("CommercialPaper") != null || g("ShortTermBankLoansAndNotesPayable") != null ? (g("CommercialPaper") ?? 0) + (g("ShortTermBankLoansAndNotesPayable") ?? 0) : void 0);
    if (st != null) {
      total = (total || 0) + st;
      tag += (tag ? " + " : "") + "ShortTermBorrowings/CommercialPaper";
    }
    if (total != null && !/CapitalLease|FinanceLease/.test(tag)) {
      const fl = g("FinanceLeaseLiability") ?? (g("FinanceLeaseLiabilityCurrent") ?? 0) + (g("FinanceLeaseLiabilityNoncurrent") ?? 0);
      if (fl > 0) {
        total += fl;
        tag += " + FinanceLeaseLiability";
      }
    }
    const lease = g("OperatingLeaseLiability") ?? (g("OperatingLeaseLiabilityNoncurrent") != null || g("OperatingLeaseLiabilityCurrent") != null ? (g("OperatingLeaseLiabilityNoncurrent") || 0) + (g("OperatingLeaseLiabilityCurrent") || 0) : void 0);
    if (lease != null && lease > 0) tag += " (operating leases excluded; rent remains in operating expenses)";
    if ((g("NotesPayable") != null || g("SecuredDebt") != null) && (total == null || !tag || tag.startsWith("ShortTermBorrowings"))) {
      return { total: void 0, tag: "incomplete: notes/secured debt require original-filing reconciliation" };
    }
    return { total, tag };
  };
  let debt = null;
  if (bsDate) {
    const f0 = cashBest.fact;
    const { total, tag } = debtAt(bsDate);
    if (total != null) {
      debt = src(f0, tag, "USD", { value: total });
    } else if (tag.startsWith("incomplete:")) {
      warnings.push(`${DEBT_UNVERIFIED}: ${tag}. No partial debt total is supplied.`);
    } else {
      const l = latest(cf, "us-gaap", "LongTermDebt");
      if (l) {
        debt = src(l.fact, "LongTermDebt", l.unit);
        warnings.push(`Debt taken from ${l.fact.end}, not the latest balance-sheet date (${bsDate}).`);
      } else {
        debt = src(f0, "none found", "USD", { value: 0 });
        warnings.push("No debt concepts found \u2014 assumed $0. Verify in the latest filing.");
      }
    }
  }
  let shares = null;
  const wad = series(cf, "us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding");
  if (wad) {
    const ds = dedupe(wad.facts.filter((f) => f.start)).sort((a, b) => a.end.localeCompare(b.end) || days(b.start, b.end) - days(a.start, a.end));
    const lastEnd = ds.at(-1)?.end;
    const pick = ds.filter((f) => f.end === lastEnd).sort((a, b) => days(a.start, a.end) - days(b.start, b.end))[0];
    if (pick) shares = src(
      pick,
      "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding",
      "shares",
      { method: "Weighted-average diluted, latest reported period" }
    );
  }
  const common = latest(cf, "us-gaap", "CommonStockSharesOutstanding");
  if (common && bsDate && Math.abs(days(common.fact.end, bsDate)) <= 120 && (!shares || common.fact.end > shares.periodEnd)) {
    shares = src(common.fact, "us-gaap:CommonStockSharesOutstanding", "shares", { method: "Period-end common shares; potential dilution not separately included" });
  }
  if (shares && bsDate && days(shares.periodEnd, bsDate) > 120) {
    warnings.push(`Share count ends ${shares.periodEnd}, too old for the ${bsDate} balance sheet. A current share count is required.`);
    shares = null;
  }
  const dei = cf.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares;
  let coverPageShares = null;
  let coverPageSource = null;
  if (dei?.length) {
    const lastEnd = dei.reduce((m, f) => f.end > m ? f.end : m, "");
    const sameDate = dei.filter((f) => f.end === lastEnd);
    const lastAccn = sameDate.reduce((m, f) => f.filed > m.filed ? f : m).accn;
    const classes = sameDate.filter((f) => f.accn === lastAccn);
    const total = classes.reduce((s, f) => s + f.val, 0);
    coverPageShares = total;
    if (bsDate && Math.abs(Date.parse(lastEnd) - Date.parse(bsDate)) <= 366 * 24 * 60 * 60 * 1e3) {
      coverPageSource = src(classes[0], "dei:EntityCommonStockSharesOutstanding", "shares", {
        value: total,
        method: classes.length > 1 ? `Period-end cover-page common shares outstanding; ${classes.length} reported classes summed; potential dilution not separately included` : "Period-end cover-page common shares outstanding; potential dilution not separately included"
      });
    }
  }
  if (!shares && coverPageSource) shares = coverPageSource;
  if (shares && coverPageShares != null && shares.tag === "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding") {
    const normalized = normalizeWeightedShares(shares.value, coverPageShares);
    if (normalized.scaled) {
      shares = { ...shares, value: normalized.value, method: "Weighted-average diluted shares scaled \xD71,000 after cover-page reconciliation" };
      warnings.push("Weighted-average diluted shares were reported 1,000\xD7 below cover-page shares; scaled after cross-checking the same filing.");
    }
  }
  if (shares?.tag === "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding") {
    warnings.push("The company-facts share count is a weighted-average diluted count, not a current share count; the quote route attempts a current cover-page reconciliation.");
  }
  if (!shares) warnings.push("Share count not found \u2014 enter it manually.");
  for (const s of [revenue, cash, debt]) {
    if (s && s.unit !== "USD") warnings.push(`${s.tag} is reported in ${s.unit}, not USD \u2014 convert before comparing to the share price.`);
  }
  const interestFact = latestAnnualFlow(cf, ["InterestExpense", "InterestExpenseDebt", "InterestExpenseNonoperating"]);
  const interest = interestFact && bsDate && Math.abs(days(interestFact.end, bsDate)) <= 460 ? interestFact : null;
  if (interest && debt) {
    const priorYearEnd = new Date(Date.parse(`${interest.start}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
    const debtWarning = debtConsistencyWarning(debt.value, interest.val, revenue?.value ?? null, debtAt(priorYearEnd).total ?? null);
    if (debtWarning) warnings.push(debtWarning);
  }
  return { cik, entityName: cf.entityName, revenue, shares, cash, debt, warnings };
}

// hidden-decimal/artifacts/api-server/src/lib/stock-valuation/history.ts
function factsAsOf(cf, asOf) {
  const facts = {};
  for (const [tax, concepts] of Object.entries(cf.facts ?? {})) {
    const outTax = {};
    for (const [tag, concept] of Object.entries(concepts)) {
      if (!concept?.units) continue;
      const units = {};
      for (const [u, arr] of Object.entries(concept.units)) {
        const kept = arr.filter((f) => f.filed < asOf);
        if (kept.length) units[u] = kept;
      }
      if (Object.keys(units).length) outTax[tag] = { ...concept, units };
    }
    facts[tax] = outTax;
  }
  return { ...cf, facts };
}

// hidden-decimal/artifacts/api-server/src/lib/stock-valuation/profile.ts
var DAY2 = 864e5;
var days2 = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY2;
var ANNUAL_FORMS = /^(10-K|20-F|40-F|10-KT)(\/A)?$/;
function calculateOperatingMarginPct(operatingIncome, revenue) {
  if (operatingIncome == null || revenue == null || !Number.isFinite(operatingIncome) || !Number.isFinite(revenue) || revenue <= 0) return null;
  const pct = operatingIncome / revenue * 100;
  return Number.isFinite(pct) ? pct : null;
}
function fiscalYearOf(end) {
  const d = /* @__PURE__ */ new Date(`${end.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return Number(end.slice(0, 4));
  d.setUTCDate(d.getUTCDate() - 7);
  return d.getUTCFullYear();
}
function operatingIncomeWithFallback(x) {
  const proxy = proxyOperatingIncome(x);
  const lastPretax = [...proxy.keys()].sort((a, b) => a - b).at(-1);
  const reportedRecently = [...x.reported.keys()].some((fy) => lastPretax === void 0 || fy >= lastPretax - 4);
  if (x.financial || reportedRecently || !proxy.size) return { opInc: x.reported, estimatedYears: [] };
  return { opInc: proxy, estimatedYears: [...proxy.keys()].sort((a, b) => a - b) };
}
function proxyOperatingIncome(x) {
  const out2 = /* @__PURE__ */ new Map();
  const years2 = [.../* @__PURE__ */ new Set([...x.pretaxAfterEquityIncome.keys(), ...x.pretaxBeforeEquityIncome.keys()])].sort((a, b) => a - b);
  for (const fy of years2) {
    const before = x.pretaxBeforeEquityIncome.get(fy);
    const after = x.pretaxAfterEquityIncome.get(fy);
    const base = before ?? after;
    const exEquity = before ? before.value : after.value - (x.equityIncome.get(fy)?.value ?? 0);
    const value = exEquity + (x.interestExpense.get(fy)?.value ?? 0) - (x.interestIncome.get(fy)?.value ?? 0);
    if (Number.isFinite(value)) out2.set(fy, { end: base.end, value });
  }
  return out2;
}
var medianOf = (xs) => {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
function guardOperatingIncome(x) {
  const out2 = new Map(x.reported);
  const restated = [];
  const filled = [];
  const margin = (m, fy) => {
    const v = m.get(fy)?.value;
    const r = x.revenue.get(fy)?.value;
    return v !== void 0 && r !== void 0 && r > 0 ? v / r * 100 : void 0;
  };
  const years2 = [...x.reported.keys()].filter((fy) => margin(x.reported, fy) !== void 0).sort((a, b) => a - b);
  const overlap = years2.filter((fy) => margin(x.proxy, fy) !== void 0);
  if (overlap.length < 3) return { opInc: out2, restated, filled };
  const typicalMove = medianOf(years2.slice(1).map((fy, i) => Math.abs(margin(x.reported, fy) - margin(x.reported, years2[i]))));
  const threshold = Math.max(8, 4 * (Number.isFinite(typicalMove) ? typicalMove : 0));
  const breaks = [];
  const rep = (fy) => margin(x.reported, fy);
  const px = (fy) => margin(x.proxy, fy);
  for (const fy of overlap) {
    const i = years2.indexOf(fy);
    const sides = [years2[i - 1], years2[i + 1]].filter((y) => y !== void 0 && margin(x.proxy, y) !== void 0);
    if (!sides.length) continue;
    const moves = sides.map((y) => ({ op: rep(fy) - rep(y), px: px(fy) - px(y) }));
    const sameWay = moves.every((m) => Math.sign(m.op) === Math.sign(moves[0].op));
    if (sameWay && moves.every((m) => Math.abs(m.op) >= threshold && Math.abs(m.px) < 0.4 * Math.abs(m.op))) breaks.push(fy);
  }
  if (!breaks.length) {
    let best = null;
    for (let k = 2; k <= Math.floor(overlap.length / 2); k += 1) {
      const tail = overlap.slice(-k), head = overlap.slice(0, -k).slice(-3);
      if (head.length < 3) continue;
      const step = medianOf(tail.map(rep)) - medianOf(head.map(rep));
      const pxStep = medianOf(tail.map(px)) - medianOf(head.map(px));
      const allMoved = tail.every((fy) => Math.sign(rep(fy) - medianOf(head.map(rep))) === Math.sign(step) && Math.abs(rep(fy) - medianOf(head.map(rep))) >= threshold / 2);
      if (Math.abs(step) >= threshold && Math.abs(pxStep) < 0.4 * Math.abs(step) && allMoved && (!best || Math.abs(step) >= Math.abs(best.step))) best = { k, step };
    }
    if (best) breaks.push(...overlap.slice(-best.k));
  }
  breaks.sort((a, b) => a - b);
  const clean = overlap.filter((fy) => !breaks.includes(fy));
  const gaps = clean.map((fy) => margin(x.reported, fy) - margin(x.proxy, fy));
  if (gaps.length < 3) return { opInc: out2, restated, filled };
  const usualGap = medianOf(gaps);
  const gapSpread = medianOf(gaps.map((g) => Math.abs(g - usualGap)));
  const rebuilt = (fy) => ({ end: x.proxy.get(fy).end, value: (margin(x.proxy, fy) + usualGap) / 100 * x.revenue.get(fy).value });
  for (const fy of breaks) {
    out2.set(fy, rebuilt(fy));
    restated.push(fy);
  }
  const lastReported = years2.at(-1);
  if (gapSpread <= 3) {
    for (const fy of [...x.revenue.keys()].filter((y) => y > lastReported).sort((a, b) => a - b)) {
      if (margin(x.proxy, fy) === void 0) continue;
      out2.set(fy, rebuilt(fy));
      filled.push(fy);
    }
  }
  return { opInc: out2, restated, filled };
}
function splicedAnnual(series2) {
  const spliced = [];
  const nonEmpty = series2.filter((sr) => sr.size);
  if (!nonEmpty.length) return { values: /* @__PURE__ */ new Map(), spliced };
  const latest2 = (sr) => Math.max(...sr.keys());
  const current = nonEmpty.reduce((a, b) => latest2(b) > latest2(a) ? b : a);
  const values = new Map(current);
  for (const sr of nonEmpty) {
    if (sr === current) continue;
    const fill = [...sr.keys()].filter((fy) => !values.has(fy)).sort((a, b) => a - b);
    if (!fill.length) continue;
    const shared = [...sr.keys()].filter((fy) => values.has(fy) && (sr.get(fy)?.value ?? 0) > 0 && (values.get(fy)?.value ?? 0) > 0).sort((a, b) => a - b);
    const factorAt = (anchor) => {
      if (anchor === void 0) return 1;
      const ratio = values.get(anchor).value / sr.get(anchor).value;
      return Math.abs(ratio - 1) > 0.02 && ratio > 0.5 && ratio < 2 ? ratio : 1;
    };
    const groups = /* @__PURE__ */ new Map();
    for (const fy of fill) {
      const anchor = shared.length ? shared.reduce((a, b) => Math.abs(b - fy) < Math.abs(a - fy) ? b : a) : void 0;
      const factor = factorAt(anchor);
      values.set(fy, { end: sr.get(fy).end, value: sr.get(fy).value * factor });
      if (factor !== 1) groups.set(factor, [...groups.get(factor) ?? [], fy]);
    }
    for (const [factor, ys] of groups) spliced.push({ years: ys, factor });
  }
  return { values, spliced };
}
function unitFacts(cf, tag, unitPref, tax = "us-gaap") {
  const concept = cf.facts?.[tax]?.[tag];
  if (!concept?.units) return [];
  const key = unitPref.find((u) => concept.units[u]) ?? Object.keys(concept.units)[0];
  return (concept.units[key] ?? []).filter((f) => Number.isFinite(f.val) && ANNUAL_FORMS.test(f.form));
}
function annualDuration(cf, tags, unitPref = ["USD"]) {
  const out2 = /* @__PURE__ */ new Map();
  for (const tag of tags) {
    const best = /* @__PURE__ */ new Map();
    for (const f of unitFacts(cf, tag, unitPref)) {
      if (!f.start) continue;
      const d = days2(f.start, f.end);
      if (d < 350 || d > 380) continue;
      const fy = fiscalYearOf(f.end);
      const cur = best.get(fy);
      if (!cur || f.end > cur.end || f.end === cur.end && f.filed > cur.filed) best.set(fy, f);
    }
    for (const [fy, f] of best) if (!out2.has(fy)) out2.set(fy, { end: f.end, value: f.val });
  }
  return out2;
}
function annualInstant(cf, tags, unitPref = ["USD"]) {
  const out2 = /* @__PURE__ */ new Map();
  for (const tag of tags) {
    const best = /* @__PURE__ */ new Map();
    for (const f of unitFacts(cf, tag, unitPref)) {
      if (f.start) continue;
      const fy = fiscalYearOf(f.end);
      const cur = best.get(fy);
      const sameYearEnd = cur && Math.abs(days2(cur.end, f.end)) <= 7;
      if (!cur || (sameYearEnd ? f.end < cur.end : f.end > cur.end) || f.end === cur.end && f.filed > cur.filed) best.set(fy, f);
    }
    for (const [fy, f] of best) if (!out2.has(fy)) out2.set(fy, { end: f.end, value: f.val });
  }
  return out2;
}
function quarterlyDuration(cf, tags, unitPref = ["USD"]) {
  const out2 = /* @__PURE__ */ new Map();
  for (const tag of tags) {
    const concept = cf.facts?.["us-gaap"]?.[tag];
    const units = concept?.units;
    if (!units) continue;
    const unit = unitPref.find((u) => units[u]) ?? Object.keys(units)[0];
    const bestForTag = /* @__PURE__ */ new Map();
    for (const f of units[unit] ?? []) {
      if (!f.start || !/^10-Q(?:\/A)?$/.test(f.form) || !Number.isFinite(f.val)) continue;
      const duration = days2(f.start, f.end);
      if (duration < 70 || duration > 110) continue;
      const key = `${f.start}|${f.end}`;
      const prior = bestForTag.get(key);
      if (!prior || f.filed > prior.filed) bestForTag.set(key, f);
    }
    for (const [key, fact] of bestForTag) if (!out2.has(key)) out2.set(key, fact);
  }
  return [...out2.values()].sort((a, b) => a.end.localeCompare(b.end)).map((f) => ({ start: f.start, end: f.end, value: f.val }));
}
var years = (m) => [...m.keys()].sort((a, b) => a - b);
var get = (m, fy) => m.get(fy)?.value;
var mean = (xs) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
var stdev = (xs) => {
  const m = mean(xs);
  if (m === null || xs.length < 3) return null;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
function marginSpread(xs) {
  const v = xs.filter((x) => Number.isFinite(x));
  if (v.length < 3) return null;
  const full = stdev(v);
  if (v.length < 4) return full;
  const med = (a) => {
    const s = [...a].sort((p, q) => p - q);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const center = med(v);
  let worst = 0;
  v.forEach((x, i) => {
    if (Math.abs(x - center) > Math.abs(v[worst] - center)) worst = i;
  });
  const rest = v.filter((_, i) => i !== worst);
  const restSpread = stdev(rest) ?? 0;
  const oneOff = Math.abs(v[worst] - med(rest)) > Math.max(5, 3 * restSpread);
  return oneOff ? restSpread : full;
}
var round = (v, d = 2) => v === null || v === void 0 || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d;
var cagr = (a, b, n = 1) => a && b && a > 0 && b > 0 ? (Math.pow(b / a, 1 / n) - 1) * 100 : null;
var REVENUE = [
  "RevenuesNetOfInterestExpense",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "Revenues",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet"
];
function interimOperatingMargin(cf) {
  const quarterly = (tag) => (cf.facts?.["us-gaap"]?.[tag]?.units?.USD ?? []).filter((f) => f.start && /^10-Q(\/A)?$/.test(f.form) && Number.isFinite(f.val));
  const oi = quarterly("OperatingIncomeLoss");
  if (!oi.length) return null;
  let best = null;
  for (const tag of REVENUE) {
    for (const r of quarterly(tag)) {
      if (!(r.val > 0)) continue;
      const o = oi.find((x) => x.start === r.start && x.end === r.end);
      if (!o) continue;
      const d = days2(r.start, r.end);
      if (!best || r.end > best.end || r.end === best.end && d > days2(best.start, best.end)) {
        best = { pct: o.val / r.val * 100, start: r.start, end: r.end, months: Math.max(1, Math.round(d / 30.44)) };
      }
    }
  }
  return best;
}
function extractProfile(cf, sharesOutstanding) {
  const notes = [];
  const revenueSplice = splicedAnnual(REVENUE.map((tag) => annualDuration(cf, [tag])));
  let revenue = revenueSplice.values;
  for (const s of revenueSplice.spliced) notes.push(`Revenue for ${s.years[0]}${s.years.length > 1 ? `\u2013${s.years.at(-1)}` : ""} came from a different filing tag; it was rescaled by ${s.factor.toFixed(3)}\xD7 to match the current definition, so growth is measured on one basis.`);
  const opIncReported = annualDuration(cf, ["OperatingIncomeLoss"]);
  const gross = annualDuration(cf, ["GrossProfit"]);
  const rd = annualDuration(cf, ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"]);
  const pretax = annualDuration(cf, [
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"
  ]);
  const taxExp = annualDuration(cf, ["IncomeTaxExpenseBenefit"]);
  const netInc = annualDuration(cf, ["NetIncomeLoss", "ProfitLoss"]);
  const interest = annualDuration(cf, ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"]);
  const assetsForFlag = annualInstant(cf, ["Assets"]);
  const depositsForFlag = annualInstant(cf, ["Deposits"]);
  const loansForFlag = annualInstant(cf, ["LoansAndLeasesReceivableNetReportedAmount", "FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss"]);
  const equityIncome = annualDuration(cf, ["IncomeLossFromEquityMethodInvestments"]);
  const interestIncome = annualDuration(cf, ["InvestmentIncomeInterest", "InvestmentIncomeInterestAndDividend"]);
  const latestValue = (m) => {
    const y = years(m).at(-1);
    return y === void 0 ? void 0 : get(m, y);
  };
  const assetsNow = latestValue(assetsForFlag);
  const financial = !!assetsNow && ((latestValue(depositsForFlag) ?? 0) > 0.3 * assetsNow || (latestValue(loansForFlag) ?? 0) > 0.4 * assetsNow) || annualDuration(cf, ["PremiumsEarnedNet"]).size > 0;
  if (depositsForFlag.size && !annualDuration(cf, ["RevenuesNetOfInterestExpense"]).size) {
    const ni = annualDuration(cf, ["InterestIncomeExpenseNet"]), fees = annualDuration(cf, ["NoninterestIncome"]);
    const bankRevenue = new Map([...ni].filter(([year, v]) => fees.has(year) && fees.get(year).end === v.end).map(([year, v]) => [year, { end: v.end, value: v.value + fees.get(year).value }]));
    if (bankRevenue.size) {
      revenue = bankRevenue;
      notes.push("Bank revenue uses net interest income plus noninterest income, not customer-contract revenue alone.");
    }
  }
  const { opInc: opIncFirst, estimatedYears: estimatedOiYears } = operatingIncomeWithFallback({
    reported: opIncReported,
    pretaxAfterEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"]),
    pretaxBeforeEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"]),
    interestExpense: interest,
    equityIncome,
    interestIncome,
    financial
  });
  let opInc = opIncFirst;
  if (!financial && !estimatedOiYears.length) {
    const guard = guardOperatingIncome({
      revenue,
      reported: opIncFirst,
      proxy: proxyOperatingIncome({
        pretaxAfterEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"]),
        pretaxBeforeEquityIncome: annualDuration(cf, ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"]),
        interestExpense: interest,
        equityIncome,
        interestIncome
      })
    });
    opInc = guard.opInc;
    if (guard.restated.length) notes.push(`Operating income for ${guard.restated.join(", ")} jumped while pre-tax income did not, which points to a change in how the line was tagged or defined rather than in the business. Those years are rebuilt from pre-tax income on the company's usual basis.`);
    if (guard.filled.length) notes.push(`Operating income is missing from the filings for ${guard.filled.join(", ")} (the line may have moved to a company-specific tag). Those years are rebuilt from pre-tax income, which has tracked the reported figure closely.`);
  }
  if (estimatedOiYears.length) notes.push(`The filings show no operating-income line, so operating income is estimated for ${estimatedOiYears.length} years as pre-tax income + interest expense \u2212 income from equity affiliates \u2212 interest income. Check it against the income statement.`);
  const eps = annualDuration(cf, ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"], ["USD/shares"]);
  const dps = annualDuration(cf, ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], ["USD/shares"]);
  const equity = annualInstant(cf, ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]);
  const cash = annualInstant(cf, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"]);
  const ltDebt = annualInstant(cf, [
    "LongTermDebtAndCapitalLeaseObligations",
    "LongTermDebtAndFinanceLeaseObligations",
    "LongTermDebtNoncurrent",
    "LongTermDebt",
    "LongTermNotesPayable",
    "NotesPayableNoncurrent",
    "LongTermBorrowings"
  ]);
  const currentDebt = annualInstant(cf, [
    "LongTermDebtCurrent",
    "ShortTermBorrowings",
    "ShortTermDebt",
    "CurrentPortionOfLongTermDebt",
    "CommercialPaperCurrent",
    "NotesPayableCurrent",
    "DebtCurrent"
  ]);
  const ca = annualInstant(cf, ["AssetsCurrent"]);
  const cl = annualInstant(cf, ["LiabilitiesCurrent"]);
  const liab = annualInstant(cf, ["Liabilities"]);
  const lse = annualInstant(cf, ["LiabilitiesAndStockholdersEquity"]);
  const ocf = annualDuration(cf, ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"]);
  const capex = annualDuration(cf, ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"]);
  const assets = annualInstant(cf, ["Assets"]);
  const deposits = annualInstant(cf, ["Deposits"]);
  const loans = annualInstant(cf, ["LoansAndLeasesReceivableNetReportedAmount", "FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss"]);
  const realEstate = annualInstant(cf, ["RealEstateInvestmentPropertyNet"]);
  const sbc = annualDuration(cf, ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"]);
  const dilShares = annualDuration(cf, ["WeightedAverageNumberOfDilutedSharesOutstanding"], ["shares"]);
  const amort = annualDuration(cf, ["AmortizationOfIntangibleAssets", "AmortizationOfAcquiredIntangibleAssets"]);
  const acq = annualDuration(cf, ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesGross"]);
  const depreciationOnly = annualDuration(cf, ["Depreciation", "DepreciationNonproduction"]);
  const dna = annualDuration(cf, ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"]);
  const ppeGross = annualInstant(cf, ["PropertyPlantAndEquipmentGross"]);
  const cip = annualInstant(cf, ["ConstructionInProgressGross"]);
  const land = annualInstant(cf, ["Land"]);
  const impTotal = annualDuration(cf, ["GoodwillAndIntangibleAssetImpairment", "AssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse"]);
  const impGoodwill = annualDuration(cf, ["GoodwillImpairmentLoss"]);
  const impIntang = annualDuration(cf, ["ImpairmentOfIntangibleAssetsExcludingGoodwill", "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived"]);
  const impairment = (fy) => Math.max(0, get(impTotal, fy) ?? 0, (get(impGoodwill, fy) ?? 0) + (get(impIntang, fy) ?? 0));
  const fin = extractFinancials(cf, sharesOutstanding, { netInc, equity, dps, ocf, rd, assets, dilShares });
  const lastOf = (m) => {
    const y = years(m).at(-1);
    return y === void 0 ? null : round(get(m, y) / 1e9, 3);
  };
  const allInstantFacts = (tags) => tags.flatMap(
    (tag) => Object.values(cf.facts?.["us-gaap"]?.[tag]?.units ?? {}).flat()
  ).filter((fact) => !fact.start && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(fact.form));
  const latestInstant = (tags) => allInstantFacts(tags).sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
  const leaseCurrent = latestInstant(["OperatingLeaseLiability"]);
  const leaseB = leaseCurrent ? round(leaseCurrent.val / 1e9, 3) : null;
  const latestBs = Object.values(cf.facts?.["us-gaap"] ?? {}).flatMap((concept) => Object.values(concept.units ?? {}).flat()).filter((fact) => !fact.start && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(fact.form)).map((fact) => fact.end).sort().at(-1) ?? null;
  const currentOf = (tags) => {
    const fact = latestInstant(tags);
    return !fact || !latestBs || days2(fact.end, latestBs) > 365 ? null : round(fact.val / 1e9, 3);
  };
  const derivLiab = financial ? null : currentOf(["DerivativeLiabilitiesNoncurrent"]);
  const derivAssets = currentOf(["DerivativeAssetsNoncurrent"]) ?? 0;
  const nonmarketableSecurities = currentOf(["OtherLongTermInvestments"]);
  const alphabetInvestmentBreakdownVerified = cf.cik === 1652044 && latestBs === "2026-06-30";
  const alphabetConvertibleTermsVerified = cf.cik === 1652044 && latestBs === "2026-06-30";
  const claims = {
    leaseLiabilityB: leaseB,
    nonRecourseDebtB: null,
    minorityInterestB: currentOf(["MinorityInterest"]),
    // Do not add a broad portfolio tag unless its filing breakdown is verified. Alphabet's 2026-06-30 10-Q
    // confirms that the total includes, rather than sits on top of, the equity-method component.
    equityInvestmentsB: alphabetInvestmentBreakdownVerified ? nonmarketableSecurities : nonmarketableSecurities == null ? currentOf(["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"]) : null,
    mandatoryConvertibleSharesLowB: alphabetConvertibleTermsVerified ? (95e5 * 2.252 + 95e5 * 2.274) / 1e9 : null,
    mandatoryConvertibleSharesHighB: alphabetConvertibleTermsVerified ? (95e5 * 2.816 + 95e5 * 2.842) / 1e9 : null,
    // Version 5.20: claims that rank ahead of common shareholders and were missed. Outside investors' redeemable
    // stakes in subsidiaries and preferred stock held outside equity (Applied Digital: $2.0bn and $0.2bn), preferred
    // stock in equity, and non-current derivative liabilities, which for a company like IonQ are warrants ($3.05bn)
    // that a loss-maker's diluted share count leaves out. Lenders and insurers excluded: derivatives are their trade.
    redeemableNciB: currentOf(["RedeemableNoncontrollingInterestEquityCarryingAmount"]),
    preferredB: (() => {
      const temp = currentOf(["TemporaryEquityCarryingAmountAttributableToParent"]);
      const perm = currentOf(["PreferredStockValue"]);
      return temp == null && perm == null ? null : round(Math.max(0, temp ?? 0) + Math.max(0, perm ?? 0), 3);
    })(),
    // Net of non-current derivative assets, so a hedge book that sits on both sides (utilities, producers, airlines)
    // is not counted one-sided; only a net liability is a claim.
    derivativeLiabilitiesB: derivLiab == null ? null : round(Math.max(0, derivLiab - Math.max(0, derivAssets)), 3),
    // Version 5.21: revenue already contracted but not yet delivered (remaining performance obligations), for the
    // backlog check against the forecast. Current figures only, like the claims.
    backlogB: currentOf(["RevenueRemainingPerformanceObligation"])
  };
  if (nonmarketableSecurities != null && nonmarketableSecurities >= 0.1) {
    notes.push(alphabetInvestmentBreakdownVerified ? `Nonmarketable investments of $${nonmarketableSecurities.toFixed(3)}bn are added once to the equity bridge at carrying value. Alphabet's 2026-06-30 filing breaks this into $124.259bn measurement-alternative securities and $7.202bn equity-method and other; carrying value is not a quoted fair value. A 25% recovery haircut would reduce common equity by $${(nonmarketableSecurities * 0.25).toFixed(2)}bn before tax; no unsupported haircut is applied.` : `Unreconciled long-term/nonmarketable investments of $${nonmarketableSecurities.toFixed(2)}bn are reported, but neither this balance nor a separate equity-method component is added to the equity bridge; verify overlap and any tax or realization effects.`);
  }
  const convertiblePreferred = currentOf(["ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue"]);
  if (convertiblePreferred != null && convertiblePreferred >= 0.1) {
    notes.push(alphabetConvertibleTermsVerified ? `Preferred conversion approximation: the reported carrying amount is $${convertiblePreferred.toFixed(2)}bn and contractual liquidation preference is $19bn. The 19m shares convert by May 2029; the share count uses the upper contractual conversion range (${((95e5 * 2.252 + 95e5 * 2.274) / 1e9).toFixed(3)}\u2013${((95e5 * 2.816 + 95e5 * 2.842) / 1e9).toFixed(3)}bn shares) before any capped-call offset. The preferred amount is not also subtracted as debt. This approximates conversion as occurring today; preferred dividends before conversion are not separately modeled.` : `Mandatory convertible preferred stock of $${convertiblePreferred.toFixed(2)}bn is reported, but its conversion treatment is not reconciled with the diluted share count; do not subtract it and count conversion shares at the same time.`);
  }
  const revYears = years(revenue);
  const last = revYears.at(-1);
  if (last === void 0) {
    const interim = interimOperatingMargin(cf);
    return {
      historyYears: fin.years,
      revenueHistory: [],
      operatingMarginHistory: [],
      quarterlyOperatingMarginHistory: [],
      roicHistory: [],
      operatingMarginPct: interim ? round(interim.pct, 1) : null,
      operatingMarginEstimated: false,
      debtUnverified: false,
      operatingMarginVolatilityPts: null,
      grossMarginPct: null,
      rdIntensityPct: null,
      effectiveTaxPct: null,
      salesToCapital: null,
      roicPct: null,
      roicAvgPct: null,
      revenueCagr5yPct: null,
      revenueCagr10yPct: null,
      eps3yrAvg: null,
      eps3yrAvgTenYearsAgo: null,
      profitableYearsOf10: null,
      dividendYears: null,
      bookValuePerShare: null,
      currentAssetsB: null,
      currentLiabilitiesB: null,
      totalLiabilitiesB: null,
      longTermDebtB: null,
      interestCoverage: null,
      operatingCashFlowB: null,
      capexB: null,
      freeCashFlowB: null,
      fcfPositiveYearsOf5: null,
      revenueGrowth1yPct: null,
      sectorFlag: null,
      stockCompB: null,
      stockCompPctRevenue: null,
      freeCashFlowAfterStockCompB: null,
      dilutedSharesCagr3yPct: null,
      operatingMarginAvg10yPct: null,
      amortizationPctRevenue: null,
      adjustedOperatingMarginPct: null,
      acquisitionsHistory: [],
      acquisitionsPctRevenue3y: null,
      salesToCapitalHistory: [],
      salesToCapitalExAcquisitions: null,
      depreciationPctRevenue: null,
      depreciableAssetsB: null,
      financials: fin,
      ...claims,
      notes: ["No annual revenue history found in SEC data.", ...interim ? [`Operating margin (${round(interim.pct, 1)}%) is from the latest quarterly report, ${interim.months} months to ${interim.end}; there is no annual report yet, so it is provisional.`] : []]
    };
  }
  const recent = revYears.filter((fy) => fy > last - 10);
  const impYearsAll = recent.filter((fy) => impairment(fy) > 0 && get(revenue, fy) && impairment(fy) / get(revenue, fy) > 0.01);
  const recurringImp = impYearsAll.length >= 3;
  const impAvgPct = recurringImp ? recent.reduce((a, fy) => a + impairment(fy), 0) / recent.reduce((a, fy) => a + (get(revenue, fy) ?? 0), 0) : 0;
  const normOi = (fy) => {
    const o = get(opInc, fy);
    return o === void 0 ? void 0 : o + impairment(fy) - impAvgPct * (get(revenue, fy) ?? 0);
  };
  const marginHist = recent.filter((fy) => get(opInc, fy) !== void 0).map((fy) => {
    const rev = get(revenue, fy);
    const value = calculateOperatingMarginPct(normOi(fy), rev);
    return value == null ? null : { fy, end: revenue.get(fy).end, value };
  }).filter((row) => row !== null);
  const quarterlyRevenue = quarterlyDuration(cf, REVENUE);
  const quarterlyOi = quarterlyDuration(cf, ["OperatingIncomeLoss"]);
  const quarterlyOperatingMarginHistory = quarterlyRevenue.flatMap((r) => {
    const oi = quarterlyOi.find((x) => x.start === r.start && x.end === r.end);
    return oi && r.value !== 0 ? [{ start: r.start, end: r.end, value: round(oi.value / r.value * 100) }] : [];
  }).slice(-20);
  if (recurringImp) notes.push(`Impairment charges recur (${impYearsAll.join(", ")}), so instead of excluding them, their ${recent.length}-year average of ${(impAvgPct * 100).toFixed(1)}% of revenue is charged against every year's operating margin.`);
  else if (impYearsAll.length) notes.push(`Operating margins exclude non-cash impairment charges in ${impYearsAll.join(", ")} (write-downs of past acquisitions or assets, not ongoing costs).`);
  const last5Margins = marginHist.slice(-5).map((m) => m.value);
  const taxRates = recent.slice(-3).map((fy) => {
    const p = get(pretax, fy);
    const t2 = get(taxExp, fy);
    return p && p > 0 && t2 !== void 0 ? t2 / p * 100 : null;
  }).filter((x) => x !== null);
  const taxAvg = mean(taxRates);
  const effectiveTaxPct = taxAvg === null ? null : Math.min(35, Math.max(5, taxAvg));
  const t = (effectiveTaxPct ?? 21) / 100;
  if (taxAvg !== null && (taxAvg < 5 || taxAvg > 35)) notes.push(`Effective tax rate averaged ${taxAvg.toFixed(1)}%; clamped to ${effectiveTaxPct}% as a sustainable rate.`);
  const stInvestments = annualInstant(cf, ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"]);
  const ltSecurities = annualInstant(cf, ["MarketableSecuritiesNoncurrent", "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent", "HeldToMaturitySecuritiesNoncurrent"]);
  const equityStakes = annualInstant(cf, ["EquityMethodInvestments", "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures"]);
  const ltInvestments = annualInstant(cf, ["LongTermInvestments"]);
  const ltNonOperating = (fy) => get(ltSecurities, fy) ?? Math.max(0, (get(ltInvestments, fy) ?? 0) - (get(equityStakes, fy) ?? 0));
  const nonOperatingInvestments = (fy) => financial ? 0 : Math.max(0, get(stInvestments, fy) ?? 0) + Math.max(0, ltNonOperating(fy)) + Math.max(0, get(equityStakes, fy) ?? 0);
  const investedCapital = (fy) => {
    const e = get(equity, fy);
    if (e === void 0) return void 0;
    return e + (get(ltDebt, fy) ?? 0) + (get(currentDebt, fy) ?? 0) - (get(cash, fy) ?? 0) - nonOperatingInvestments(fy);
  };
  const roicHist = recent.map((fy) => {
    const oi = normOi(fy);
    const ic = investedCapital(fy - 1) ?? investedCapital(fy);
    return oi !== void 0 && ic !== void 0 && ic > 0 ? { fy, end: revenue.get(fy).end, value: oi * (1 - t) / ic * 100 } : null;
  }).filter((x) => x !== null);
  if (recent.some((fy) => {
    const ic = investedCapital(fy);
    return ic !== void 0 && ic <= 0;
  })) {
    notes.push("Invested capital was zero or negative in some years (often from large buybacks); those years are left out of return on capital.");
  }
  let salesToCapital = null;
  const icNow = investedCapital(last);
  const icThen = investedCapital(last - 3);
  const revNow = get(revenue, last);
  const revThen = get(revenue, last - 3);
  if (icNow !== void 0 && icThen !== void 0 && revNow !== void 0 && revThen !== void 0 && icNow - icThen > 0 && revNow - revThen > 0) {
    salesToCapital = (revNow - revThen) / (icNow - icThen);
  } else if (icNow !== void 0 && icNow > 0 && revNow !== void 0) {
    salesToCapital = revNow / icNow;
    notes.push("Average revenue \xF7 invested capital is descriptive only because capital did not grow over the last 3 years. The valuation uses valid rolling incremental history instead, or leaves the DCF input blank.");
  }
  if (salesToCapital !== null) salesToCapital = Math.min(10, Math.max(0.2, salesToCapital));
  const s2cAt = (fy) => {
    const a = investedCapital(fy), b = investedCapital(fy - 3), r1 = get(revenue, fy), r0 = get(revenue, fy - 3);
    if (a === void 0 || b === void 0 || r1 === void 0 || r0 === void 0 || a - b <= 0 || r1 - r0 <= 0) return null;
    return (r1 - r0) / (a - b);
  };
  const salesToCapitalHistory = recent.slice(-6).map((fy) => {
    const v = s2cAt(fy);
    return v === null ? null : { fy, end: revenue.get(fy).end, value: round(Math.min(10, v)) };
  }).filter((x) => x !== null);
  const acqLast3 = [last, last - 1, last - 2].map((fy) => get(acq, fy) ?? 0);
  const acqSum3 = acqLast3.reduce((a, b) => a + b, 0);
  const revSum3 = [last, last - 1, last - 2].map((fy) => get(revenue, fy) ?? 0).reduce((a, b) => a + b, 0);
  let salesToCapitalExAcquisitions = null;
  if (acq.size && icNow !== void 0 && icThen !== void 0 && revNow !== void 0 && revThen !== void 0 && revNow - revThen > 0) {
    const organicCapital = icNow - icThen - acqSum3;
    if (organicCapital > 0) salesToCapitalExAcquisitions = Math.min(10, (revNow - revThen) / organicCapital);
  }
  const epsYears = years(eps);
  const epsLast = epsYears.at(-1);
  const epsAvg = (end) => {
    const xs = [end, end - 1, end - 2].map((fy) => get(eps, fy)).filter((x) => x !== void 0);
    return xs.length === 3 ? mean(xs) : null;
  };
  const eps3yrAvg = epsLast !== void 0 ? epsAvg(epsLast) : null;
  const eps3yrAvgTenYearsAgo = epsLast !== void 0 ? epsAvg(epsLast - 9) : null;
  const niYears = years(netInc).filter((fy) => fy > last - 10);
  const profitableYearsOf10 = niYears.length ? niYears.filter((fy) => get(netInc, fy) > 0).length : null;
  if (niYears.length && niYears.length < 10) notes.push(`Only ${niYears.length} years of net income are available in SEC data.`);
  let dividendYears = null;
  const dpsYears = years(dps);
  if (dpsYears.length) {
    dividendYears = 0;
    for (let fy = dpsYears.at(-1); get(dps, fy) !== void 0 && get(dps, fy) > 0; fy -= 1) dividendYears += 1;
    if (dividendYears === dpsYears.length) notes.push(`Dividend record counts the ${dividendYears} years available in SEC data (structured filings start around 2009); the true record may be longer.`);
  }
  const bsYear = years(equity).at(-1);
  const liabilities = bsYear === void 0 ? void 0 : get(liab, bsYear) ?? (get(lse, bsYear) !== void 0 && get(equity, bsYear) !== void 0 ? get(lse, bsYear) - get(equity, bsYear) : void 0);
  const lastInterest = get(interest, last);
  const lastOi = get(opInc, last);
  const billions = (v) => v === void 0 ? null : round(v / 1e9, 3);
  const fcfAt = (fy) => {
    const o = get(ocf, fy);
    return o === void 0 ? void 0 : o - (get(capex, fy) ?? 0);
  };
  const fcfYears = recent.slice(-5).filter((fy) => fcfAt(fy) !== void 0);
  const lastOcf = get(ocf, last);
  const lastCapex = get(capex, last);
  const assetYear = years(assets).at(-1);
  const totalAssets = assetYear === void 0 ? void 0 : get(assets, assetYear);
  const dep = assetYear === void 0 ? void 0 : get(deposits, assetYear);
  const ln = assetYear === void 0 ? void 0 : get(loans, assetYear);
  const re = assetYear === void 0 ? void 0 : get(realEstate, assetYear);
  let sectorFlag = null;
  if (totalAssets && ((dep ?? 0) > 0.3 * totalAssets || (ln ?? 0) > 0.4 * totalAssets)) sectorFlag = "bank";
  else if (totalAssets && (re ?? 0) > 0.5 * totalAssets) sectorFlag = "reit";
  const totalLiabilitiesB = billions(liabilities);
  const currentLiabilitiesB = bsYear === void 0 ? null : billions(get(cl, bsYear));
  const longTermDebtB = bsYear === void 0 ? null : billions((get(ltDebt, bsYear) ?? 0) + (get(currentDebt, bsYear) ?? 0));
  const nonCurrentLiabilitiesB = totalLiabilitiesB != null && currentLiabilitiesB != null ? Math.max(0, totalLiabilitiesB - currentLiabilitiesB) : null;
  const debtUnverified = longTermDebtB != null && nonCurrentLiabilitiesB != null && nonCurrentLiabilitiesB >= 1 && longTermDebtB < nonCurrentLiabilitiesB * 0.2;
  if (debtUnverified) {
    notes.push(`Reported long-term borrowings ($${longTermDebtB.toFixed(2)}bn) are unusually small versus non-current liabilities (about $${nonCurrentLiabilitiesB.toFixed(2)}bn). Verify debt tags in the latest filing; liabilities are not treated as debt.`);
  }
  return {
    historyYears: recent.length,
    revenueHistory: recent.map((fy) => ({ fy, end: revenue.get(fy).end, value: round(get(revenue, fy) / 1e9, 3) })),
    operatingMarginHistory: marginHist.map((m) => ({ ...m, value: round(m.value) })),
    operatingMarginEstimated: estimatedOiYears.length > 0,
    debtUnverified,
    quarterlyOperatingMarginHistory,
    roicHistory: roicHist.map((m) => ({ ...m, value: round(m.value) })),
    operatingMarginPct: round(marginHist.at(-1)?.value),
    operatingMarginVolatilityPts: round(marginSpread(last5Margins)),
    grossMarginPct: get(gross, last) !== void 0 && revNow ? round(get(gross, last) / revNow * 100) : null,
    rdIntensityPct: get(rd, last) !== void 0 && revNow ? round(get(rd, last) / revNow * 100) : null,
    effectiveTaxPct: round(effectiveTaxPct),
    salesToCapital: round(salesToCapital),
    roicPct: round(roicHist.at(-1)?.value),
    roicAvgPct: round(mean(roicHist.slice(-5).map((r) => r.value))),
    revenueCagr5yPct: round(cagr(get(revenue, last - 5), revNow, 5)),
    revenueCagr10yPct: round(cagr(get(revenue, last - 10), revNow, 10)),
    eps3yrAvg: round(eps3yrAvg),
    eps3yrAvgTenYearsAgo: round(eps3yrAvgTenYearsAgo),
    profitableYearsOf10,
    dividendYears,
    bookValuePerShare: bsYear !== void 0 && sharesOutstanding && sharesOutstanding > 0 ? round(get(equity, bsYear) / sharesOutstanding) : null,
    currentAssetsB: bsYear === void 0 ? null : billions(get(ca, bsYear)),
    currentLiabilitiesB,
    totalLiabilitiesB,
    longTermDebtB,
    interestCoverage: lastOi !== void 0 && lastInterest && lastInterest > 0 ? round(lastOi / lastInterest, 1) : null,
    operatingCashFlowB: billions(lastOcf),
    capexB: billions(lastCapex),
    freeCashFlowB: lastOcf === void 0 ? null : billions(lastOcf - (lastCapex ?? 0)),
    fcfPositiveYearsOf5: fcfYears.length ? fcfYears.filter((fy) => fcfAt(fy) > 0).length : null,
    revenueGrowth1yPct: round(cagr(get(revenue, last - 1), revNow, 1)),
    sectorFlag,
    stockCompB: billions(get(sbc, last)),
    stockCompPctRevenue: get(sbc, last) !== void 0 && revNow ? round(get(sbc, last) / revNow * 100) : null,
    freeCashFlowAfterStockCompB: lastOcf === void 0 ? null : billions(lastOcf - (lastCapex ?? 0) - (get(sbc, last) ?? 0)),
    dilutedSharesCagr3yPct: round(cagr(get(dilShares, last - 3), get(dilShares, last), 3)),
    operatingMarginAvg10yPct: round(mean(marginHist.map((m) => m.value))),
    amortizationPctRevenue: get(amort, last) !== void 0 && revNow ? round(get(amort, last) / revNow * 100) : null,
    // Depreciation alone when tagged; otherwise depreciation and amortization less the amortization of intangibles.
    depreciationPctRevenue: (() => {
      const dep2 = get(depreciationOnly, last) ?? (get(dna, last) !== void 0 ? get(dna, last) - (get(amort, last) ?? 0) : void 0);
      return dep2 !== void 0 && dep2 > 0 && revNow ? round(dep2 / revNow * 100) : null;
    })(),
    depreciableAssetsB: (() => {
      const g = get(ppeGross, last);
      if (g === void 0 || g <= 0) return null;
      const inService = g - Math.max(0, get(cip, last) ?? 0) - Math.max(0, get(land, last) ?? 0);
      return inService > 0 ? round(inService / 1e9, 3) : null;
    })(),
    adjustedOperatingMarginPct: get(amort, last) !== void 0 && revNow && lastOi !== void 0 ? round((lastOi + get(amort, last)) / revNow * 100) : null,
    acquisitionsHistory: recent.slice(-5).filter((fy) => get(acq, fy) !== void 0).map((fy) => ({ fy, end: revenue.get(fy).end, value: round(get(acq, fy) / 1e9, 3) })),
    acquisitionsPctRevenue3y: acq.size && revSum3 > 0 ? round(acqSum3 / revSum3 * 100) : null,
    salesToCapitalHistory,
    salesToCapitalExAcquisitions: round(salesToCapitalExAcquisitions),
    financials: fin,
    ...claims,
    notes
  };
}
function extractFinancials(cf, sharesOutstanding, x) {
  const notes = [];
  const preferred = annualInstant(cf, ["PreferredStockValue", "PreferredStockValueOutstanding", "PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount"]);
  const niCommonTagged = annualDuration(cf, ["NetIncomeLossAvailableToCommonStockholdersBasic"]);
  const prefDiv = annualDuration(cf, ["PreferredStockDividendsIncomeStatementImpact", "DividendsPreferredStock", "PreferredStockDividendsAndOtherAdjustments"]);
  const goodwill = annualInstant(cf, ["Goodwill"]);
  const intangibles = annualInstant(cf, ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"]);
  const divPaid = annualDuration(cf, ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"]);
  const buybacks = annualDuration(cf, ["PaymentsForRepurchaseOfCommonStock"]);
  const dep = annualDuration(cf, ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"]);
  const gains = annualDuration(cf, ["GainsLossesOnSalesOfInvestmentRealEstate", "GainLossOnSaleOfProperties", "GainLossOnSaleOfRealEstateInvestmentProperty", "GainLossOnDispositionOfAssets1", "GainLossOnDispositionOfAssets"]);
  const impair = annualDuration(cf, ["ImpairmentOfRealEstate", "RealEstateImpairmentCharges", "AssetImpairmentCharges"]);
  const capImp = annualDuration(cf, ["PaymentsForCapitalImprovements"]);
  const b = (v) => v === void 0 ? null : round(v / 1e9, 3);
  const eqYears = years(x.equity).slice(-11);
  const commonEq = /* @__PURE__ */ new Map();
  for (const fy of eqYears) commonEq.set(fy, { end: x.equity.get(fy).end, value: get(x.equity, fy) - (get(preferred, fy) ?? 0) });
  const niCommon = (fy) => get(niCommonTagged, fy) ?? (get(x.netInc, fy) !== void 0 ? get(x.netInc, fy) - (get(prefDiv, fy) ?? 0) : void 0);
  const roe = [];
  for (const fy of eqYears) {
    const ni = niCommon(fy), e1 = get(commonEq, fy), e0 = get(commonEq, fy - 1);
    const avg = e0 !== void 0 && e1 !== void 0 ? (e0 + e1) / 2 : e1;
    if (ni !== void 0 && avg !== void 0 && avg > 0) roe.push({ fy, end: commonEq.get(fy).end, value: round(ni / avg * 100) });
  }
  const lastEq = eqYears.at(-1);
  const sum3 = (f, end) => {
    const xs = [end, end - 1, end - 2].map(f);
    return xs.every((v) => v !== void 0) ? xs.reduce((a, c) => a + c, 0) : void 0;
  };
  const ni3 = lastEq !== void 0 ? sum3(niCommon, lastEq) : void 0;
  const div3 = lastEq !== void 0 && divPaid.size ? sum3((fy) => get(divPaid, fy) ?? 0, lastEq) : void 0;
  const bb3 = lastEq !== void 0 ? sum3((fy) => get(buybacks, fy) ?? 0, lastEq) : void 0;
  const payoutPct3y = ni3 && ni3 > 0 && div3 !== void 0 ? Math.min(150, (div3 + (bb3 ?? 0)) / ni3 * 100) : null;
  const dividendPayoutPct3y = ni3 && ni3 > 0 && div3 !== void 0 ? Math.min(150, div3 / ni3 * 100) : null;
  const eqNow = lastEq !== void 0 ? get(commonEq, lastEq) : void 0;
  const eq5 = lastEq !== void 0 ? get(commonEq, lastEq - 5) : void 0;
  const gw = lastEq !== void 0 ? get(goodwill, lastEq) : void 0;
  const ia = lastEq !== void 0 ? get(intangibles, lastEq) : void 0;
  const ffo = [];
  const ffoPs = [];
  const affoPs = [];
  const depYears = years(dep);
  for (const fy of depYears.filter((y) => y > (depYears.at(-1) ?? 0) - 10)) {
    const ni = niCommon(fy);
    if (ni === void 0) continue;
    const v = ni + get(dep, fy) - (get(gains, fy) ?? 0) + (get(impair, fy) ?? 0);
    const end = dep.get(fy).end;
    ffo.push({ fy, end, value: round(v / 1e9, 3) });
    const sh = get(x.dilShares, fy);
    if (sh && sh > 0) {
      ffoPs.push({ fy, end, value: round(v / sh) });
      if (get(capImp, fy) !== void 0) affoPs.push({ fy, end, value: round((v - get(capImp, fy)) / sh) });
    }
  }
  if (!gains.size && dep.size) notes.push("No gains on property sales are tagged in the filings, so funds from operations may include them.");
  const ocfYears = years(x.ocf);
  const lastOcf = ocfYears.at(-1);
  const recentOcf = ocfYears.slice(-2).map((fy) => get(x.ocf, fy));
  const avgOcf = recentOcf.length ? recentOcf.reduce((a, c) => a + c, 0) / recentOcf.length : void 0;
  const assetYear = years(x.assets).at(-1);
  const rdYear = years(x.rd).at(-1);
  return {
    years: commonEq.size,
    commonEquityB: [...commonEq].map(([fy, v]) => ({ fy, end: v.end, value: round(v.value / 1e9, 3) })),
    netIncomeCommonB: eqYears.filter((fy) => niCommon(fy) !== void 0).map((fy) => ({ fy, end: commonEq.get(fy).end, value: round(niCommon(fy) / 1e9, 3) })),
    roePct: roe,
    preferredB: lastEq !== void 0 ? b(get(preferred, lastEq)) : null,
    goodwillB: b(gw),
    intangiblesB: b(ia),
    tangibleCommonB: eqNow !== void 0 ? round((eqNow - (gw ?? 0) - (ia ?? 0)) / 1e9, 3) : null,
    payoutPct3y: round(payoutPct3y),
    dividendPayoutPct3y: round(dividendPayoutPct3y),
    dpsHistory: years(x.dps).slice(-10).map((fy) => ({ fy, end: x.dps.get(fy).end, value: round(get(x.dps, fy), 4) })),
    bookGrowth5yPct: round(cagr(eq5, eqNow, 5)),
    ffoB: ffo,
    ffoPerShare: ffoPs,
    affoPerShare: affoPs,
    capImprovementsB: lastOcf !== void 0 ? b(get(capImp, lastOcf)) : null,
    operatingCashFlowB: lastOcf !== void 0 ? b(get(x.ocf, lastOcf)) : null,
    burnB: avgOcf === void 0 ? null : avgOcf < 0 ? round(-avgOcf / 1e9, 3) : 0,
    rdB: rdYear !== void 0 ? b(get(x.rd, rdYear)) : null,
    totalAssetsB: assetYear !== void 0 ? b(get(x.assets, assetYear)) : null,
    notes
  };
}

// hidden-decimal/validation-r11/extract-production.ts
var meta = JSON.parse(readFileSync("validation-r11/sources/filings.json", "utf8"));
var out = meta.map((m) => {
  const cf = JSON.parse(readFileSync(`validation-r11/sources/${m.symbol}-facts.json`, "utf8"));
  const cutoff = new Date(Date.parse(m.filed) + 864e5).toISOString().slice(0, 10);
  const facts = factsAsOf(cf, cutoff);
  const f = extractFundamentals(facts);
  return { ...m, valuationDate: cutoff, fundamentals: f, profile: extractProfile(facts, f.shares?.value ?? null) };
});
writeFileSync("validation-r11/production-extraction.json", JSON.stringify(out, null, 2));
for (const r of out) console.log(r.symbol, JSON.stringify({ revenue: r.fundamentals.revenue, cash: r.fundamentals.cash, debt: r.fundamentals.debt, shares: r.fundamentals.shares, fcf: r.profile.freeCashFlowB, margin: r.profile.operatingMarginPct }));
