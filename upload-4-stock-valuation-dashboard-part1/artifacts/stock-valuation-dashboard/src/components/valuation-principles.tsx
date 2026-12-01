const principles: { title: string; body: string }[] = [
  { title: 'Insist on a margin of safety', body: 'Buy only well below your estimate of value, so errors in the estimate do not cost you. The model’s buy level is 20% below its base value (value at least 25% above the price); a bigger discount gives more room for error.' },
  { title: 'Normalize earnings', body: 'Value on several years of average earnings, not the latest year, and measure growth between multi-year averages so one good or bad year does not swing the result.' },
  { title: 'Price is an offer, not a verdict', body: 'The market quotes a new price every day. Use it when it is far below value and ignore it otherwise. Never let the quote set your estimate.' },
  { title: 'Growth has to be paid for', body: 'Expected growth = reinvestment rate × return on capital. A growth assumption with no reinvestment behind it is a hope, not a forecast.' },
  { title: 'Nothing outgrows the economy forever', body: 'Stable growth should not exceed the risk-free rate, and stable reinvestment must equal growth ÷ return on capital.' },
  { title: 'Excess returns drive terminal value', body: 'If return on capital equals the cost of capital, faster growth adds no value. Only a lasting gap between the two does.' },
  { title: 'Express a moat through the numbers', body: "Don't add a premium for brand or competitive advantage. Show it as higher margins, higher return on capital and a longer high-growth period, or you count it twice." },
  { title: 'Use current market inputs', body: 'Use an implied equity risk premium, market-value (not book) weights in WACC, and the same marginal tax rate in operating income and the cost of debt.' },
  { title: 'Clean up the accounting first', body: 'Keep operating-lease rent in expenses and do not also count operating-lease liabilities as debt; finance leases are debt. Capitalize R&D for research-heavy firms before judging margins and returns, and account for employee options in the share count.' },
  { title: 'Discount rate follows risk', body: 'Cost of equity = risk-free rate + beta × market risk premium. Discretionary products, high fixed costs and more debt all raise beta.' },
  { title: 'Value is cash flow, not revenue', body: 'Firm value is the present value of free cash flow, EBIT(1 − T) + depreciation − capex − change in working capital, discounted at WACC.' },
  { title: 'Ranges beat point estimates', body: 'No valuation is precise. Use sensitivity tables, scenarios and, if needed, simulation, and prefer simpler models with fewer inputs.' },
];


export default function ValuationPrinciples() {
  return (
    <div className="grid gap-px bg-[hsl(var(--card-border))] sm:grid-cols-2 xl:grid-cols-3">
      {principles.map((p) => (
        <div key={p.title} className="bg-[hsl(var(--card))] px-5 py-4 sm:px-6">
          <div className="text-sm font-semibold">{p.title}</div>
          <p className="mt-1.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{p.body}</p>
        </div>
      ))}
    </div>
  );
}
