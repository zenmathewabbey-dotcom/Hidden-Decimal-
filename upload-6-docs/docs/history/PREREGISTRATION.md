# Pre-registered test, fixed 12 October 2026

Written before any result for start dates from 2020 onward was looked at. Do not edit after those results are seen;
add a dated note at the end instead.

## Data already seen (development)
- Backtest of 40 companies, start dates 2015-10-11, 2016-10-11, 2017-10-11, 2018-10-11, 2019-10-11 (199 valuations), 3-year holding period, against the S&P 500 (SPY).
- What it showed:
  - The value ÷ price ranking pointed the wrong way (rank correlation −0.10; cheaper did better on 1 of 5 dates).
  - Among the cheapest 40%, stocks passing the debt check (+12.3 pts a year) and the free-cash-flow check (+12.1 pts) beat those failing it.
  - Failing the margin check did not hurt (all stocks: −5.0 pts for passing).
  - Companies deteriorating at the start beat their margin forecast by 4.9 pts.

## Data not yet seen (the test)
- The same run's start dates from 2020-10-11 onward. With a 3-year holding period, the 2020–2023 start dates have full results.
- Same companies, so this tests later periods, not new companies.

## Rules under test (in `backtest-panel.tsx`, `ruleCall`)
- **Version 4, cheap plus strong balance sheet:**
  - Buy = cheapest 40% by value ÷ price AND passes both the debt and the free-cash-flow checks.
  - Sell = dearest 40%. Hold = everything else.
- **Quality only (control):** Buy = passes both checks; Sell = fails either. No valuation.

## Hypotheses and pass mark (3-year holding period, S&P 500 benchmark, later dates only)
1. Version 4 buy minus sell is positive on average and on at least 3 of the 4 full start dates.
2. Version 4 beats quality only. If not, the valuation adds nothing to the two checks.
3. Recorded for information: the current value ÷ price ranking (rank correlation) and versions 1–3.

With four start dates the luck statistics are weak, so a pass is directional evidence, not proof. A fail is final for these two rules: they are not adjusted and retested on the same dates.

## Not allowed
- Changing either rule, the checks' thresholds, the benchmark or the holding period after seeing the later dates.
- Trying more variants on the later dates and reporting the best one.

## Known limits
- 40 well-known companies chosen today (survivorship).
- The rules were chosen from the same companies' earlier years.
- The checks apply to operating companies only (banks, insurers and REITs never pass both).

## Note added 16 October 2026: version 5 decision rule

Recorded before version 5 has been run on any date. The version 4 rule and its test above are unchanged.

Why it changed (development dates 2015–2018 only): the old rule made 0 Buy calls in 160 valuations, because the 33%
margin of safety put the buy level at about the bear case and low confidence then turned any Buy into a Hold. Sell
calls fell on durable compounders that went on to beat the S&P 500 (MSFT, NEE). Values far from the price (GE at
1/17 of it, Ford at 19×) were data errors, not signals.

Rule under test (`at-a-glance.tsx` `modelCall`, `quality.ts` `decisionCall`):
- **No call:** value over 3× or under ⅓ of the price (data gate), data grade D, or required cash-flow inputs missing.
- **Buy:** price at or below 80% of base value (20% margin of safety), data grade A or B, and the quality check passes
  and is not deteriorating. Low confidence is shown on the Buy; it no longer turns it into a Hold.
- **Sell:** price more than 1.5× the bull-case value with grade A or B data, or above the bull case while the business
  is deteriorating.
- **Hold:** everything else.

Data fix made at the same time: when a company files no operating-income line (for example Exxon Mobil, Johnson &
Johnson, Disney), operating income is estimated from pre-tax income + interest expense − equity-affiliate income −
interest income; and a loaded company with no margin in its filings gets a missing input, not the 40% demo margin.

Hypotheses (3-year holding period, S&P 500 benchmark, start dates from 2020-10-11 onward only):
1. Version 5 Buy minus Sell is positive on average and on at least 3 of the 4 full start dates.
2. Version 5 Buys beat the S&P 500 on average and on at least 60% of start dates (scorecard test 1).

