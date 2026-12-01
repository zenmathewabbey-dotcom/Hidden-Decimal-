import { useMemo, type Dispatch, type SetStateAction } from 'react';

// Value-investing safety lens:
// - strict and flexible quality checklists
// - net-current-asset bargain test
// - earnings-growth value: normal earnings × (8.5 + 2 × expected growth over 7–10 years)
// - margin of safety; earnings yield vs. bond rate; a bargain is worth ≥ 50% more than its price

export type SafetyBase = {
  price: number;
  sharesB: number;
  debtB: number;
  growthPct: number;
  riskFreePct: number;
  revenueMultiplePv: number;
  cashFlowPv: number;
};

export type GForm = {
  eps3yrNow: string;
  eps3yrTenYearsAgo: string;
  bookValuePerShare: string;
  profitableYears: string;
  dividendYears: string;
  currentAssetsB: string;
  currentLiabilitiesB: string;
  totalLiabilitiesB: string;
  longTermDebtB: string;
  marginOfSafetyPct: string;
};

export const safetyDefaults = (debt: number): GForm => ({
  eps3yrNow: '30.00',
  eps3yrTenYearsAgo: '12.00',
  bookValuePerShare: '110',
  profitableYears: '10',
  dividendYears: '20',
  currentAssetsB: '160',
  currentLiabilitiesB: '110',
  totalLiabilitiesB: '220',
  longTermDebtB: String(debt),
  marginOfSafetyPct: '20', // version 5 buy rule; was 33
});

/** Never carry missing filing data or demo values across company lookups. */
export function safetyFormFromProfile(
  profile: Partial<Record<
    | 'eps3yrAvg'
    | 'eps3yrAvgTenYearsAgo'
    | 'bookValuePerShare'
    | 'profitableYearsOf10'
    | 'dividendYears'
    | 'currentAssetsB'
    | 'currentLiabilitiesB'
    | 'totalLiabilitiesB'
    | 'longTermDebtB',
    number | null
  >> | null,
  marginOfSafetyPct = '20',
): GForm {
  const value = (n: number | null | undefined) => n != null && Number.isFinite(n) ? String(n) : '';
  return {
    eps3yrNow: value(profile?.eps3yrAvg),
    eps3yrTenYearsAgo: value(profile?.eps3yrAvgTenYearsAgo),
    bookValuePerShare: value(profile?.bookValuePerShare),
    profitableYears: value(profile?.profitableYearsOf10),
    dividendYears: value(profile?.dividendYears),
    currentAssetsB: value(profile?.currentAssetsB),
    currentLiabilitiesB: value(profile?.currentLiabilitiesB),
    totalLiabilitiesB: value(profile?.totalLiabilitiesB),
    longTermDebtB: value(profile?.longTermDebtB),
    marginOfSafetyPct,
  };
}

const inputs: { key: keyof GForm; label: string; suffix: string; hint: string }[] = [
  { key: 'eps3yrNow', label: 'EPS, 3-yr average', suffix: '$', hint: 'Normalized, not one year' },
  { key: 'eps3yrTenYearsAgo', label: 'EPS, 3-yr avg 10 yrs ago', suffix: '$', hint: 'For the growth test' },
  { key: 'bookValuePerShare', label: 'Book value / share', suffix: '$', hint: 'Last reported' },
  { key: 'profitableYears', label: 'Profitable years (of last 10)', suffix: 'yrs', hint: 'Earnings stability' },
  { key: 'dividendYears', label: 'Uninterrupted dividend years', suffix: 'yrs', hint: 'Dividend record' },
  { key: 'currentAssetsB', label: 'Current assets', suffix: '$bn', hint: 'Balance sheet' },
  { key: 'currentLiabilitiesB', label: 'Current liabilities', suffix: '$bn', hint: 'Balance sheet' },
  { key: 'totalLiabilitiesB', label: 'Total liabilities', suffix: '$bn', hint: 'For net current assets' },
  { key: 'longTermDebtB', label: 'Long-term debt', suffix: '$bn', hint: 'Defaults to total debt' },
  { key: 'marginOfSafetyPct', label: 'Margin of safety', suffix: '%', hint: 'Used in the summary buy price' },
];

