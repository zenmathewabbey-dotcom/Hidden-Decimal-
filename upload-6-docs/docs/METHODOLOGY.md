# Hidden Decimal — model methodology and governance

Model 2026.10.22-r21. This document describes what the model does, where every input comes from, what it does not do,
how it is tested, and how it may change. It is written for a reviewer who has not seen the code.

## 1. Purpose and scope

- **Purpose:** an intrinsic value, a 12-month price target and a Buy / Hold / Sell rating for U.S.-listed companies
  that file with the SEC, applied the same way to one company or to every company in a market scan.
- **Decision role:** research support. The rating is a screen to be reviewed by an analyst (section 7), not an
  order to trade.
- **Out of scope:** non-SEC filers, companies whose share data cannot be reconciled (no value is shown), and
  intraday or event-driven trading.

## 2. Valuation method

**Operating companies: free cash flow to the firm (FCFF), discounted at the weighted average cost of capital.**

1. **Forecast horizon:** 5 years for mature companies, 7 for growing ones, 10 for companies not yet profitable.
2. **Revenue:**
   - Years 1–3 come from the analyst's own forecast if one is saved, else from analyst consensus revenue (at least
     two analysts for each year), else from the company's own record.
   - Growth then fades in a straight line to stable growth.
3. **Operating margin:** moves from today's margin to a target set from the company's sustainable record (one-off
   impairments and restructuring excluded) or from profitable peers, over the forecast.
4. **Reinvestment:**
   - Revenue added ÷ sales-to-capital. Sales-to-capital is measured from the filings on the operating side: capital
     spending less depreciation and amortization, plus acquisitions, plus the change in non-cash working capital,
     against revenue added over the last three fiscal years (bounded 0.2× to 10×).
   - The forecast starts at the latest three-year figure and moves in a straight line, by the final year, to the
     median of the company's rolling three-year figures (up to eight years of filings, at least four windows). One
     heavy or light investment period therefore does not set the whole forecast.
   - Book invested capital is used only when operating figures are missing or revenue did not grow over the three
     years, because buybacks and cash balances distort it.
   - Maintenance spending above depreciation is a further cash cost.
5. **Cost of capital:**
   - CAPM cost of equity on the Treasury yield curve: each forecast year's cash flow is discounted at that year's
     rate.
   - Beta is the peer median (adjusted), or the company's own, drifting to 1 in the stable period.
   - Market-value weights. After-tax cost of debt.
6. **Equity risk premium:** the market-implied premium for the S&P 500 published by Aswath Damodaran (NYU Stern),
   as of the valuation date.
   - Today's figure is read from his site daily; past dates use the figure that was public then (start-of-year
     values, a 7-day publication allowance).
   - Current value 4.20% (1 October 2026).
7. **Terminal value:** Gordon growth on the year after the forecast, with reinvestment = stable growth ÷ stable
   return on capital.
   - **Stable growth equals the 10-year Treasury yield.** That is the assumption the market-implied premium is
     solved with; pairing the premium with lower growth would value every company below the market's own
     assumptions.
    - **Stable return on capital** uses the company's filing record: half of its median excess return on invested
      capital over the last ten years (at least three years) is assumed to persist after the forecast, at most 10
      points. A record at or below the cost of capital gives no premium. No subjective factor score is used.
    - The stable return is never above the company's average return on capital or the return the forecast earns on new
      capital. If there is not enough filing history, the blank input defaults to the cost of capital; the input remains
      editable.
   - An optional blend with a sector EV/EBITDA exit multiple is off by default.
8. **Conventions and bridge:**
   - Mid-year discounting.
   - Equity value = enterprise value + cash − debt − other claims: minority interests, preferred stock, liability
     warrants, and after-tax unfunded pension and retiree-health obligations.
   - A forecast that needs outside money gets no rating ("Financing review required"); the statements show the
     funding at the stated equity/debt split.

**Dedicated models:** these do not tie growth to reinvestment, so they keep a conservative long-run growth (at most
2.5%, below the risk-free rate) rather than the risk-free rate.
- Banks and insurers: residual income (return on equity against cost of equity).
- REITs: AFFO.
- Resource companies: reserve life.
- Pre-revenue drug developers: probability-weighted pipeline.

