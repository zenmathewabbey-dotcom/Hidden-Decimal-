// R17: the financial statements implied by the cash-flow forecast. Read-only: built from the same rows the value uses,
// so they can be checked line by line, but nothing here changes the value or the call. The model is unlevered, so
// cash builds from free cash flow to the firm; interest and net income are shown for comparison with consensus EPS.
// R18: the cash flow is laid out the way an analyst lays it out, with explicit drivers: depreciation, capital spending
// and the change in working capital, beside the company's reported figures for the last three years. The model's
// reinvestment (growth capital) is split into working capital, at the company's own working capital to revenue ratio,
// and capital spending, so the lines reconcile exactly with the value.

import type { DcfBaseInputs, DcfForm, DcfRun } from '@/lib/valuation-engine';

export type StatementYear = {
  year: number;
  revenue: number; growthPct: number; ebit: number; marginPct: number; operatingTax: number; nopat: number;
  interest: number; interestIncome: number; pretax: number; tax: number; netIncome: number; shares: number; eps: number;
  growthCapital: number; extraMaintenance: number; fcff: number; raised: number;
  /** R18: explicit drivers. depreciation = depreciation and amortization; capex = capital spending and acquisitions
   *  = depreciation and amortization + extra maintenance + growth capital not in working capital. */
  depreciation: number; capex: number; workingCapitalChange: number; workingCapital: number;
  investedCapital: number; roicPct: number; cash: number; debt: number; netAssets: number;
};

/** A reported year from the filings, $bn. */
export type HistoryRow = { fy: number; end: string; revenueB: number; ebitB: number | null; dnaB: number | null; capexB: number | null; nwcB: number | null };
export type ActualYear = {
  fy: number; revenue: number; growthPct: number | null; ebit: number | null; marginPct: number | null; nopat: number | null;
  depreciation: number | null; capex: number | null; workingCapitalChange: number | null; fcff: number | null; workingCapital: number | null;
};

export type ImpliedStatements = {
  years: StatementYear[];
  /** R18: the last reported years (oldest first), on the same lines where the filings give them. */
  actuals: ActualYear[];
  /** Fiscal year of the latest annual report, so forecast years can be labelled FY…E. */
  lastFiscalYear: number | null;
  openingInvestedCapital: number;
  waccPct: number;
  /** Working capital as % of revenue used to split reinvestment, and where it came from. */
  workingCapitalPct: number;
  workingCapitalSource: 'filings' | 'none';
  /** Largest absolute error in the identities checked (FCFF build both ways, invested capital, cash). Should be ~0. */
  checkError: number;
  notes: string[];
};

const req = (v: string | undefined) => (v == null || v.trim() === '' || !Number.isFinite(Number(v)) ? Number.NaN : Number(v));

/** The last reported years on the forecast's lines. Free cash flow uses the forecast's tax rate on reported operating
 *  profit, the same definition as the forecast. Pure. */
export function actualYears(history: HistoryRow[] | null | undefined, taxRate: number, acquisitions: { fy: number; value: number }[] = []): ActualYear[] {
  const h = [...(history ?? [])].sort((a, b) => a.fy - b.fy);
  const acq = new Map(acquisitions.map((a) => [a.fy, Math.max(0, a.value)]));
  return h.slice(1).map((y, i) => {
    const prev = h[i];
    const consecutive = y.fy === prev.fy + 1;
    const dNwc = consecutive && y.nwcB != null && prev.nwcB != null ? y.nwcB - prev.nwcB : null;
    const nopat = y.ebitB != null && Number.isFinite(taxRate) ? y.ebitB * (y.ebitB > 0 ? 1 - taxRate : 1) : null;
    const capex = y.capexB != null ? y.capexB + (acq.get(y.fy) ?? 0) : null; // capital spending and acquisitions
    const fcff = nopat != null && y.dnaB != null && capex != null && dNwc != null ? nopat + y.dnaB - capex - dNwc : null;
    return {
      fy: y.fy, revenue: y.revenueB, growthPct: consecutive && prev.revenueB > 0 ? (y.revenueB / prev.revenueB - 1) * 100 : null,
      ebit: y.ebitB, marginPct: y.ebitB != null && y.revenueB > 0 ? (y.ebitB / y.revenueB) * 100 : null, nopat,
      depreciation: y.dnaB, capex, workingCapitalChange: dNwc, fcff, workingCapital: y.nwcB,
    };
  }).slice(-3);
}

