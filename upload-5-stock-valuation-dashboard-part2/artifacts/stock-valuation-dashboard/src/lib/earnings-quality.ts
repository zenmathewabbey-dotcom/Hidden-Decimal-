// R20: earnings-quality checks from Karen Berman and Joe Knight, Financial Intelligence (revised edition, Harvard
// Business Review Press, 2013). The book's point is that profit is an estimate built on judgment calls, and that the
// places to look are where those calls can flatter it:
// - Profit should turn into cash (part 4). Ch. 25 describes cash-conversion ratios that compare cash flow with profit
//   (free cash flow ÷ EBITDA, operating cash flow ÷ EBIT); this check uses operating cash flow ÷ net income.
// - The book calls revenue recognition the most common source of accounting fraud (ch. 7): receivables growing faster
//   than sales can mean sales booked before customers really owe the money.
// - Inventory growing faster than cost of sales (ch. 24, ch. 30: days in inventory).
// - Paying suppliers later flatters operating cash flow for a while (part 4: companies may "delay paying vendors").
// - Depreciation is a judgment: lengthening asset lives raises profit without changing the business (ch. 2).
// - "One-time" charges that recur are a cost of doing business (ch. 8); the filings extraction already treats
//   impairments that recur in 3 of 10 years as a cost, so that check is not repeated here.
// The checks are shown on the page and recorded with every forward-test call. They never change a value or a call:
// whether flagged Buys do worse is something the forward test measures, not something assumed. The thresholds are
// this app's, fixed before any result exists.

export type QualityYear = { fy: number; end: string; revenueB: number; cogsB: number | null; receivablesB: number | null; inventoryB: number | null; payablesB: number | null;
  ocfB: number | null; netIncomeB: number | null; depreciationB: number | null; ppeInServiceB: number | null };

export const EQ_THRESHOLDS = {
  /** Operating cash flow ÷ net income over three years below this: profit is not turning into cash. */
  cashConversionMin: 0.8,
  /** Days of sales (receivables), of cost of sales (inventory, payables) up by more than this % in a year: the balance
   *  growing faster than the flow it supports. Measured on the days ratio, so growth and shrinkage are treated alike. */
  daysRisePct: 15,
  /** Receivables, inventory or payables must be at least this % of revenue to matter. */
  materialPctRevenue: 5,
  /** Depreciation ÷ average gross property in service down by more than this % against the two years before. */
  depreciationRateDropPct: 20,
  /** Gross property in service must be at least this % of revenue for the depreciation check. */
  ppeMaterialPctRevenue: 10,
};

export type EqKey = 'cash' | 'receivables' | 'inventory' | 'payables' | 'depreciation';
export type EqCheck = { key: EqKey; label: string; status: 'flag' | 'ok' | 'na'; detail: string };
export type EqRow = { fy: number; dso: number | null; dio: number | null; dpo: number | null; ccc: number | null; cashConversion: number | null };
export type EarningsQuality = { checks: EqCheck[]; flags: EqCheck[]; rows: EqRow[]; /** Checks that could run (not n/a). */ checked: number };