Not allowed: changing the 20% margin of safety, the 3× data gate or the 1.5× sell level after seeing those dates.

## Note added 16 October 2026 (later the same day): version 5.2 forecast changes

Still before version 5 has been run on any date, so version 5.2 replaces it as the model under the test above
(same decision rule, same hypotheses, same hold-out dates). These change the forecasts, not the Buy/Sell thresholds:
- Starting revenue growth is held for 1 year (2 with a wide moat, 0 with none), then fades to stable growth.
  It was held for half the forecast, or all but the last year with a wide moat.
- Cyclical and commodity businesses (now including oil and gas production, mining and refining) start from their
  through-cycle revenue growth: a trend fitted through an unbroken record of at least 6 years, held within −5% to
  10%, used only if revenue fell at least once in that record and never for pre-profit companies. A falling trend
  is not extended from a latest year that dropped more than 20% (floored at 0).
- Margin volatility used to call a business cyclical leaves out a single clear one-off year.

Why (development dates 2015–2018 only): growth-company revenue forecasts missed by 26% against 10% for "no change",
and cyclical ones by 22% against 14%. These reasons are about forecast accuracy, not returns.

## Note added 16 October 2026 (later the same day): version 5.3 data checks

Still before version 5 has been run on any date; version 5.3 is now the model under the test above. Input fixes only:
- Fiscal years that end in the first days of January (52/53-week years) are assigned to the year before, so two
  years no longer share one key and one of them is no longer dropped.
- Debt is cross-checked against interest expense. Reported interest with no debt found, or interest above 25% a
  year of the larger of the debt at the start and end of that year, marks debt as unverified and caps the data grade
  at C (no Buy or Sell). Only interest for a year ending within about 15 months of the balance sheet counts. Lenders,
  insurers and utilities valued on equity, and REITs, are exempt (their value does not use debt).
- Two balance-sheet dates within a week of each other in one fiscal year (a 31 December balance and a 1 January
  opening balance) keep the earlier one, the year-end.

## Note added 16 October 2026 (later the same day): version 5.4 Sell rule

Still before version 5 has been run on any date; version 5.4 is now the model under the test above.
- A company that passes every applicable quality check (at least three, none failing, not deteriorating) is never a
  Sell. Where the rule above would say Sell, it is "Hold, expensive" instead.

Why: on the 2015–2018 development dates the model sold strong businesses that then beat the S&P 500 (MSFT, NEE),
and on 16 October 2026, with public figures, it valued Coca-Cola, Exxon Mobil, Johnson & Johnson and Microsoft at
0.4× to 0.6× their share prices. The model's long-run assumptions are conservative for businesses like these.
Hypothesis 1 (Buy minus Sell) now compares Buys with the remaining Sells, which are weaker businesses only.

## Note added 16 October 2026: version 5.5 quality and valuation separation

Before running the 2020-onward hold-out, version 5.5 removes the 5.4 override that changed a Sell to a Hold solely
because every quality check passed. A quality screen can help reject a cheap value trap; it cannot establish that
any price is reasonable. A durable, high-quality business can still be priced far above its bull-case value.
The existing Sell threshold, data gate, Buy criteria, and hold-out dates are unchanged. Business quality remains
displayed separately. Saved backtest rows and scanner results are versioned afresh so results from the old override
are not mixed with this rule.

## Note added 16 October 2026: version 5.6 sector-model routing

Before rerunning the hold-out, version 5.6 routes reserve-owning resource firms to a finite-life discounted cash-flow
model. It requires user-entered through-cycle distributable cash flow, proved reserve life, annual decline and cost
of equity; it has no perpetual-growth terminal value. Refiners and metal manufacturers are not routed to this model
because they do not own the reserves being valued. Utilities always use the equity-based model; missing ROE inputs
now produce no value rather than a generic enterprise DCF. Utility rate base and approved ROE are not in the current
feed, so historical ROE remains a proxy and the UI states that limitation. Other thresholds and hold-out dates are
unchanged. Saved rows and scans are versioned afresh.

## Note added 16 October 2026: version 5.7 dedicated-model integrity

