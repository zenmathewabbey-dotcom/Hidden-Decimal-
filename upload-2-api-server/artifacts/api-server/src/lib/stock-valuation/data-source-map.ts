/**
 * Auditable inventory of external data dependencies used by the valuation.
 * "Independent" means a different provider, not another hostname for the same vendor.
 * Keep this aligned with provider adapters and their outage tests.
 */
export type DataSourcePlan = {
  field: string;
  primary: string;
  backups: string[];
  independentBackupCount: number;
  fallbackRule: string;
  knownGap?: string;
};

export const DATA_SOURCE_MAP: DataSourcePlan[] = [
  {
    field: "Live share price",
    primary: "Yahoo Finance",
    backups: ["Financial Modeling Prep (optional; requires FMP_API_KEY)"],
    independentBackupCount: 1,
    fallbackRule: "Try Yahoo query1/query2, then FMP when configured; accept only a finite positive quote.",
  },
  {
    field: "Historical share price and total-return bars",
    primary: "Yahoo Finance chart API",
    backups: ["Yahoo query1/query2 host retry"],
    independentBackupCount: 0,
    fallbackRule: "Retry the second Yahoo host; do not substitute a different date, adjusted-price basis, or split history.",
    knownGap: "No independent historical-price provider is wired in.",
  },
  {
    field: "Reported revenue, shares, cash, and debt",
    primary: "SEC CompanyFacts and filing documents",
    backups: ["Yahoo Finance fundamentals time series"],
    independentBackupCount: 1,
    fallbackRule: "Use Yahoo only for a field missing from SEC; preserve provider, period, and filing/source provenance.",
    knownGap: "Yahoo fallback coverage and reporting-period alignment vary by field and company.",
  },
  {
    field: "Analyst consensus estimates",
    primary: "Financial Modeling Prep",
    backups: ["Yahoo Finance analyst estimates"],
    independentBackupCount: 1,
    fallbackRule: "Use FMP when configured; otherwise fetch Yahoo annual revenue/EPS consensus with its analyst count. Reject thin or malformed consensus and disclose history-based fallback.",
    knownGap: "Yahoo estimates are third-party consensus, not company guidance or filed results; EBIT estimates are unavailable from this fallback.",
  },
  {
    field: "Current risk-free rate",
    primary: "Federal Reserve GSW curve",
    backups: ["U.S. Treasury daily curve", "FRED DGS10"],
    independentBackupCount: 2,
    fallbackRule: "Preserve curve type; Treasury/FRED flat-rate inputs must not be presented as spot discount curves.",
  },
  {
    field: "Historical risk-free rate",
    primary: "U.S. Treasury daily curve",
    backups: ["FRED DGS10"],
    independentBackupCount: 1,
    fallbackRule: "Use the latest observation on or before the valuation date; never use a later rate.",
  },
  {
    field: "Equity risk premium",
    primary: "Damodaran published page",
    backups: ["Dated in-app published table"],
    independentBackupCount: 1,
    fallbackRule: "Use the latest dated table observation when the page is unavailable and disclose the fallback.",
  },
  {
    field: "Company identity and SEC CIK",
    primary: "SEC ticker/CIK mapping",
    backups: [],
    independentBackupCount: 0,
    fallbackRule: "Do not infer an issuer from a similar ticker; withhold filing-based inputs if identity is unresolved.",
    knownGap: "No independent issuer-identity provider is wired in.",
  },
];
