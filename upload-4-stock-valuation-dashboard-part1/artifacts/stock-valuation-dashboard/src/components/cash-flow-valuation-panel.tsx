import { useMemo, type Dispatch, type SetStateAction } from 'react';
import { reportedRunway } from '@/lib/funding';
import { impliedStatements, type HistoryRow } from '@/lib/implied-statements';
import ImpliedStatementsTable from '@/components/implied-statements-table';
import {
  dcfDefaults,
  dcfReliability,
  runDcf,
  impliedErpPct,
  terminalCases,
  waccGrowthGrid,
  SECTOR_EXIT_EBITDA,
  type DcfBaseInputs,
  type DcfForm,
  type DcfOverrides,
  type DcfRun,
  type FundamentalScenario,
} from '@/lib/valuation-engine';

// Free-cash-flow-to-firm (FCFF) valuation: CAPM cost of equity -> WACC ->
// explicit FCFF forecast -> stable-growth terminal value -> value per share.

type NumericKey = Exclude<keyof DcfForm, 'marginPath' | 'discounting'>;
const fields: { key: NumericKey; label: string; suffix: string; hint: string }[] = [
  { key: 'riskFreePct', label: 'Risk-free rate', suffix: '%', hint: '10-yr Treasury' },
  { key: 'erpPct', label: 'Equity risk premium', suffix: '%', hint: 'Implied, not historical' },
  { key: 'beta', label: 'Beta', suffix: 'β', hint: 'Bottom-up beta preferred' },
  { key: 'preTaxDebtPct', label: 'Pre-tax cost of debt', suffix: '%', hint: 'Risk-free + default spread' },
  { key: 'taxPct', label: 'Marginal tax rate', suffix: '%', hint: 'Use the same rate everywhere' },
  { key: 'marginNowPct', label: 'Operating margin today', suffix: '%', hint: 'EBIT / revenue' },
  { key: 'marginTargetPct', label: 'Target operating margin', suffix: '%', hint: 'Reached by end of forecast' },
  { key: 'salesToCapital', label: 'Sales-to-capital', suffix: 'x', hint: '$ revenue added per $ reinvested' },
  { key: 'stableGrowthPct', label: 'Stable growth', suffix: '%', hint: '2.5% nominal anchor; a long company revenue record can tilt it modestly. Capped below Treasury; review sensitivity.' },
  { key: 'stableRocPct', label: 'Stable return on capital', suffix: '%', hint: 'Terminal return; cost of capital unless a lasting advantage shows in the record' },
];

const pathFields: { key: NumericKey; label: string; suffix: string; hint: string; placeholder?: string }[] = [
  { key: 'yearsToTargetMargin', label: 'Years to target margin', suffix: 'yrs', hint: 'Blank = end of forecast', placeholder: 'end' },
  { key: 'salesToCapitalTarget', label: 'Target sales-to-capital', suffix: 'x', hint: 'Capital efficiency at scale; blank = no change', placeholder: 'same' },
  { key: 'minCashPctRevenue', label: 'Minimum cash', suffix: '% rev', hint: 'Raise money below this level' },
  { key: 'equityFundingPct', label: 'Equity share of new funding', suffix: '%', hint: 'Rest is debt; equity dilutes' },
];

// Version 5.16: asset-heavy businesses and the terminal-value blend. Defaults leave the model as it was.
const assetFields: { key: NumericKey; label: string; suffix: string; hint: string; placeholder?: string }[] = [
  { key: 'economicLifeYears', label: 'Economic life of equipment', suffix: 'yrs', hint: 'Blank = as reported; 3-4 for GPUs, 15+ for buildings', placeholder: 'reported' },
  { key: 'maintenanceCapexRatio', label: 'Maintenance capex ÷ depreciation', suffix: '×', hint: '1 = depreciation covers upkeep; 1.1-1.2 if replacement costs more' },
  { key: 'terminalMultipleWeightPct', label: 'Weight of sector exit multiple', suffix: '%', hint: '0 = growth-and-returns formula only' },
  { key: 'terminalExitEbitda', label: 'Exit EV / EBITDA', suffix: '×', hint: 'Blank = sector default', placeholder: 'sector' },
];

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const money = (v: number, d = 1) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${fmt(Math.abs(v), d)}` : '—');
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${fmt(v, d)}%` : '—');
const n2 = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);

type Check = { level: 'ok' | 'warn' | 'bad'; text: string };

export type CapitalProfile = { capexPctRevenue: number | null; workingCapitalPctRevenue: number | null; freeCashFlowB?: number | null; backlogB?: number | null;
  /** R18: explicit drivers and the reported years for the statements. */
  nwcPctRevenue?: number | null; amortizationPctRevenue?: number | null; history?: HistoryRow[]; acquisitions?: { fy: number; value: number }[] };