**Cross-checks:** display only, with one exception. When the cash-flow model fails its own reliability checks, the
value is a stated blend with the exit-multiple method. A company whose value rests on that blend alone (no positive
cash-flow value) cannot be rated Buy. The cross-checks are:
- An exit multiple of operating profit (EV / EBIT, peer median of profitable peers).
- Peer trading multiples, trailing and next-twelve-month consensus.
- A football field of every method's range.
- Bear, base and bull scenarios. The bear case cuts the return after the forecast by up to 4 points and raises the
  cost of capital by half a point. When the base case earns at least its cost of capital, the bear case's return
  does not go below the base case's cost of capital, so it loses the excess return without assuming that growth
  destroys much value for ever.
- A 10,000-run simulation of the main inputs.
- A WACC × growth grid.
- Read-only income statement, cash flow and balance sheet with the last three reported years beside the forecast,
  reconciled to the value.

**Earnings-quality checks** (R20, shown and recorded, never part of a value or a call). From Karen Berman and Joe
Knight, *Financial Intelligence* (revised edition, Harvard Business Review Press, 2013): profit is an estimate, so
look where judgment can flatter it. Five checks on the last reported years:
- operating cash flow below 80% of net income over three years (profit not arriving as cash);
- days sales outstanding up more than 15% in a year (the book names revenue recognition as the most common source of
  accounting fraud);
- days in inventory (of cost of sales) up more than 15%;
- days payable up more than 15% (paying suppliers later lifts cash flow for now);
- depreciation as a share of average property in service (less construction in progress and land when tagged) down
  more than 20% against the two years before (longer assumed asset lives raise profit).
Balances must be at least 5% of revenue (property 10%) to count. Each item uses one XBRL tag for every year. The
thresholds are this app's, fixed before any result. Companies valued with a dedicated model (banks and insurers,
REITs, resource companies, drug pipelines) are not checked. "One-time" charges that recur are already treated as a
cost.

## 3. Price target and rating