Before rerunning the hold-out, version 5.7 applies the existing non-controlling-interest and unconsolidated-investment
adjustment to dedicated sector models, matching the main DCF's equity-claim treatment. It also corrects the reserve
model label and marks utility and resource approaches as partial fits where regulator-specific or asset-level inputs
are not available. Buy/Sell thresholds and hold-out dates are unchanged. Backtest rows and scanner results are
versioned afresh.

## Note added 17 October 2026: version 5.8 terminal moat and dilution assumptions

Before any new hold-out evaluation, version 5.8 removes the automatic permanent return-on-capital premium derived
from a moat score. Evidence-only moat scores do not alter valuation inputs; manually assessed scores may extend the
explicit growth period by at most two years, while terminal return on capital converges to WACC. Historical
three-year diluted-share change remains visible but is not extrapolated as a default forward dilution rate; a
neutral 0% assumption is used until current issuance and repurchase information is reviewed. Buy/Sell thresholds
and hold-out dates are unchanged. Backtest rows and scanner caches are versioned afresh. This assumption correction is not based on
hold-out performance.

## Note added 17 October 2026: version 5.13 long-run return, capital efficiency and reserve discount rate

Before any hold-out evaluation (no 2020-onward hold-out result has been exported for any version 5 model), version
5.13 merges a separate review of the same Alphabet report. Input and consistency changes only; not based on returns.
- Long-run return on capital (replaces the 5.8 rule that it always equals the cost of capital): cost of capital plus
  0 to 10 points from the moat score, whether the score comes from the filing record alone or includes factor scores,
  but never above the company's own 5-year average return on capital, never above the return the forecast itself earns
  on new capital (sales-to-capital x margin x (1 - tax)), and never below the cost of capital. The growth-hold rule
  of 5.8 is unchanged: an evidence-only score does not extend the growth period.
- Sales-to-capital: with at least 4 rolling 3-year figures, the forecast starts at the latest figure and moves in a
  straight line to the company's own median by the final year, in either direction.
- Reserve model: the before-financing cash flow is discounted at the cost of capital (WACC), not the cost of equity,
  because net debt is subtracted afterwards.
- Kept from 5.5: business quality does not cancel a Sell. Kept from 5.11: the bear case's long-run return is at most
  the base case's.
- Wording only: no "x% is below x%" when the two round to the same figure; price-implied growth (revenue-multiple
  method) and margin (cash-flow model) are each named; the footnote states the current Sell rule.

Why: the Alphabet report of 16 Oct 2026 used a long-run return equal to the cost of capital although its filings
showed average returns 21 points above it and the forecast itself assumed 17.3% on new capital, and it held
sales-to-capital at 0.65x, the lowest point of its own 0.65x-2.04x range, for all 7 years. The 20% buy level, 3x data
gate, 1.5x Sell level and hold-out dates are unchanged. Backtest rows (storage key v11) and scans (revision 16) restart.

## Note added 17 October 2026: version 5.14 operating invested capital

Before any hold-out evaluation. Input change only; not based on returns.
- Invested capital (used for return on capital, sales-to-capital and its history, and the moat evidence) now counts
  operating capital only: equity + debt - cash - marketable securities (short- and long-term) - stakes in
  unconsolidated companies. These assets are already valued separately in the bridge to share value (with cash, or
  in the other claims), and operating income excludes the income they earn, so counting them as operating capital
  as well was inconsistent. A growing or shrinking securities pile no longer reads as heavy or light reinvestment.
- Lenders and insurers are unchanged: their securities are part of the business.
- Other long-term investments that the bridge does not value separately stay in invested capital, so nothing is
  dropped from both places. Thresholds and hold-out dates are unchanged. Backtest rows (storage key v12) and scans
  (revision 17) restart.

## Note added 17 October 2026: version 5.15 one-page layout

Layout change, plus one input fix it brings with it; not based on returns.
- The valuation page shows all its sections at once; nothing is behind a button.
- Input fix: the moat panel used to run only while the hidden details were open. Since version 5.13 the moat score
  sets the long-run return on capital, so with the details closed (always, in backtests and scans) the model used
  the default score of 69, or the score of the last company whose details were opened. The panel now always runs,
  so every company gets its own score. Thresholds and hold-out dates are unchanged. Backtest rows (storage key v13)
  and scans (revision 18) restart.