/** Version 5.21: revenue already contracted (remaining performance obligations) against the forecast's revenue. Shown
 *  when the backlog is material (at least a year of forecast revenue). The filings do not tag when it will be delivered,
 *  so a backlog above the next three years of forecast revenue is a prompt to check the timing, not a correction. */
export function backlogCheck(r: Pick<DcfRun, 'rows'>, backlogB: number | null | undefined): Check[] {
  if (backlogB == null || !(backlogB > 0) || !r.rows.length) return [];
  const k = Math.min(3, r.rows.length);
  const near = r.rows.slice(0, k).reduce((a, x) => a + x.revenue, 0);
  const all = r.rows.reduce((a, x) => a + x.revenue, 0);
  if (backlogB > near) return [{ level: 'warn', text: `Signed contracts not yet delivered come to $${fmt(backlogB, 1)}bn, more than the forecast's revenue for the next ${k} years ($${fmt(near, 1)}bn). If most of it is delivered in that time, the forecast understates revenue; the filing gives the timing.` }];
  if (backlogB >= r.rows[0].revenue) return [{ level: 'ok', text: `Signed contracts not yet delivered ($${fmt(backlogB, 1)}bn) cover ${fmt((backlogB / all) * 100, 0)}% of the forecast's revenue over ${r.rows.length} years.` }];
  return [];
}

/** R18: the exit EV / EBIT the cash flows support: the implied EV / revenue at the end of the forecast divided by the
 *  final year's operating margin. Not meaningful without positive operating profit. Pure. */
export function impliedExitEvEbit(r: Pick<DcfRun, 'impliedExitMultiple' | 'rows'>): number {
  const m = r.rows.at(-1)?.margin ?? Number.NaN;
  return m > 0 && Number.isFinite(r.impliedExitMultiple) ? r.impliedExitMultiple / m : Number.NaN;
}

/** R18: what today's price implies about the discount rate for this forecast, against the market-implied premium. */
export function erpCheck(implied: number | null, used: number): Check[] {
  if (implied == null || !Number.isFinite(used)) return [];
  const gap = implied - used;
  return [{ level: Math.abs(gap) <= 1.5 ? 'ok' : 'warn', text: `At today's price this forecast implies an equity risk premium of ${fmt(implied, 2)}%, against the market-implied ${fmt(used, 2)}% the value uses. ${Math.abs(gap) <= 0.5 ? 'The forecast is close to what the market prices in.' : gap < 0 ? 'The forecast is more cautious than the price: the market expects more than this forecast shows.' : 'The forecast is more generous than the price: it expects more than the market does.'}` }];
}