- **12-month price target** = intrinsic value × (1 + cost of equity) − dividend expected over the year (the latest
  fiscal year's dividend per share; none if the company has stopped paying).
- **Expected total return** = (target + dividend) ÷ price − 1. **Excess return** = expected total return − the
  company's cost of equity (risk-adjusted: a stock priced at its value has zero excess return whatever its beta).
- **Rating relative to a coverage universe:** the latest complete scan (Large cap first; never during a scan or for a
  past date). The rating ranks the company's excess return against the other rated companies in that scan:
  - **Buy:** top 30%, and passes the quality and data gates: verified data (grade A or B), a positive cash-flow
    value, at least three years of margins, quality checks passed, no deterioration, no pending corporate action.
    Within a scan the quotas are exact (ties broken by ticker).
  - **Sell:** bottom 15%.
  - **Hold:** the rest.
  - **No call:** no supported value, invalid inputs or unverified data.
- **Without a coverage universe** (fewer than 20 rated companies, or a past-date valuation), the absolute rule
  applies and is stated: Buy below 80% of value with the same gates; Sell above 1.5× the strong case, or above it
  while deteriorating.

## 4. Data

| Input | Source | Refresh |
|---|---|---|
| Financial statements | SEC XBRL company facts (10-K, 10-Q), filed values only, as of the filing date for past valuations | Cached 6 hours (peers' facts up to 7 days) |
| Prices | Yahoo Finance chart API (unofficial); FMP as fallback | Each lookup |
| Risk-free curve | U.S. Treasury daily par yield curve, bootstrapped to spot rates | Daily |
| Equity risk premium | Damodaran, monthly implied premium (current); annual table (history) | Daily check |
| Consensus estimates | Financial Modeling Prep, annual analyst estimates | 12 hours; never for past dates |
| Backtest universe (point in time) | SEC XBRL frames: public float on 10-K covers, used once at least 300 days old; SEC filing index (why companies left; bankruptcies of companies still listed) | Daily |
| Earnings releases (recorded only) | SEC filing index: 8-K filings reporting results (Item 2.02), by filing date | Daily |
| Peers | SEC industry codes and neighbouring codes, ranked by business-description similarity; or analyst-chosen. When no company's description passes the match test, up to five companies in the same three-digit industry group with some overlap (9% or more) are shown as weak matches, for reference only: they set no input, median or multiple | Each lookup |

- **Data grades:** every valuation carries one, from A to D. It comes from checks on market value against revenue
  (share scale), length of operating and margin history, debt consistency, the accounting bridge, currency, and the
  timing of the filing and the quote. Grade D shows no value.
- **Sourcing:** each proposed input states its source and basis on screen.

## 5. Calibration

- **What is measured:** a reverse valuation solves, for each company, the equity risk premium at which the forecast
  equals today's price.
- **What the Scanner reports:** the median of that implied premium against the market-implied premium the model
  uses. Close to it: forecasts in line with what the market prices in. Below it: forecasts more cautious than the
  market. Above it: more generous.
- **What happens next:** the diagnostic is reported, not used to tune inputs. Tuning a model to today's prices would
  remove the very gaps it exists to find.
- **Most conservative remaining choice:** only half of a company's record of excess returns is assumed to persist
  after the forecast, unless an analyst scores a competitive advantage (section 2, step 7).

## 6. Limitations

- **Same rules for every company.** Every valuation rule reads the company's own filings. None takes a ticker; one
  older rule takes a company name (Kodiak, below). Rules that differ by industry (banks, REITs, cyclicals) use the
  SEC industry code. The rest of the company-specific code is data handling, where the standard filing data cannot
  be used as it stands:
  - Filing checks register (`adjustments.ts`). When an item cannot be read from the standard data, an analyst's
    check against a filing is recorded with its source and a review date, and applied the same way for every
    company: verified on the balance sheet checked, carried forward with a warning (grade B at best) to later balance
    sheets up to the review date while every item the check relied on is still reported, and withheld (grade D)
    otherwise. An entry applies as a whole or not at all: a later balance sheet that reports the investments but no
    longer the convertible preferred (or reports it at zero, or larger than when checked) is withheld rather than
    valued with half the check. Conversion shares are scaled by the convertible's carrying amount against the one
    checked, and preferred stock counted as conversion shares is not also subtracted as a claim. One entry today:
    Alphabet's long-term investment breakdown and the conversion terms of its mandatory convertible preferred stock,
    checked against the 30 June 2026 10-Q, carried forward to balance sheets up to 30 June 2027. Any other company
    whose broad long-term investments tag has not been checked has its value withheld.
  - Berkshire Hathaway: class A and B share counts, read from the filing because the standard data leaves them out.
  - Kodiak Gas Services: valued as an industrial company, although its industry code (4922, gas transmission) would
    send it to the utility model, because it sells contracted compression services. This is the one valuation-model
    choice made by company name.
  - CoreWeave: recourse and non-recourse debt read from its filing, with a warning when the split is unavailable.
  - Bed Bath & Beyond and SVB Financial: past-date valuations are withheld, because their old tickers now point to
    other records.
- **Single source per item:** no vendor-normalised data (FactSet, Bloomberg, Capital IQ).
  - Adjustments for one-offs, pensions and stock pay are rule-based.
  - Unusual items are flagged, not corrected.
- **Price source:** Yahoo Finance is unofficial and can be unavailable.
- **Consensus:** depends on the FMP plan. Consensus EBIT is often adjusted (non-GAAP), so it is shown but not used
  for margins.
- **Statements:** the forecast statements are derived from the cash-flow forecast, not a fully linked
  three-statement model.
- **Coverage:** foreign filers and companies with unreconciled share data get no value.
- **Historical backtest:** two ways to choose companies.
  - *Large caps as of each start date* (R21) samples the companies in the band on each start date from SEC
    public-float data (the last float figure measured 300 to 730 days before the date), so companies that later failed
    or were taken over are in the sample. Free price data has no prices for companies no longer listed.
    - They are counted and classified from their SEC filings after the date: bankruptcy (8-K Item 1.03); acquired or
      merged (8-K Item 5.01, or 2.01 with 3.01, or a merger proxy or tender-offer response confirmed within a year by
      one of those or a delisting or deregistration form); other.
    - Companies whose filings show they had already left before the date (a bankruptcy, change in control, or
      delisting or deregistration between the float date and the start date, with no periodic report after it), or
      had stopped filing 10-Ks and 10-Qs more than 200 days before it, are left out. A company still filing 10-Qs in
      Chapter 11 on the date stays in and counts as a bankruptcy. A filing index that does not reach back far enough
      is not taken as proof that a company stopped reporting.
    - Companies still listed are matched to today's common-share ticker (never a preferred, warrant or unit ticker)
      and checked for a bankruptcy filing within five years of the date.
    - A worst case is reported: the Buys' result, averaged by start date as in the scorecard, if every sampled company
      that went bankrupt within the holding period without a finished result had been a Buy that lost everything
      (−100% a year), set against the S&P 500 from its own start date.
    - The gap is measured, not filled; a paid source with delisted prices would fill it. The frames hold the latest
      filed figure for each period, so a later amended 10-K can replace the original float figure; this is ignored.
    - The SEC company list is fetched once per date when the run starts and stored with that run only.
  - *Your list* uses companies that exist today, so it overstates results.
  - Either way the backtest is in-sample (the model was built on these years) and is not evidence of skill; the
    forward test is.

## 7. Validation and evidence

- **Tests:** more than 350 automated tests run on every change. They cover:
  - the valuation identities (cash flows reconcile, statements balance);
  - each data adjustment against real filings (Apple, Exxon, JPMorgan, Realty Income and failed companies);
  - the rating rules;
  - the forward-test ledger, including database guards verified on PostgreSQL 16.
- **Independent review:** every release is reviewed by an independent reviewer before it ships. Findings and fixes
  are recorded in the release notes (`START_HERE.md`, `docs/history/`).
- **Forward test** (`docs/FORWARD_TEST_PROTOCOL.md`):
  - Every call from a monthly Large cap scan is recorded before its outcome exists, in an append-only, hash-chained
    ledger.
  - Calls are scored after 12 months against SPY, with a pre-registered pass rule.
  - Analyst reviews of Buys are recorded and scored as a separate track.
  - This is the only evidence of stock-picking skill the model can produce. It needs at least 12 matured months.
- **Secondary tests** (R20, reported beside the verdict, never part of the pass rule; definitions in the protocol):
  - *Random picks:* how often random lists of the same size from the same scan did at least as well as the Buys
    (10,000 lists per month; pooled over months with the persistence of the Buys kept, so overlapping months are not
    counted as independent evidence). Following Ernest Chan, *Algorithmic Trading* (Wiley, 2013), ch. 1: test a
    result against randomized trades of the same number, not only against a normal distribution.
  - *A simple model to beat:* a two-factor ranking (operating profit ÷ enterprise value, return on capital), in the
    manner of Greenblatt's "magic formula", with as many picks as the Buys that have both figures, compared with
    those Buys. If the cash-flow model cannot beat it, its complexity is not adding anything (Chan, ch. 1, on simple,
    linear models and data-snooping).
  - *Portfolio statistics:* information ratio of the Buy list against the S&P 500, the longest run of months behind it,
    and the worst month.
  - *Splits:* Buys with the weakest 12-month total return, Buys just after a bad earnings reaction, and Buys with
    earnings-quality flags, each against the other Buys. Chan finds that buy-low strategies are more consistent with a
    momentum filter and that drops on news revert less (ch. 4, ch. 7); his evidence is short-term trading, so here it is
    measured, not applied.

## 8. Change control

- **Versions:** every change that can move a value or a rating gets a new model version (`MODEL_VERSION`) and scanner
  revision. Saved scans and backtests from older versions are recomputed, not mixed.
- **Freeze:**
  - While a forward test is running, the model is frozen.
  - Changes are batched into a release at most once a quarter, except data-integrity fixes, which ship as a new
    version with a dated note in the protocol.
  - A new version is scored on its own from its first recording; earlier versions keep being scored.
- **Release checklist:**
  1. Tests pass and the type check is clean.
  2. Independent review, with findings fixed or documented.
  3. Release notes say what changed and why, with expected effect on values.
  4. Version stamps are bumped.
  5. A patch against the previous release is kept.
- **Analyst inputs** (saved forecasts and peer lists) are part of the call. Every recorded call stores their source,
  so results can be split by source.
