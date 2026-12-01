// R18: the market-implied equity risk premium. Source: Aswath Damodaran (NYU Stern), who solves each month for the
// premium that makes the S&P 500's expected cash flows (dividends and buybacks, growing at analysts' expected earnings
// growth for five years, then at the risk-free rate) equal to the index level. The current figure is read from his
// home page (cached a day); past dates use his published start-of-year figures, so a historical valuation only uses
// a premium that was public on that date. The same model sets long-run growth equal to the risk-free rate, which is
// why the dashboard's stable growth defaults to the 10-year Treasury yield when it uses this premium.

export type ImpliedErp = {
  pct: number;
  /** Date the figure refers to (YYYY-MM-DD). */
  asOf: string;
  source: string;
  sourceUrl: string;
  method: string;
  /** True when read from the source today; false when taken from the dated table in this file. */
  live: boolean;
  note?: string;
};

export const ERP_SOURCE = "Aswath Damodaran, NYU Stern (pages.stern.nyu.edu/~adamodar)";
export const ERP_METHOD = "Implied premium for the S&P 500: trailing 12-month cash flows with adjusted payout, five years at expected earnings growth, then growth equal to the risk-free rate";
const HOME = "https://pages.stern.nyu.edu/~adamodar/New_Home_Page/home.htm";

/** Published figures. Year-end rows are Damodaran's historical implied ERP (FCFE) table, dated to the first day of
 *  the following year, when they apply; later rows are his monthly updates as read on the date noted. */
export const ERP_TABLE: { asOf: string; pct: number }[] = [
  { asOf: "2006-01-01", pct: 4.08 },
  { asOf: "2007-01-01", pct: 4.16 },
  { asOf: "2008-01-01", pct: 4.37 },
  { asOf: "2009-01-01", pct: 6.43 },
  { asOf: "2010-01-01", pct: 4.36 },
  { asOf: "2011-01-01", pct: 5.20 },
  { asOf: "2012-01-01", pct: 6.01 },
  { asOf: "2013-01-01", pct: 5.78 },
  { asOf: "2014-01-01", pct: 4.96 },
  { asOf: "2015-01-01", pct: 5.78 },
  { asOf: "2016-01-01", pct: 6.12 },
  { asOf: "2017-01-01", pct: 5.69 },
  { asOf: "2018-01-01", pct: 5.08 },
  { asOf: "2019-01-01", pct: 5.96 },
  { asOf: "2020-01-01", pct: 5.20 },
  { asOf: "2021-01-01", pct: 4.72 },
  { asOf: "2022-01-01", pct: 4.24 },
  { asOf: "2023-01-01", pct: 5.94 },
  { asOf: "2024-01-01", pct: 4.60 },
  { asOf: "2025-01-01", pct: 4.33 },
  { asOf: "2026-01-01", pct: 4.23 },
  { asOf: "2026-10-01", pct: 4.20 },
];

/** Days allowed for a figure to be published after the date it refers to. */
export const PUBLICATION_LAG_DAYS = 7;
const DAY = 86400000;

/** The latest figure that had been published by a date (YYYY-MM-DD). Pure. */
export function erpAsOf(date: string, table = ERP_TABLE): ImpliedErp | null {
  const t = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  const known = table.filter((r) => Date.parse(`${r.asOf}T00:00:00Z`) + PUBLICATION_LAG_DAYS * DAY <= t);
  const r = known.at(-1);
  return r ? { pct: r.pct, asOf: r.asOf, source: ERP_SOURCE, sourceUrl: HOME, method: ERP_METHOD, live: false } : null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The headline implied ERP and its date from Damodaran's home page, or null if the text is not found. Pure. */
export function parseDamodaranErp(html: string): { pct: number; asOf: string } | null {
  const text = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
  const m = /Implied ERP on ([A-Za-z]+) (\d{1,2}), (\d{4}) ?= ?(\d{1,2}(?:\.\d+)?)% ?\(Trailing 12 month, with adjusted payout/i.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  const pct = Number(m[4]);
  if (month < 0 || !(pct > 1 && pct < 12)) return null; // outside any premium published since 1960: a parsing error
  return { pct, asOf: `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}` };
}

const OK_TTL = 24 * 3600_000;
const FAIL_TTL = 3600_000;
let cached: { at: number; ttl: number; value: ImpliedErp } | null = null;
export function resetErpCache() { cached = null; }

/** Today's implied ERP: the source's latest figure, else the latest in the table (marked as such). Never throws. */
export async function currentImpliedErp(today = new Date().toISOString().slice(0, 10)): Promise<ImpliedErp> {
  if (cached && Date.now() - cached.at < cached.ttl) return cached.value;
  const fallback = erpAsOf(today)!;
  let value: ImpliedErp;
  try {
    const res = await fetch(HOME, { signal: AbortSignal.timeout(10_000) });
    const parsed = res.ok ? parseDamodaranErp(await res.text()) : null;
    value = parsed && parsed.asOf >= fallback.asOf && parsed.asOf <= today
      ? { ...parsed, source: ERP_SOURCE, sourceUrl: HOME, method: ERP_METHOD, live: true }
      : { ...fallback, note: parsed ? `The source shows ${parsed.pct}% dated ${parsed.asOf}, which is not newer than the table; the table figure is used.` : "The source page could not be read; the latest published figure in the app is used." };
  } catch {
    value = { ...fallback, note: "The source page could not be reached; the latest published figure in the app is used." };
  }
  cached = { at: Date.now(), ttl: value.live ? OK_TTL : FAIL_TTL, value };
  return value;
}