function sanityChecks(base: DcfBaseInputs, r: DcfRun, requiredReturn: { linked: boolean; pct: number }, capital?: CapitalProfile): Check[] {
  const c: Check[] = [];
  c.push(...backlogCheck(r, capital?.backlogB));
  if (r.gs > r.rf) c.push({ level: 'bad', text: `Stable growth (${pct(r.gs * 100)}) is above the risk-free rate (${pct(r.rf * 100)}). No company can outgrow the economy forever; the risk-free rate is the usual cap.` });
  if (r.stableWacc <= r.gs) c.push({ level: 'bad', text: 'Stable cost of capital must be above stable growth, or the terminal value is infinite.' });
  // Compare at the precision shown, so the report never says "9.2% is below 9.2%".
  const rocGapPts = Math.round(r.rocS * 1000) / 10 - Math.round(r.stableWacc * 1000) / 10;
  if (rocGapPts < 0) c.push({ level: 'warn', text: `Stable return on capital (${pct(r.rocS * 100)}) is below the cost of capital (${pct(r.stableWacc * 100)}). Growth destroys value in the terminal period.` });
  else if (rocGapPts === 0) c.push({ level: 'ok', text: `Stable return on capital equals the cost of capital (${pct(r.stableWacc * 100)}), so growth after year ${r.rows.length} adds no value. That is the same as assuming no lasting advantage.` });
  else if (r.rocS - r.stableWacc > 0.08) c.push({ level: 'warn', text: `Stable return on capital is ${pct((r.rocS - r.stableWacc) * 100)} above the cost of capital forever. That requires strong evidence of durable excess returns; most firms converge toward their cost of capital.` });
  if (r.terminalShare > 0.75) c.push({ level: 'warn', text: `${pct(r.terminalShare * 100, 0)} of operating value comes from the terminal value. The answer depends heavily on stable-period assumptions.` });
  // R18: the exit multiple is entered on operating profit; the cash flows' implied exit is converted at the final margin.
  const impliedEbitMultiple = impliedExitEvEbit(r);
  if (Number.isFinite(impliedEbitMultiple) && base.exitMultiple > 0) {
    const gap = base.exitMultiple / impliedEbitMultiple;
    if (gap > 1.15 || gap < 0.87) c.push({ level: 'warn', text: `These cash flows support about ${fmt(impliedEbitMultiple)}× operating profit (EV / EBIT) at year ${r.rows.length}; the exit-multiple cross-check uses ${fmt(base.exitMultiple)}×, so the two methods will disagree. The cash-flow value is the one the call uses.` });
    else c.push({ level: 'ok', text: `The ${fmt(base.exitMultiple)}× EV / EBIT exit in the exit-multiple cross-check is consistent with the ${fmt(impliedEbitMultiple)}× these cash flows support.` });
  }
  // Growth must be funded: return on new capital = sales-to-capital × margin × (1 − tax).
  const roic = r.incrementalRoc * 100;
  if (Number.isFinite(roic)) {
    if (roic < r.wacc * 100) c.push({ level: 'bad', text: `Each new dollar reinvested earns about ${pct(roic)} after tax, below the ${pct(r.wacc * 100)} cost of capital. At these inputs, growth lowers value; raise sales-to-capital or margins, or lower growth.` });
    else if (roic > 60) {
      // An asset-light model (little capital spending, customers or suppliers funding working capital) can earn this for real.
      const capex = capital?.capexPctRevenue ?? null;
      const wc = capital?.workingCapitalPctRevenue ?? null;
      const assetLight = capex !== null && capex < 5 && wc !== null && wc < 5;
      c.push(assetLight
        ? { level: 'ok', text: `Return on new capital of ${pct(roic)} is very high, but the record supports it: capital spending is only ${pct(capex!)} of revenue and operating working capital is ${pct(wc!)} of revenue${wc! < 0 ? ' (suppliers and customers fund it)' : ''}, the sign of an asset-light model. Long-run returns are still limited to the stable return on capital (${pct(r.rocS * 100)}).` }
        : { level: 'warn', text: `Return on new capital of ${pct(roic)} (sales-to-capital × margin × (1 − tax)) is very high${capex !== null ? `, and capital spending of ${pct(capex)} of revenue does not point to an unusually asset-light model` : ''}. Check that sales-to-capital is not overstated, or growth is being funded too cheaply.` });
    }
    else c.push({ level: 'ok', text: `Growth is funded consistently: each new dollar reinvested earns about ${pct(roic)} after tax, versus a ${pct(r.wacc * 100)} cost of capital.` });
  }
  if (!requiredReturn.linked && Math.abs(r.costEquity * 100 - requiredReturn.pct) > 1.5) {
    c.push({ level: 'warn', text: `CAPM gives a ${pct(r.costEquity * 100)} cost of equity; the exit-multiple model uses ${pct(requiredReturn.pct)}. Link them in Inputs to keep one discount rate.` });
  }
  return c;
}

const levelColor = { ok: 'hsl(145 47% 40%)', warn: 'hsl(38 80% 45%)', bad: 'hsl(var(--destructive))' };

export function sensitivityAxis(currentPct: number, offsets: number[]) {
  return [...new Set([...offsets.map((offset) => Math.round((currentPct + offset) * 100) / 100), Math.round(currentPct * 100) / 100])]
    .sort((a, b) => a - b);
}

export type ScenarioDcfRow = FundamentalScenario;

type Props = {
  base: DcfBaseInputs;
  form: DcfForm;
  setForm: Dispatch<SetStateAction<DcfForm>>;
  overrides: DcfOverrides;
  requiredReturn: { linked: boolean; pct: number };
  scenarioRows: ScenarioDcfRow[];
  scenarioWeighted: number;
  revenueMultiplePv: number;
  onUseExitMultiple?: (multiple: number) => void;
  capital?: CapitalProfile;
  /** R17: consensus EPS for years 1–3, compared with the EPS the forecast implies. */
  consensusEps?: (number | null)[];
};