const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const known = (v: string) => v.trim() !== '' && Number.isFinite(Number(v));
const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const money = (v: number, d = 2) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${fmt(Math.abs(v), d)}` : '—');

type Test = { label: string; rule: string; actual: string; pass: boolean | null };

export function runSafetyLens(base: SafetyBase, f: GForm) {
  const eps = n(f.eps3yrNow);
  const epsOld = n(f.eps3yrTenYearsAgo);
  const bvps = n(f.bookValuePerShare);
  const ca = n(f.currentAssetsB);
  const cl = n(f.currentLiabilitiesB);
  const tl = n(f.totalLiabilitiesB);
  const ltd = n(f.longTermDebtB);
  const assetsKnown = known(f.currentAssetsB);
  const currentLiabilitiesKnown = known(f.currentLiabilitiesB);
  const debtKnown = known(f.longTermDebtB);
  const profitableYearsKnown = known(f.profitableYears);
  const dividendYearsKnown = known(f.dividendYears);
  const mos = Math.min(0.9, Math.max(0, n(f.marginOfSafetyPct) / 100));
  const marketCap = base.price * base.sharesB;

  const pe = eps > 0 ? base.price / eps : Number.NaN;
  const pb = bvps > 0 ? base.price / bvps : Number.NaN;
  const currentRatio = cl > 0 ? ca / cl : Number.NaN;
  const netCurrentAssets = ca - cl;
  const ncavPerShare = base.sharesB > 0 ? (ca - tl) / base.sharesB : Number.NaN;
  const epsGrowth10 = epsOld > 0 ? eps / epsOld - 1 : Number.NaN;
  const histCagr = epsOld > 0 && eps > 0 ? Math.pow(eps / epsOld, 1 / 10) - 1 : Number.NaN;
  const earningsYield = eps > 0 ? eps / base.price : Number.NaN;

  const earningsBookCeiling = eps > 0 && bvps > 0 ? Math.sqrt(22.5 * eps * bvps) : Number.NaN;
  const earningsGrowthValue = eps > 0 ? eps * (8.5 + 2 * base.growthPct) : Number.NaN;
  const impliedGrowth = eps > 0 ? (base.price / eps - 8.5) / 2 : Number.NaN;

  const defensive: Test[] = [
    { label: 'Adequate size', rule: 'Market value ≥ $2bn', actual: `$${fmt(marketCap, 0)}bn`, pass: marketCap >= 2 },
    { label: 'Strong current ratio', rule: 'Current assets ≥ 2× current liabilities', actual: `${fmt(currentRatio, 2)}×`, pass: assetsKnown && currentLiabilitiesKnown && cl > 0 ? currentRatio >= 2 : null },
    { label: 'Debt covered by working capital', rule: 'Long-term debt ≤ net current assets', actual: `$${fmt(ltd)}bn vs $${fmt(netCurrentAssets)}bn`, pass: assetsKnown && currentLiabilitiesKnown && debtKnown ? ltd <= netCurrentAssets : null },
    { label: 'Earnings stability', rule: 'Profitable in each of the last 10 years', actual: `${fmt(n(f.profitableYears), 0)} of 10`, pass: profitableYearsKnown ? n(f.profitableYears) >= 10 : null },
    { label: 'Dividend record', rule: 'Uninterrupted for ≥ 20 years', actual: `${fmt(n(f.dividendYears), 0)} yrs`, pass: dividendYearsKnown ? n(f.dividendYears) >= 20 : null },
    { label: 'Earnings growth', rule: '≥ 33% rise in 3-yr avg EPS over 10 years', actual: Number.isFinite(epsGrowth10) ? `${fmt(epsGrowth10 * 100, 0)}%` : '—', pass: Number.isFinite(epsGrowth10) ? epsGrowth10 >= 1 / 3 : null },
    { label: 'Moderate P/E', rule: 'Price ≤ 15× 3-yr average EPS', actual: `${fmt(pe)}×`, pass: Number.isFinite(pe) ? pe <= 15 : null },
    { label: 'Moderate price to book', rule: 'P/B ≤ 1.5, or P/E × P/B ≤ 22.5', actual: `${fmt(pb, 2)}× (product ${fmt(pe * pb)})`, pass: Number.isFinite(pb) && Number.isFinite(pe) ? pb <= 1.5 || pe * pb <= 22.5 : null },
  ];
  const enterprising: Test[] = [
    { label: 'Current ratio', rule: '≥ 1.5×', actual: `${fmt(currentRatio, 2)}×`, pass: assetsKnown && currentLiabilitiesKnown && cl > 0 ? currentRatio >= 1.5 : null },
    { label: 'Debt vs working capital', rule: 'Debt ≤ 110% of net current assets', actual: netCurrentAssets > 0 ? `${fmt((ltd / netCurrentAssets) * 100, 0)}%` : 'Negative NCA', pass: assetsKnown && currentLiabilitiesKnown && debtKnown ? netCurrentAssets > 0 && ltd <= 1.1 * netCurrentAssets : null },
    { label: 'Recent stability', rule: 'No loss in the last 5 years', actual: `${fmt(Math.min(5, n(f.profitableYears)), 0)} of 5`, pass: profitableYearsKnown ? n(f.profitableYears) >= 5 : null },
    { label: 'Dividend', rule: 'Some current dividend', actual: dividendYearsKnown && n(f.dividendYears) > 0 ? 'Yes' : 'No', pass: dividendYearsKnown ? n(f.dividendYears) > 0 : null },
    { label: 'Earnings growth', rule: 'Earnings higher than 10 years ago', actual: Number.isFinite(epsGrowth10) ? `${fmt(epsGrowth10 * 100, 0)}%` : '—', pass: Number.isFinite(epsGrowth10) ? epsGrowth10 > 0 : null },
    { label: 'Price vs assets', rule: 'Price < 120% of book value (net tangible assets)', actual: `${fmt(pb * 100, 0)}%`, pass: Number.isFinite(pb) ? pb < 1.2 : null },
  ];

  const methods = [
    { label: 'Exit multiple (02)', value: base.revenueMultiplePv },
    { label: 'Free cash flow (07)', value: base.cashFlowPv },
    { label: 'Earnings-growth formula', value: earningsGrowthValue },
    { label: 'Earnings × book ceiling', value: earningsBookCeiling },
  ].map((m) => {
    const buyBelow = m.value * (1 - mos);
    return { ...m, buyBelow, pass: Number.isFinite(buyBelow) ? base.price <= buyBelow : null };
  });
  const finiteValues = methods.map((m) => m.value).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const median = finiteValues.length ? (finiteValues.length % 2 ? finiteValues[(finiteValues.length - 1) / 2] : (finiteValues[finiteValues.length / 2 - 1] + finiteValues[finiteValues.length / 2]) / 2) : Number.NaN;
  const conservative = finiteValues.length ? finiteValues[0] : Number.NaN;

  return {
    eps, pe, pb, currentRatio, netCurrentAssets, ncavPerShare, histCagr, earningsYield, mos, marketCap,
    earningsBookCeiling, earningsGrowthValue, impliedGrowth, defensive, enterprising, methods, median, conservative,
    netNet: Number.isFinite(ncavPerShare) && ncavPerShare > 0 && base.price <= (2 / 3) * ncavPerShare,
  };
}

function TestList({ title, tests }: { title: string; tests: Test[] }) {
  const passed = tests.filter((t) => t.pass).length;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between border-b border-[hsl(var(--card-border))] pb-2">
        <span className="section-label">{title}</span>
        <span className="font-data text-xs font-semibold">{passed} / {tests.length} pass</span>
      </div>
      <ul className="divide-y divide-[hsl(var(--card-border))]">
        {tests.map((t) => (
          <li key={t.label} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 py-2.5">
            <span className="mt-0.5 flex h-4 w-4 items-center justify-center rounded-full font-data text-[9px] font-bold text-white" style={{ background: t.pass === null ? 'hsl(var(--muted-foreground))' : t.pass ? 'hsl(145 47% 40%)' : 'hsl(var(--destructive))' }}>
              {t.pass === null ? '?' : t.pass ? '✓' : '×'}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{t.label}</span>
              <span className="block text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">{t.rule}</span>
            </span>
            <span className="font-data text-[11px] text-right">{t.actual}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SafetyLensPanel({ base, form, setForm }: { base: SafetyBase; form: GForm; setForm: Dispatch<SetStateAction<GForm>> }) {
  const g = useMemo(() => runSafetyLens(base, form), [base, form]);

  const notes: { level: 'ok' | 'warn' | 'bad'; text: string }[] = [];
  if (Number.isFinite(g.impliedGrowth)) notes.push({ level: 'ok', text: `Today's price implies about ${fmt(g.impliedGrowth)}% annual growth under the earnings-growth formula. You assume ${fmt(base.growthPct)}%.` });
  if (Number.isFinite(g.histCagr) && base.growthPct > g.histCagr * 100 * 1.5 && base.growthPct - g.histCagr * 100 > 3) notes.push({ level: 'warn', text: `Your ${fmt(base.growthPct)}% growth is well above the ${fmt(g.histCagr * 100)}% per year the company achieved over the last decade (3-yr average EPS). Projections that outrun the record deserve skepticism.` });
  if (base.growthPct > 10) notes.push({ level: 'warn', text: "The earnings-growth formula overstates value at high growth rates, where almost any price can look justified. Treat that line as a ceiling." });
  if (Number.isFinite(g.earningsYield)) {
    const spread = g.earningsYield * 100 - base.riskFreePct;
    notes.push({ level: spread > 0 ? 'ok' : 'bad', text: `Earnings yield on average EPS is ${fmt(g.earningsYield * 100, 2)}% vs a ${fmt(base.riskFreePct, 2)}% Treasury yield (${spread >= 0 ? '+' : ''}${fmt(spread, 2)} pts). A typical stock's margin of safety lies in earning power well above the bond rate.` });
  }
  if (g.netNet) notes.push({ level: 'ok', text: `Price is at or below two-thirds of net current asset value (${money(g.ncavPerShare)} per share). This is a classic deep-value bargain test.` });
  notes.push({ level: 'warn', text: 'Book-value tests penalize companies whose value sits in brands, patents and acquisitions, which book value leaves out. Weigh the price-to-book result with that in mind.' });

  const color = { ok: 'hsl(145 47% 40%)', warn: 'hsl(38 80% 45%)', bad: 'hsl(var(--destructive))' };

  return (
    <div>
      <div className="grid gap-6 px-5 py-5 sm:px-7 lg:grid-cols-2">
        <TestList title="Strict quality checklist" tests={g.defensive} />
        <TestList title="Flexible checklist (smaller companies)" tests={g.enterprising} />
      </div>

      <div className="border-t border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="section-label">What the numbers say</div>
        <ul className="mt-3 space-y-2">
          {notes.map((nt, i) => (
            <li key={i} className="flex gap-3 text-sm leading-5"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: color[nt.level] }} /><span>{nt.text}</span></li>
          ))}
        </ul>
      </div>

      <div className="border-t border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="section-label border-b border-[hsl(var(--card-border))] pb-2">Safety-lens inputs</div>
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-5">
          {inputs.map((fd) => (
            <label key={fd.key} className="block min-w-0">
              <span className="field-label">{fd.label}</span>
              <span className="relative block">
                <input id={`safety-${fd.key}`} className="field-input pr-10" type="number" step="any" inputMode="decimal" value={form[fd.key]} onChange={(e) => setForm((p) => ({ ...p, [fd.key]: e.target.value }))} aria-label={fd.label} />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.suffix}</span>
              </span>
              <span className="mt-1 block font-data text-[10px] text-[hsl(var(--muted-foreground))]">{fd.hint}</span>
            </label>
          ))}
        </div>
        <p className="mt-4 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">Enter the company's figures. Price, shares, growth and the Treasury yield come from sections 01 and 07.</p>
        <button type="button" onClick={() => setForm(safetyDefaults(Math.round(base.debtB * 100) / 100))} className="mt-3 font-data text-[10px] uppercase tracking-wider text-[hsl(var(--accent))]">Reset inputs</button>
      </div>
    </div>
  );
}