## Note added 17 October 2026: version 5.16 yield curve, tag-change guard, range of outcomes, asset-heavy options

Before any hold-out evaluation. Not based on returns. Two changes move values for every company:
- Yield curve: each forecast year's cash flow is discounted at a cost of capital built on that year's Treasury yield
  (the curve on the valuation date, shifted so its 10-year point equals the risk-free input). The terminal value
  still uses the 10-year rate. With no curve (fallback source) the model is unchanged. Effect is small (about 1%
  for Alphabet on an upward-sloping curve).
- Filing-tag guard: a year whose operating margin moves 8+ points (and 4x the company's typical move) from its
  neighbours while the pre-tax rebuild moves less than 40% as much is restated from pre-tax income on the company's
  usual basis; years missing after the line was last reported are filled the same way when the rebuild has tracked
  it closely. Revenue from an older tag is rescaled to the current tag where both report the same year.
Display or options only, with no effect at their defaults:
- Range of outcomes: 10,000 Monte Carlo runs of the cash-flow model; percentiles and the chance of exceeding the
  price are shown and exported (mcP10/mcP50/mcP90/mcProbAbovePrice) but do not change the value or the call.
  Hypothesis for later testing only, on hold-out dates: a higher mcProbAbovePrice goes with higher excess returns.
- Asset-heavy options: economic useful life (blank = as reported), maintenance capex ratio (1 = depreciation),
  share of value from assets pledged to non-recourse debt (blank = all debt subtracted), sector exit-multiple weight
  (0%). These are entered by hand per company and are not used in backtests or scans at their defaults.
Thresholds and hold-out dates are unchanged. Backtest rows (storage key v14) and scans (revision 19) restart.

## Note added 17 October 2026: version 5.17 non-recourse debt, Monte Carlo entry point, universal functions

Before any hold-out evaluation. Not based on returns.
- Non-recourse debt (owner's decision): left out of the bridge from operating value to equity; only recourse debt is
  subtracted, in the cash-flow model, the no-growth value and the sum of the parts. The forecast still includes the
  cash flows of the pledged assets, so the page notes that the value can be too high by up to the non-recourse amount
  when those assets can repay their loans. The "value from pledged assets" input is removed. Non-recourse debt is
  entered by hand (default 0), so backtests and scans are unaffected.
- Monte Carlo: the exit multiple is also varied (log-normal, about ±28%) when it has weight in the terminal value;
  at the default weight of 0% nothing changes. runMonteCarloDCF (bear/base/bull percentiles from given growth,
  margin, exit multiple and WACC) is added for use from code; the page does not use it.
- Universal functions (ValuationInputs, calculateNormalizedFCFF, calculateTerminalValue,
  calculateIntrinsicValuePerShare, runUniversalValuation) added as written by the owner; not used by the page,
  backtests or scans.
Thresholds, hold-out dates, the backtest storage key (v14) and scan revision (19) are unchanged.

## Note added 17 October 2026: version 5.18 sanitizeSecData

sanitizeSecData added to the API's sec.ts as written by the owner. Nothing calls it, so values, calls, backtests and
scans are unchanged (model rule version stays v5.17).

## Note added 17 October 2026: version 5.19 logic audit and one consistency fix

Before any hold-out evaluation. Not based on returns: found by a logic audit on 2,000 made-up companies
(tests/soundness.test.ts), with no market data.
- Fix: the forecast's cap on the long-run return on capital is now measured on start-of-year capital, the way the
  long-run formula (reinvestment = growth / return) and the filings' return on capital measure it: sales-to-capital
  x margin x (1 - tax) x (1 + long-run growth). Before, it left out the (1 + growth), so the cap sat 2-3% (relative)
  too low and a steady-state business was valued slightly differently depending on the forecast length (by a median
  0.03%, up to 12% where the return barely exceeds growth). It only matters when that cap binds; Alphabet's value is
  unchanged.
- calculateDynamicWACC added to the API's market.ts as written by the owner; nothing calls it (the cash-flow model
  already discounts each year at its own yield-curve WACC, and the two agree to 1e-17).
Thresholds and hold-out dates are unchanged. Backtest rows restart (storage key v15) and scans restart (revision 20).

## Note added 17 October 2026: version 5.20 fixes from four company reports (IONQ, VRT, APLD, CBRS)

Before any hold-out evaluation. Not based on returns: each fix corrects an input, a classification or a claim that
was wrong against the company's own filings. Thresholds, the decision rule and hold-out dates are unchanged.
- Trend vs cycle: margins count as cyclical by their spread only when they do not show a lasting trend. A rise (or
  fall) to levels not seen earlier in the record is a trend and uses the existing trend target; a recovery to earlier
  levels, or a record of 5 years or fewer, stays cyclical; industries cyclical by code are unchanged. This also decides
  whether the through-cycle growth rule applies. Loss-makers are no longer tagged cyclical or industrial for swinging
  losses. (Vertiv: the target moves from the 5.6% seven-year median toward today's 18.1%.)
- Debt: borrowings tagged as notes or loans payable, with finance leases, when no long-term-debt total is reported;
  the current portion is not added twice (DebtCurrent already includes short-term borrowings). (Applied Digital:
  $0.06bn found -> $6.4bn.)
- Claims ahead of shareholders: redeemable outside stakes in subsidiaries, preferred stock and net non-current
  derivative liabilities (for example liability-classified warrants) are subtracted; long-term investments are counted
  with cash, less equity-method stakes. Claims count only if reported within about 15 months of the latest balance
  sheet. (IonQ: +$0.84bn investments, -$3.05bn warrants. Applied Digital: -$2.2bn.)
- New listings: with no annual report and fewer than four quarters, revenue is the latest year-to-date figure x
  12/months and the operating margin comes from the same 10-Q; both are labelled, and the data grade stays at C, so
  no Buy or Sell. (Cerebras: no value before.)
- Reports wait for market data before the PDF can be saved; wording fixes (data gate, moat evidence, scenario order).
Backtest rows restart (storage key v16) and scans restart (revision 21).

## Note added 17 October 2026: version 5.21 business type, unsupported values, funding facts, backlog

Before any hold-out evaluation. Not based on returns. Thresholds, the decision rule and hold-out dates are unchanged;
values and calls do not change at the default inputs.
- Business type: a company filed under a software code (7370-7379) that spends at least 75% of revenue on capital
  equipment, or has equipment in service of at least twice revenue, is classified as cloud / data-centre
  infrastructure (CoreWeave is filed under 7372). Code 7373 (computer systems design and integration; IonQ) is no
  longer treated as software, and a coded company is no longer guessed to be biotech or industrial from its
  financials. This changes labels, guidance, the exit-multiple sector shown as a cross-check, and the sector fund used
  as a backtest benchmark for these companies.
- A cash-flow value below zero is shown as "Not supported" (the forecast does not support a positive value), with the
  number kept in the workings; with no supported value the revenue-multiple figure is labelled a market comparison.
- Funding: last year's actual cash burn (operating cash flow less capital spending) and the runway it implies are shown
  beside the forecast's funding scenario, which is labelled a scenario.
- Backlog: contracted revenue not yet delivered (remaining performance obligations) is checked against the forecast's
  revenue; a backlog above the next three years of forecast revenue is flagged. Display only.
Backtest rows restart (storage key v17) and scans restart (revision 22).

## Note added 17 October 2026: version 5.21.1 oilfield-service classification

Before any hold-out evaluation. This corrects a business-type mapping, not a change based on returns; the decision
thresholds and hold-out dates are unchanged.
- SIC 1380–1389 identifies oilfield services, including contract drilling (BORR, SIC 1381), not ownership of the
  reserves being drilled. These companies now use the operating-company cash-flow model, with an oilfield-services
  guide, instead of the finite-life reserve model.
Backtest rows restart (storage key v18) and scans restart (revision 23).