export default function CashFlowValuationPanel({ base, form, setForm, overrides, requiredReturn, scenarioRows, scenarioWeighted, revenueMultiplePv, onUseExitMultiple, capital, consensusEps }: Props) {
  const r = useMemo(() => runDcf(base, form, overrides), [base, form, overrides]);
  const statements = useMemo(() => impliedStatements(base, form, r, { nwcPctRevenue: capital?.nwcPctRevenue, history: capital?.history, amortizationPctRevenue: capital?.amortizationPctRevenue, acquisitions: capital?.acquisitions }), [base, form, r, capital]);
  const cases = useMemo(() => terminalCases(r.gs * 100, r.rocS * 100, r.stableWacc * 100), [r.gs, r.rocS, r.stableWacc]);
  const caseValues = useMemo(() => ({
    bear: runDcf(base, form, { ...overrides, stableGrowthPct: cases.bear.growth, stableRocPct: cases.bear.roc, waccShift: cases.bear.waccShift }),
    base: r,
    bull: runDcf(base, form, { ...overrides, stableGrowthPct: cases.bull.growth, stableRocPct: cases.bull.roc }),
  }), [base, form, overrides, cases, r]);
  const stressGrowths = useMemo(() => sensitivityAxis(r.gs * 100, [-2, -1, 1, 2]), [r.gs]);
  const stressRocs = useMemo(() => sensitivityAxis(r.rocS * 100, [-5, -2, 2, 5]), [r.rocS]);
  const grid = useMemo(() => stressGrowths.map((g) => stressRocs.map((roc) => runDcf(base, form, { ...overrides, stableGrowthPct: g, stableRocPct: roc }).perShare)), [base, form, overrides, stressGrowths, stressRocs]);
  const waccGrid = useMemo(() => waccGrowthGrid(base, form, overrides), [base, form, overrides]);
  const evToFcf = r.evToFcf;
  const reliability = useMemo(() => dcfReliability(r), [r]);
  const impliedErp = useMemo(() => impliedErpPct(base, form, overrides), [base, form, overrides]);
  const checks = useMemo(() => [...sanityChecks(base, r, requiredReturn, capital), ...erpCheck(impliedErp, r.erp * 100)], [base, r, requiredReturn, capital, impliedErp]);
  const upside = base.price > 0 ? (r.perShare / base.price - 1) * 100 : Number.NaN;
  return (
    <div>
      <div className="grid gap-px border-b border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-4">
        {[
          // Version 5.21: a value below zero means the forecast does not support a positive value; it is not a price.
          r.perShare <= 0
            ? ['Value / share (cash flow)', 'Not supported', `This forecast does not support a positive value. Mathematical output: ${money(r.perShare, 2)} per share; not a meaningful stock price and not evidence the company is worth zero.`]
            : ['Value / share (cash flow)', money(r.perShare, 2), Number.isFinite(upside) ? `${upside >= 0 ? '+' : ''}${fmt(upside)}% vs price` : ''],
          ['Fundamental DCF scenarios, weighted', money(scenarioWeighted, 2), `Single base-case exit-multiple comparison: ${money(revenueMultiplePv, 2)} · separate from this DCF result`],
          ['Cost of capital (WACC)', pct(r.wacc * 100, 2), r.termStructure && r.waccByYear.length > 1 ? `Yield curve: year 1 ${pct(r.waccByYear[0] * 100, 2)}, year ${r.waccByYear.length} ${pct(r.waccByYear[r.waccByYear.length - 1] * 100, 2)} · stable ${pct(r.stableWacc * 100, 2)}` : `Stable: ${pct(r.stableWacc * 100, 2)}`],
          ['Implied exit EV / EBIT', Number.isFinite(impliedExitEvEbit(r)) ? `${fmt(impliedExitEvEbit(r))}×` : 'n/m', `You entered ${fmt(base.exitMultiple)}× · EV / revenue ${fmt(r.impliedExitMultiple)}× · ${Number.isFinite(evToFcf) ? `EV ${fmt(evToFcf)}× next-year FCF` : 'next-year FCF negative'}`],
        ].map(([label, value, note]) => (
          <div key={label} className="bg-[hsl(var(--card))] px-5 py-4 sm:px-6">
            <div className="section-label">{label}</div>
            <div className="mt-2 font-data text-2xl font-semibold tracking-[-0.05em]">{value}</div>
            <div className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{note}</div>
          </div>
        ))}
      </div>

      {(capital?.capexPctRevenue ?? 0) >= 10 && (
        <div className="mx-5 mt-4 rounded-lg border border-[hsl(38_80%_45%/.35)] bg-[hsl(38_80%_45%/.07)] px-4 py-3 text-xs leading-5 sm:mx-7" data-testid="capacity-model-limitation">
          <span className="font-semibold">Capital-intensive business: aggregate DCF, not a capacity model.</span>{' '}
          This forecast does not link contracted demand to facility and GPU delivery dates, utilization, revenue per deployed capacity, financing by project, customer concentration, or equipment replacement life. Backlog and capex checks are context only; verify those drivers against filings and contracts before treating these scenarios as a valuation.
        </div>
      )}

      <div className="grid gap-6 px-5 py-5 sm:px-7 xl:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]">
        <div className="min-w-0">
          <div className="section-label border-b border-[hsl(var(--card-border))] pb-2">Assumptions</div>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            {fields.map((fd) => {
              return (
              <label key={fd.key} className="block min-w-0">
                <span className="field-label">{fd.label}</span>
                <span className="relative block">
                  <input
                    id={`dcf-${fd.key}`}
                    className="field-input pr-10"
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={form[fd.key]}
                    onChange={(e) => setForm((p) => ({ ...p, [fd.key]: e.target.value }))}
                    aria-label={fd.label}
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.suffix}</span>
                </span>
                <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.hint}</span>
              </label>
              );
            })}
          </div>
          <div className="section-label mt-5 border-b border-[hsl(var(--card-border))] pb-2">Path to target economics and funding</div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            <label className="block min-w-0">
              <span className="field-label">Margin path</span>
              <select id="dcf-marginPath" className="field-input" value={form.marginPath} onChange={(e) => setForm((p) => ({ ...p, marginPath: e.target.value as DcfForm['marginPath'] }))}>
                <option value="linear">Straight line</option>
                <option value="s-curve">S-curve (slow, fast, then level)</option>
              </select>
              <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">How the margin moves to target</span>
            </label>
            <label className="block min-w-0">
              <span className="field-label">Cash-flow timing</span>
              <select id="dcf-discounting" className="field-input" value={form.discounting ?? 'mid-year'} onChange={(e) => setForm((p) => ({ ...p, discounting: e.target.value as DcfForm['discounting'] }))}>
                <option value="mid-year">Mid-year (standard)</option>
                <option value="end-year">End of year</option>
              </select>
              <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">Cash arrives through the year; end of year is more conservative</span>
            </label>
            {pathFields.map((fd) => (
              <label key={fd.key} className="block min-w-0">
                <span className="field-label">{fd.label}</span>
                <span className="relative block">
                  <input id={`dcf-${fd.key}`} className="field-input pr-12" type="number" step="any" inputMode="decimal" placeholder={fd.placeholder}
                    value={form[fd.key]} onChange={(e) => setForm((p) => ({ ...p, [fd.key]: e.target.value }))} aria-label={fd.label} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.suffix}</span>
                </span>
                <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.hint}</span>
              </label>
            ))}
          </div>
          <div className="section-label mt-5 border-b border-[hsl(var(--card-border))] pb-2">Asset-heavy businesses and terminal value</div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3" data-testid="dcf-asset-heavy">
            {assetFields.map((fd) => (
              <label key={fd.key} className="block min-w-0">
                <span className="field-label">{fd.label}</span>
                <span className="relative block">
                  <input id={`dcf-${fd.key}`} className="field-input pr-12" type="number" step="any" inputMode="decimal" placeholder={fd.placeholder}
                    value={form[fd.key]} onChange={(e) => setForm((p) => ({ ...p, [fd.key]: e.target.value }))} aria-label={fd.label} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.suffix}</span>
                </span>
                <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.key === 'terminalExitEbitda' ? `Blank = ${r.sector === 'default' ? 'market' : r.sector} default (${fmt(SECTOR_EXIT_EBITDA[r.sector], 0)}×)` : fd.hint}</span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="dcf-depreciation-note">
            {Number.isFinite(r.reportedDepPct) ? `Reported depreciation is ${pct(r.reportedDepPct * 100)} of revenue. ` : 'Depreciation was not found in the filings. '}
            {Number.isFinite(r.economicDepPct) ? `Over a ${form.economicLifeYears}-year life the assets in service cost ${pct(r.economicDepPct * 100)} of revenue a year, so margins are ${r.depAdj >= 0 ? 'lowered' : 'raised'} by ${fmt(Math.abs(r.depAdj) * 100)} pts. ` : ''}
            Operating profit is after depreciation, which pays for upkeep of the assets in place; growth capex is the reinvestment column below.
          </p>
          <p className="mt-4 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
            The risk-free rate comes from the Treasury feed when available. The equity risk premium is the market-implied premium for the S&P 500 published by the valuation date (Aswath Damodaran, monthly); it is separate from the conservative 2.5% terminal-growth baseline. The Scanner shows whether the model's forecasts sit above or below the market overall. Set margins, beta, cost of debt and sales-to-capital for the company you are valuing; growth, horizon, cash, debt and shares come from Inputs.
          </p>
          <button type="button" onClick={() => setForm(dcfDefaults)} className="mt-3 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--accent))]">Reset cash-flow inputs</button>
        </div>

        <div className="min-w-0">
          <div className="section-label border-b border-[hsl(var(--card-border))] pb-2">Cost of capital</div>
          <div className="mt-3 space-y-1.5 font-data text-xs">
            <div className="flex justify-between gap-3"><span className="text-[hsl(var(--muted-foreground))]">Cost of equity = {pct(r.rf * 100, 2)} + {fmt(r.beta, 2)} × {pct(r.erp * 100, 2)}</span><span>{pct(r.costEquity * 100, 2)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[hsl(var(--muted-foreground))]">After-tax cost of debt</span><span>{pct(r.costDebtAfterTax * 100, 2)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[hsl(var(--muted-foreground))]">Market-value weights (equity / debt)</span><span>{pct(r.wE * 100, 0)} / {pct(r.wD * 100, 0)}</span></div>
            <div className="flex justify-between gap-3 border-t border-[hsl(var(--card-border))] pt-1.5 font-semibold"><span>WACC</span><span>{pct(r.wacc * 100, 2)}</span></div>
            {r.termStructure && <div className="pt-1 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">The 10-year rate is shown. Each forecast year is discounted with that maturity&apos;s annual-effective zero-coupon yield instead (the curve shifted to match the risk-free input); the terminal value uses the 10-year rate.</div>}
          </div>

          <div className="section-label mt-6 border-b border-[hsl(var(--card-border))] pb-2">Fundamental scenarios</div>
          <p className="mt-2 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Each case changes the business itself: starting growth, target margin, capital efficiency and long-run economics, weighted as shown.</p>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full min-w-[520px] font-data text-[11px] tabular-nums">
              <thead className="text-[hsl(var(--muted-foreground))]">
                <tr className="text-right"><th className="py-1.5 text-left font-normal">Case</th><th className="font-normal">Growth</th><th className="font-normal">Target margin</th><th className="font-normal">Sales/capital</th><th className="font-normal">Long-run ROC</th><th className="font-normal">Weight</th><th className="font-normal">Value</th></tr>
              </thead>
              <tbody>
                {scenarioRows.map((row) => (
                  <tr key={row.key} className="border-t border-[hsl(var(--card-border))] text-right">
                    <td className="py-1.5 text-left">{row.label}</td><td>{pct(row.growthPct)}</td><td>{pct(row.targetMarginPct)}</td><td>{Math.abs(row.salesToCapitalEnd - row.salesToCapital) >= 0.005 ? `${fmt(row.salesToCapital, 2)}→${fmt(row.salesToCapitalEnd, 2)}` : fmt(row.salesToCapital, 2)}×</td>
                    <td>{pct(row.stableRocPct, 1)}{row.waccShiftPts ? ` · +${fmt(row.waccShiftPts)} pt WACC` : ''}</td><td>{fmt(row.weight, 0)}%</td><td className="font-semibold">{money(row.value, 2)}</td>
                  </tr>
                ))}
                <tr className="border-t border-[hsl(var(--card-border))] text-right font-semibold"><td className="py-1.5 text-left" colSpan={6}>Probability-weighted</td><td>{money(scenarioWeighted, 2)}</td></tr>
              </tbody>
            </table>
          </div>
          {(() => {
            // Version 5.20: when new capital earns less than it costs, more growth means less value, so the cases can
            // come out in the "wrong" order (IonQ: bear above base). Say why rather than leave it looking like an error.
            const v = (k: string) => scenarioRows.find((row) => row.key === k)?.value ?? Number.NaN;
            const inverted = (Number.isFinite(v('bear')) && v('bear') > v('base')) || (Number.isFinite(v('bull')) && v('bull') < v('base'));
            return inverted && r.incrementalRoc < r.wacc ? <p className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="scenario-inverted">The cases are out of order because each new dollar reinvested earns {pct(r.incrementalRoc * 100)} after tax, below the {pct(r.wacc * 100)} cost of capital: at these inputs more growth lowers the value, so the faster-growing case is worth less.</p> : null;
          })()}

          <div className="section-label mt-6 border-b border-[hsl(var(--card-border))] pb-2">Free cash flow to the firm, base case ($bn)</div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[460px] font-data text-[11px] tabular-nums">
              <thead className="text-[hsl(var(--muted-foreground))]">
                <tr className="text-right"><th className="py-1.5 text-left font-normal">Year</th><th className="font-normal">Growth</th><th className="font-normal">Revenue</th><th className="font-normal">Margin</th><th className="font-normal">NOPAT</th>{Number.isFinite(r.depPct) && <th className="font-normal">Maint. capex</th>}<th className="font-normal">Growth capex</th><th className="font-normal">FCFF</th><th className="font-normal">PV</th><th className="font-normal">Cash</th><th className="font-normal">Raised</th></tr>
              </thead>
              <tbody>
                {r.rows.map((row) => (
                  <tr key={row.year} className="border-t border-[hsl(var(--card-border))] text-right">
                    <td className="py-1.5 text-left">{row.year}</td><td>{pct(row.growth * 100)}</td><td>{fmt(row.revenue)}</td><td>{pct(row.margin * 100)}</td><td>{fmt(row.nopat)}</td>{Number.isFinite(r.depPct) && <td>{fmt(row.maintenanceCapex)}</td>}<td>{fmt(row.reinvestment)}</td><td style={{ color: row.fcff < 0 ? 'hsl(var(--destructive))' : undefined }}>{fmt(row.fcff)}</td><td>{fmt(row.pv)}</td><td>{fmt(row.cash)}</td><td>{row.raised > 0 ? fmt(row.raised) : '—'}</td>
                  </tr>
                ))}
                <tr className="border-t border-[hsl(var(--card-border))] text-right text-[hsl(var(--muted-foreground))]">
                  <td className="py-1.5 text-left" colSpan={Number.isFinite(r.depPct) ? 7 : 6}>Terminal value at {pct(r.gs * 100)} growth, reinvesting {pct(r.stableReinvestRate * 100, 0)} of NOPAT{r.terminalMultipleWeight > 0 ? `, ${fmt(r.terminalMultipleWeight * 100, 0)}% blended with ${fmt(r.terminalMultiple)}× EBITDA` : ''}</td><td>{fmt(r.terminalValue)}</td><td>{fmt(r.pvTerminal)}</td><td /><td />
                </tr>
              </tbody>
            </table>
          </div>
          {statements && (
            <details className="mt-3 rounded-md border border-[hsl(var(--card-border))] px-3 py-2" data-report-exclude>
              <summary className="cursor-pointer text-xs font-semibold">Financial statements implied by this forecast</summary>
              <div className="mt-2"><ImpliedStatementsTable s={statements} consensusEps={consensusEps} /></div>
            </details>
          )}
          <div className="mt-3 space-y-1 font-data text-xs">
            <div className="flex justify-between"><span className="text-[hsl(var(--muted-foreground))]">Operating assets (PV)</span><span>{money(r.operatingValue)}</span></div>
            <div className="flex justify-between"><span className="text-[hsl(var(--muted-foreground))]">{'+ Cash − all debt − other claims'}</span><span>{money(base.cashB - base.debtB - r.otherClaimsB)}</span></div>
            {r.nonRecourseDebtB > 0 && <div className="flex justify-between gap-4 text-[hsl(var(--muted-foreground))]" data-testid="dcf-nonrecourse"><span>Non-recourse debt included in total debt above: the forecast includes the assets pledged to these lenders</span><span>{money(r.nonRecourseDebtB)}</span></div>}
            <div className="flex justify-between"><span className="text-[hsl(var(--muted-foreground))]">= Equity value ÷ {fmt(base.sharesB, 2)}bn shares today</span><span>{money(r.perShareBeforeDilution, 2)}</span></div>
            {r.newSharesB > 0 && <div className="flex justify-between"><span className="text-[hsl(var(--muted-foreground))]">Illustrative funding shares: {fmt(r.newSharesB, 3)}bn (+{fmt(r.dilutionPct, 0)}%)</span><span>Funding review required</span></div>}
            <div className="flex justify-between border-t border-[hsl(var(--card-border))] pt-1 font-semibold"><span>Value per share</span><span>{money(r.perShare, 2)}</span></div>
            {Number.isFinite(r.noGrowthPerShare) && <div className="flex justify-between text-[hsl(var(--muted-foreground))]" data-testid="dcf-no-growth"><span>The business as it is today, with no growth (normalized cash flow after maintenance, forever)</span><span>{money(r.noGrowthPerShare, 2)}</span></div>}
            {r.terminalMultipleWeight === 0 && Number.isFinite(r.exitTerminalValue) && r.ebitdaN > 0 && <div className="flex justify-between text-[hsl(var(--muted-foreground))]"><span>Cross-check: terminal value at a {fmt(r.terminalMultiple)}× EBITDA exit ({r.sector === 'default' ? 'market' : r.sector} default) vs the formula</span><span>{money(r.exitTerminalValue)} vs {money(r.gordonTerminalValue * r.midYearFactor)}</span></div>}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card-border))] sm:grid-cols-4" data-testid="dcf-funding">
            {[
              // Version 5.21: the forecast's runway is a scenario; last year's actual burn is the fact beside it.
              ['Cash runway (forecast)', r.runwayYears === null ? 'Self-funding' : `${fmt(r.runwayYears)} yrs`, (() => {
                const rr = reportedRunway(capital?.freeCashFlowB, base.cashB);
                return !rr ? 'Before new money is needed' : rr.years === null ? 'Self-funding at last year\'s actual cash flow' : `${fmt(rr.years)} yrs at last year's actual burn ($${fmt(rr.burnB, 2)}bn)`;
              })()],
              ['Cash-flow breakeven', r.breakevenYear ? `Year ${r.breakevenYear}` : 'Beyond forecast', `Margin at target by year ${Math.min(r.yearsToTarget, r.N)}`],
              ['Capital to raise', r.capitalRaised > 0 ? `$${fmt(r.capitalRaised, 1)}bn` : 'None', `${fmt(n2(form.equityFundingPct), 0)}% as equity`],
              ['Dilution', r.newSharesB > 0 ? `+${fmt(r.dilutionPct, 0)}% shares` : 'None', 'Illustrative only; a company that needs outside money gets no call'],
            ].map(([label, value, sub]) => (
              <div key={label} className="bg-[hsl(var(--card))] px-3 py-2.5">
                <div className="section-label">{label}</div>
                <div className="mt-1 font-data text-base font-semibold">{value}</div>
                <div className="font-data text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">{sub}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="section-label">Terminal-value stress test</div>
          <div className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">{r.operatingValue > 0 ? `Terminal value is ${pct(r.terminalShare * 100, 0)} of operating value` : 'Operating value is negative'}</div>
        </div>
        <p className="mt-2 max-w-3xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">Most of the value sits in the years after the forecast, so these long-run assumptions matter more than near-term growth. Bear trims stable growth by 0.75 pts and return on capital by 4 pts and adds 0.5 pts to the cost of capital. Bull adds 4 pts of return on capital.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {(['bear', 'base', 'bull'] as const).map((k) => {
            const c = cases[k];
            const v = caseValues[k].perShare;
            const up = base.price > 0 ? (v / base.price - 1) * 100 : Number.NaN;
            return (
              <div key={k} className="rounded-lg border border-[hsl(var(--card-border))] p-4">
                <div className="section-label">{c.label} terminal case</div>
                <div className="mt-2 font-data text-2xl font-semibold tracking-[-0.05em]">{money(v, 2)}</div>
                <div className="mt-1 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{pct(c.growth)} growth · {pct(c.roc, 0)} return on capital{c.waccShift ? ` · cost of capital +${fmt(c.waccShift * 100)} pts` : ''} · {Number.isFinite(up) ? `${up >= 0 ? '+' : ''}${fmt(up)}% vs price` : ''}</div>
              </div>
            );
          })}
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[520px] font-data text-[11px] tabular-nums">
            <thead className="text-[hsl(var(--muted-foreground))]">
              <tr className="text-right"><th className="py-1.5 text-left font-normal">Stable growth ↓ / return on capital →</th>{stressRocs.map((roc) => <th key={roc} className="font-normal">{roc}%{Math.abs(roc - r.rocS * 100) < 0.01 ? '*' : ''}</th>)}</tr>
            </thead>
            <tbody>
              {grid.map((row, i) => (
                <tr key={stressGrowths[i]} className="border-t border-[hsl(var(--card-border))] text-right">
                  <td className="py-1.5 text-left">{pct(stressGrowths[i])}{Math.abs(stressGrowths[i] - r.gs * 100) < 0.01 ? '*' : ''}</td>
                  {row.map((v, j) => {
                    const isCurrent = Math.abs(stressGrowths[i] - r.gs * 100) < 0.01 && Math.abs(stressRocs[j] - r.rocS * 100) < 0.01;
                    const above = v > base.price;
                    return <td key={j} className={isCurrent ? 'font-semibold underline' : ''} style={{ color: !Number.isFinite(v) ? undefined : above ? 'hsl(145 47% 36%)' : 'hsl(var(--destructive))' }}>{money(v, Math.abs(v) < 10 ? 2 : 0)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">* Current base assumption. The grid is centered on the company&apos;s actual stable-growth and return assumptions.</p>
        </div>
        <div className="mt-4 overflow-x-auto" data-testid="wacc-growth-grid">
          <table className="w-full min-w-[520px] font-data text-[11px] tabular-nums">
            <thead className="text-[hsl(var(--muted-foreground))]">
              <tr className="text-right"><th className="py-1.5 text-left font-normal">Stable growth ↓ / cost of capital →</th>{waccGrid.shiftsPts.map((s2) => <th key={s2} className="font-normal">{pct(waccGrid.waccPct + s2, 1)}{s2 === 0 ? '*' : ''}</th>)}</tr>
            </thead>
            <tbody>
              {waccGrid.cells.map((row, i) => (
                <tr key={waccGrid.growths[i]} className="border-t border-[hsl(var(--card-border))] text-right">
                  <td className="py-1.5 text-left">{pct(waccGrid.growths[i])}{Math.abs(waccGrid.growths[i] - waccGrid.growthPct) < 0.01 ? '*' : ''}</td>
                  {row.map((v, j) => {
                    const isCurrent = waccGrid.shiftsPts[j] === 0 && Math.abs(waccGrid.growths[i] - waccGrid.growthPct) < 0.01;
                    return <td key={j} className={isCurrent ? 'font-semibold underline' : ''} style={{ color: !Number.isFinite(v) ? undefined : v > base.price ? 'hsl(145 47% 36%)' : 'hsl(var(--destructive))' }}>{money(v, Math.abs(v) < 10 ? 2 : 0)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Cost of capital shown is the WACC on the 10-year rate{r.termStructure ? '; with the yield curve, every year\'s rate moves by the same amount' : ''}. * Current inputs.</p>
        </div>
        <p className="mt-2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">Green = above today&apos;s price, red = below. Underlined = current inputs. Stable growth must not exceed the risk-free rate.</p>
      </div>

      <div className="border-t border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="section-label">Cash-flow model integrity: {reliability.level}</div>
        <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]" data-testid="dcf-integrity-summary">
          {reliability.checks.filter((c) => c.pass).length} of {reliability.checks.length} internal consistency checks pass. This measures whether the model arithmetic and economic links hold; it does not validate the forecast assumptions or show that the model predicts outcomes.
        </p>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {reliability.checks.map((c) => (
            <li key={c.label} className="flex gap-2 text-xs leading-5"><span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: c.pass ? levelColor.ok : levelColor.bad }} /><span>{c.label}</span></li>
          ))}
        </ul>
        <div className="section-label mt-5">Sanity checks</div>
        <ul className="mt-3 space-y-2">
          {checks.map((c, i) => (
            <li key={i} className="flex gap-3 text-sm leading-5">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: levelColor[c.level] }} />
              <span className="text-[hsl(var(--foreground))]">{c.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