const fmt = (v: number, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const growth = (a: number, b: number) => (a > 0 ? (b / a - 1) * 100 : Number.NaN);
const days = (bal: number | null, flow: number | null) => (ok(bal) && ok(flow) && flow > 0 ? (bal / flow) * 365 : null);

/** The checks for an operating company, from its last reported years (oldest first). Null with fewer than two years,
 *  and for companies valued with a dedicated model (banks and insurers, REITs, resource companies, drug pipelines),
 *  whose balance sheets or reserves are their business. Pure. */
export function earningsQuality(history: QualityYear[] | null | undefined, special = false): EarningsQuality | null {
  const h = [...(history ?? [])].sort((a, b) => a.fy - b.fy);
  if (special || h.length < 2) return null;
  const T = EQ_THRESHOLDS;
  const checks: EqCheck[] = [];
  const y1 = h.at(-1)!, y0 = h.at(-2)!;
  const consecutive = y1.fy === y0.fy + 1;

  // 1. Profit turning into cash: three-year totals, so one year's timing does not decide it.
  const last3 = h.slice(-3).filter((y) => ok(y.ocfB) && ok(y.netIncomeB));
  const ni = last3.reduce((a, y) => a + y.netIncomeB!, 0), ocf = last3.reduce((a, y) => a + y.ocfB!, 0);
  if (last3.length < 2 || !(ni > 0)) checks.push({ key: 'cash', label: 'Profit turning into cash', status: 'na', detail: last3.length < 2 ? 'Not enough cash-flow history.' : 'No net profit to compare with.' });
  else {
    const r = ocf / ni;
    checks.push({ key: 'cash', label: 'Profit turning into cash', status: r < T.cashConversionMin ? 'flag' : 'ok',
      detail: `Operating cash flow was ${fmt(r * 100)}% of net income over the last ${last3.length} years${r < T.cashConversionMin ? ` (below ${fmt(T.cashConversionMin * 100)}%): reported profit is not arriving as cash` : ''}.` });
  }

  // 2–4. Balances against the flows they support, as days of the flow, latest year against the year before.
  const balance = (key: 'receivables' | 'inventory' | 'payables', label: string, daysName: string, bal: (y: QualityYear) => number | null, flowName: string, flow: (y: QualityYear) => number | null, meaning: string) => {
    const b0 = bal(y0), b1 = bal(y1), f0 = flow(y0), f1 = flow(y1);
    if (!consecutive || !ok(b0) || !ok(b1) || !ok(f0) || !ok(f1) || !(b0 > 0) || !(f0 > 0) || !(f1 > 0)) { checks.push({ key, label, status: 'na', detail: 'Not reported for two consecutive years.' }); return; }
    const d0 = (b0 / f0) * 365, d1 = (b1 / f1) * 365;
    const rise = growth(d0, d1);
    const material = (b1 / y1.revenueB) * 100 >= T.materialPctRevenue;
    const flag = material && rise > T.daysRisePct;
    checks.push({ key, label, status: flag ? 'flag' : 'ok',
      detail: `${daysName} ${fmt(d0)} in FY${y0.fy}, ${fmt(d1)} in FY${y1.fy} (${key} ${growth(b0, b1) >= 0 ? 'up' : 'down'} ${fmt(Math.abs(growth(b0, b1)))}%, ${flowName} ${growth(f0, f1) >= 0 ? 'up' : 'down'} ${fmt(Math.abs(growth(f0, f1)))}%)${flag ? `: ${meaning}` : material ? '' : `; under ${T.materialPctRevenue}% of revenue, so not material`}.` });
  };
  const cost = (y: QualityYear) => (ok(y.cogsB) && y.cogsB > 0 ? y.cogsB : null);
  const costName = ok(y0.cogsB) && ok(y1.cogsB) ? 'cost of sales' : 'revenue';
  const costOrRevenue = (y: QualityYear) => (ok(y0.cogsB) && ok(y1.cogsB) ? cost(y) : y.revenueB);
  balance('receivables', 'Receivables in line with sales', 'Days sales outstanding', (y) => y.receivablesB, 'revenue', (y) => y.revenueB, 'sales may be booked before customers really owe the money, or customers are paying more slowly');
  balance('inventory', 'Inventory in line with cost of sales', `Days in inventory (of ${costName})`, (y) => y.inventoryB, costName, costOrRevenue, 'goods are piling up faster than they sell');
  balance('payables', 'Suppliers paid on the usual terms', `Days payable (of ${costName})`, (y) => y.payablesB, costName, costOrRevenue, 'suppliers are being paid more slowly, which lifts operating cash flow for now');

  // 5. Depreciation rate: depreciation ÷ average gross property in service over the year (construction in progress and
  // land are left out when tagged, so a large build not yet in service does not look like longer asset lives; the
  // average keeps additions and disposals during the year from moving the rate much).
  const rates = h.map((y, i) => {
    const p0 = i > 0 && h[i - 1].fy === y.fy - 1 ? h[i - 1].ppeInServiceB : null, p1 = y.ppeInServiceB;
    return ok(y.depreciationB) && ok(p0) && ok(p1) && p0 + p1 > 0 ? { fy: y.fy, r: y.depreciationB / ((p0 + p1) / 2) } : null;
  }).filter((x): x is { fy: number; r: number } => !!x);
  const latest = rates.at(-1), prior = rates.slice(-3, -1);
  if (!latest || latest.fy !== y1.fy || prior.length < 2) checks.push({ key: 'depreciation', label: 'Depreciation rate steady', status: 'na', detail: 'Depreciation or gross property not reported for enough years.' });
  else {
    const before = (prior[0].r + prior[1].r) / 2;
    const drop = (1 - latest.r / before) * 100;
    const material = ok(y1.ppeInServiceB) && (y1.ppeInServiceB / y1.revenueB) * 100 >= T.ppeMaterialPctRevenue;
    const flag = material && drop > T.depreciationRateDropPct;
    checks.push({ key: 'depreciation', label: 'Depreciation rate steady', status: flag ? 'flag' : 'ok',
      detail: `Depreciation was ${fmt(latest.r * 100, 1)}% of gross property in service in FY${latest.fy} against ${fmt(before * 100, 1)}% in the two years before${flag ? ': longer assumed asset lives raise reported profit without changing the business; check the notes for a change in useful lives (large purchases or sales of assets, or a change in what is tagged, can also move it)' : ''}.` });
  }

  const rows: EqRow[] = h.map((y) => {
    const dso = days(y.receivablesB, y.revenueB), dio = days(y.inventoryB, cost(y)), dpo = days(y.payablesB, cost(y));
    return { fy: y.fy, dso, dio, dpo, ccc: dso != null && dio != null && dpo != null ? dso + dio - dpo : null,
      cashConversion: ok(y.ocfB) && ok(y.netIncomeB) && y.netIncomeB > 0 ? y.ocfB / y.netIncomeB : null };
  });
  return { checks, flags: checks.filter((c) => c.status === 'flag'), rows, checked: checks.filter((c) => c.status !== 'na').length };
}