/** Statements for every forecast year of a run. Null when the run has no rows or the inputs are incomplete. Pure. */
export function impliedStatements(base: DcfBaseInputs, f: DcfForm, r: DcfRun,
  opts: { nwcPctRevenue?: number | null; history?: HistoryRow[] | null; amortizationPctRevenue?: number | null; acquisitions?: { fy: number; value: number }[] } = {}): ImpliedStatements | null {
  // D&A on the same definition as the reported years (the total tag), at the latest year's share of revenue; without
  // a reported year, the engine's depreciation plus amortization of acquired intangibles.
  const latest = [...(opts.history ?? [])].sort((a, b) => a.fy - b.fy).at(-1);
  const dnaPct = latest && latest.dnaB != null && latest.revenueB > 0 ? latest.dnaB / latest.revenueB : null;
  const s2c = req(f.salesToCapital);
  const kd = req(f.preTaxDebtPct) / 100;
  const rf = r.rf;
  if (!r.rows.length || !(s2c > 0) || !Number.isFinite(kd) || ![base.revenueB, base.cashB, base.debtB, base.sharesB].every(Number.isFinite)) return null;
  const t = r.t;
  const ic0 = base.revenueB / s2c;
  const wcPct = opts.nwcPctRevenue != null && Number.isFinite(opts.nwcPctRevenue) ? opts.nwcPctRevenue / 100 : 0;
  const latestReportedNwc = [...(opts.history ?? [])].sort((a, b) => a.fy - b.fy).at(-1)?.nwcB;
  let ic = ic0, cash = base.cashB, debt = base.debtB, shares = base.sharesB, checkError = 0;
  let wc = latestReportedNwc != null && Number.isFinite(latestReportedNwc) ? latestReportedNwc : wcPct * base.revenueB;
  let prevRevenue = base.revenueB;
  let wcCapped = false;
  const years: StatementYear[] = r.rows.map((row) => {
    const ebit = row.revenue * row.margin;
    const extraMaintenance = row.nopat - row.normalizedFcff;
    const amortization = opts.amortizationPctRevenue != null && Number.isFinite(opts.amortizationPctRevenue) ? Math.max(0, opts.amortizationPctRevenue) / 100 * row.revenue : 0;
    const depreciation = dnaPct != null ? dnaPct * row.revenue : (Number.isFinite(row.depreciation) ? row.depreciation : 0) + amortization;
    // Working capital moves with revenue growth, but never takes more than the growth capital (capital spending would
    // fall below depreciation), and a shrinking business releases none (the model assumes no automatic cash release).
    const added = row.revenue - prevRevenue;
    const rawChange = added > 0 ? wcPct * added : 0;
    const workingCapitalChange = rawChange > 0 ? Math.min(rawChange, Math.max(0, row.reinvestment)) : rawChange;
    if (rawChange > 0 && rawChange > Math.max(0, row.reinvestment) + 1e-12) wcCapped = true;
    const capex = depreciation + extraMaintenance + (row.reinvestment - workingCapitalChange);
    const interest = kd * debt; // on opening debt
    const interestIncome = Number.isFinite(rf) ? Math.max(0, rf) * Math.max(0, cash) : 0; // on opening cash, at the risk-free rate
    const pretax = ebit - interest + interestIncome;
    const tax = pretax > 0 ? pretax * t : 0;
    const netIncome = pretax - tax;
    const roic = ic > 0 ? (row.nopat / ic) * 100 : Number.NaN;
    checkError = Math.max(checkError, Math.abs(row.fcff - (row.nopat - row.reinvestment - extraMaintenance)));
    checkError = Math.max(checkError, Math.abs(row.fcff - (row.nopat + depreciation - capex - workingCapitalChange)));
    const icNext = ic + row.reinvestment;
    const cashNext = cash + row.fcff + row.raised;
    checkError = Math.max(checkError, Math.abs(cashNext - row.cash));
    const debtNext = debt + row.newDebt; // the engine's own split of money raised between new shares and debt
    shares += row.newShares;
    wc += workingCapitalChange;
    const y: StatementYear = {
      year: row.year, revenue: row.revenue, growthPct: row.growth * 100, ebit, marginPct: row.margin * 100, operatingTax: ebit - row.nopat, nopat: row.nopat,
      interest, interestIncome, pretax, tax, netIncome, shares, eps: shares > 0 ? netIncome / shares : Number.NaN,
      growthCapital: row.reinvestment, extraMaintenance, fcff: row.fcff, raised: row.raised,
      depreciation, capex, workingCapitalChange, workingCapital: wc,
      investedCapital: icNext, roicPct: roic, cash: row.cash, debt: debtNext, netAssets: icNext + row.cash - debtNext,
    };
    ic = icNext; cash = row.cash; debt = debtNext; prevRevenue = row.revenue;
    return y;
  });
  const actuals = actualYears(opts.history, t, opts.acquisitions ?? []);
  const lastFy = [...(opts.history ?? [])].sort((a, b) => a.fy - b.fy).at(-1)?.fy ?? null;
  return {
    years, actuals, lastFiscalYear: lastFy, openingInvestedCapital: ic0, waccPct: r.wacc * 100, checkError,
    workingCapitalPct: wcPct * 100, workingCapitalSource: opts.nwcPctRevenue != null && Number.isFinite(opts.nwcPctRevenue) ? 'filings' : 'none',
    notes: [
      ...(wcCapped ? ['In some years working capital at the reported ratio would need more than the forecast\'s growth capital; it is held to the growth capital there, so capital spending does not fall below depreciation.'] : []),
      'Year 1 starts from trailing twelve-month revenue, so fiscal-year labels are approximate when the fiscal year is part-way through.',
      `Capital spending and acquisitions = depreciation and amortization + maintenance above depreciation + growth capital not tied up in working capital. Working capital moves with revenue at ${(wcPct * 100).toFixed(1)}% of revenue${opts.nwcPctRevenue != null ? ' (the latest annual report)' : ' (not reported, so assumed nil)'}; the rest of the growth capital is capital spending. Reported years use the forecast's tax rate on reported operating profit.`,
      `Opening invested capital is revenue ÷ sales-to-capital ($${ic0.toFixed(1)}bn); it grows by the growth capital each year.`,
      'Cash builds from free cash flow to the firm (no dividends or buybacks are assumed) plus any money raised; interest is charged on opening debt at the pre-tax cost of debt and earned on opening cash at the risk-free rate.',
      'Net assets = invested capital + cash − debt. Other balance-sheet items are not modelled, so this is not book equity.',
    ],
  };
}
