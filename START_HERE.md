# Hidden Decimal — start here (release R21, model 2026.10.22-r21)

A stock valuation workspace: one cash-flow model per company, the cross-checks an institutional analyst would show
next to it, a market scanner, and a forward test that records every call before its outcome is known.

## Run

Node.js 24 and pnpm. From this folder:

```sh
pnpm install
pnpm --filter @workspace/db push           # creates the forward-test tables (needs the Replit database)
pnpm -C artifacts/stock-valuation-dashboard test
pnpm -C artifacts/api-server test
pnpm run build:valuation && pnpm run start:valuation
```

Set `SEC_USER_AGENT` (your name and email) before fetching filings. Set `FMP_API_KEY` for analyst consensus (your
Financial Modeling Prep plan must include analyst estimates; check with `/api/estimates?symbols=AAPL`). Earlier release
notes, audits and validation logs are in `docs/history/`.

The method, data sources, limitations, validation and change-control rules are in `docs/METHODOLOGY.md`.

## What changed in R21

1. **Alphabet no longer goes blank after its next 10-Q.**
   - Filing-specific checks now live in a register (`artifacts/api-server/src/lib/stock-valuation/adjustments.ts`),
     each with its source filing and a review date, and apply the same way to every company:
     - verified on the balance sheet checked;
     - carried forward with a warning (data grade B at best) to later balance sheets up to the review date, while
       every item the check relied on is still reported (all of an entry applies, or none of it);
     - withheld otherwise, for example if the convertible preferred is no longer reported or has converted.
   - If part of the convertible preferred converts early, the conversion shares shrink with its carrying amount, and
     preferred stock counted as conversion shares is never also subtracted as a claim.
   - Alphabet's check (long-term investment breakdown and convertible preferred terms, 10-Q of 30 June 2026) carries
     forward to balance sheets up to 30 June 2027. The page says it was carried forward and when to re-check it.
   - To re-check: read the new filing's investments and preferred-stock notes, then update the entry's balance-sheet
     date, source and review date.
   - This is a new model version (2026.10.22-r21) and scanner revision 36 under the change-control rule. **Re-run the
     large-cap scan before the demo**: scans saved under earlier versions are recomputed, not mixed, so the Scanner tab
     starts empty.
   - Today's values and calls should match r19's, since no company has a balance sheet after the one checked. One
     possible exception: if Alphabet's filing also reports the convertible preferred under the general preferred-stock
     line, r19 subtracted it on top of counting its conversion shares and r21 does not. That could not be checked from
     here, so compare GOOG's value with r19's once deployed.
2. **Point-in-time backtest universe (free SEC data).** On the Backtest tab, under Companies, choose **Large caps as
   of each start date**. The start-date choices and the hold-out warning are unchanged (development dates 2015 to 2019
   by default).
   - Each start date takes a fixed random sample of the companies whose last reported public float, measured 10 to 24
     months before that date, was over $10bn, from SEC data. Companies are identified by SEC registrant number, so
     reused tickers cannot mix them up.
   - Companies that later failed or were taken over are included. Free price data cannot price them, so they are
     counted and classified from their SEC filings (bankruptcy; acquired or merged; other) instead of being silently
     dropped. Companies that had already left before the start date are left out. For companies still listed, the
     filings are checked for a bankruptcy within five years.
   - The results add a **Survivorship check**: how much of each sample is no longer listed and why. It also gives a
     worst case: the Buys' result, averaged as in the scorecard, if every sampled company that went bankrupt within
     the holding period without a finished result had been a Buy and lost everything, against the S&P 500 from its
     own start date.
   - This measures the gap rather than filling it. Filling it needs a paid price source with delisted companies.

## What changed in R20

Ideas from two books, added so that **no value and no call changes**. The model version stays 2026.10.22-r19, so the
forward-test clock does not restart. Everything here is either shown on the page or recorded with each forward-test
call and reported beside the verdict, never part of the pass rule.

From Ernest Chan, *Algorithmic Trading* (Wiley, 2013):

1. **Random-picks test.** Every month, 10,000 random lists of the same size as the Buys are drawn from the same
   scan. The result is the share that did at least as well as the Buys. This answers "would random picks from the
   same stocks have done as well?" without assuming returns follow a bell curve. Over many months, the pooled version
   keeps the fact that the same stocks stay Buys for months. Without that, overlapping months would look like
   independent evidence: false positives 18% to 36% instead of about 5% in simulations.
2. **A simple model to beat.** A two-factor ranking (cheap on operating profit ÷ enterprise value, high return on
   capital, in the manner of Greenblatt's "magic formula") makes as many picks as the Buys that have both figures.
   Those picks are compared with those Buys. If the cash-flow model cannot beat it, its complexity is not paying off.
3. **Value-trap data.** Each call records the stock's 12-month total return and the price reaction to its latest
   earnings release (8-K Item 2.02, relative to the S&P 500, in standard deviations). These are fetched for today's
   valuations only, after every price the valuation uses. After a year the test reports
   whether Buys that were still falling, or had just had bad news, did worse than the other Buys.
4. **Portfolio statistics.** Information ratio of the Buy list against the S&P 500, the longest run of months
   behind it, and the worst month.

From Karen Berman and Joe Knight, *Financial Intelligence* (revised edition, HBR Press, 2013):

5. **Earnings-quality panel.** Five checks where judgment can flatter profit:
   - profit not arriving as cash;
   - receivables, inventory or payables rising sharply in days of the sales or costs they support;
   - depreciation falling as a share of property, which happens when assumed asset lives get longer.
   It also shows days sales outstanding, days in inventory, days payable and the cash conversion cycle by year. Flags
   are recorded with each call, so the forward test shows whether flagged Buys do worse.

Most of the rest of both books is already in the model or does not apply. Already covered: free cash flow, interest
coverage, return on capital against its cost (economic value added), and recurring "one-time" charges. Not applicable:
pairs trading, futures, intraday trading and leverage sizing. The new tests are defined in
docs/FORWARD_TEST_PROTOCOL.md (dated note of 22 October 2026), fixed before any result exists.

## What changed in R19

Four changes that came out of reviewing an Alphabet report. Each is a rule for every company, reading the company's
own filings; none names a company. All change values, so this is a new model version.

1. **Long-run return on capital from the record.**
   - **Before:** the stable return after the forecast was set to the cost of capital, so a company that had earned 30%
     on capital for a decade was valued as if it would earn no excess return at all.
   - **Now:** half of the company's median excess return over the last ten years (at least three years) persists,
     at most 10 points, never above its average return or the return the forecast earns on new capital.
   - A record at or below the cost of capital gives no premium. No subjective factor score is used; the stable-return
     input remains editable, and a blank input uses the filing-based estimate or cost of capital when history is short.
   - On the test filings (at a 9% cost of capital): Apple gets the most allowed, 10 points, before the caps; Exxon,
     whose ten-year median is close to its cost of capital, about half a point; Bed Bath & Beyond and Realty Income
     none.
2. **Capital needs move toward the company's median.**
   - R18 measured sales-to-capital on the latest three years only, so a company in the middle of a heavy investment
     period (Alphabet's data-centre build) was assumed to need that much capital per dollar of revenue for the whole
     forecast.
   - The forecast now starts at the latest three years and moves, by the final year, to the median of the company's
     rolling three-year figures (up to eight years of filings, at least four windows).
   - The same rule pulls a company with a few unusually light years the other way, toward a heavier median.
3. **Bear case floor.** The bear case cut the stable return by 4 points, which for a company earning its cost of
   capital meant destroying value on every dollar reinvested, for ever. When the base case earns at least the cost of
   capital, the bear case's return now stops at the base case's cost of capital. (The bear case also adds half a point
   to the cost of capital, so it still earns half a point less than its own.) The weighted scenario value rises a
   little for those companies. A return typed in below the cost of capital keeps the 4-point cut.
4. **Peers when no description matches.** When no company's business description passes the match test, up to five
   companies in the same three-digit industry group with some overlap are shown, marked "weak match", for reference
   only: they set no input (beta, margins, exit multiple), median or trading multiple. Pick peers by hand to use
   them.

Also fixed after the independent review: the acquisitions check reads the last three fiscal years (the longer history
had made it quote old deals), and the reinvestment summary and the simulation use the operating-side windows when
those set sales-to-capital.

`docs/METHODOLOGY.md` (section 6) now lists the company-specific code: data handling for five companies, and one
older valuation-model choice by company name (Kodiak Gas Services). One item matters for an Alphabet demo: its investment and convertible-preferred check is tied to the 30 June
2026 balance sheet. When Alphabet files its next 10-Q, GOOG shows no value until that check is repeated against the
new filing.

## What changed in R18

The things a professional would question first. All change values or ratings, so this is a new model version.

1. **Calibration.**
   - **Risk premium:** the equity risk premium is now the market-implied premium Damodaran publishes, dated and
     sourced: 4.20% on 1 October 2026. It is read from his site daily. Past dates use the figure public at the time.
     The old 4.23% default was his 1 January 2026 figure, so values move little from this alone.
   - **Long-run growth:** now equals the 10-year Treasury yield. It used to be capped at 2.5%, but the market-implied
     premium is solved with growth equal to the Treasury rate, so the old cap valued companies below the market's
     own assumptions.
   - **Reinvestment:** sales-to-capital now comes from capital spending, depreciation, acquisitions and working
     capital, not from book capital. Buybacks had made growth look capital-hungry: Apple was 0.54×, now 10×.
   - **New check:** the Scanner shows the risk premium each company's price implies for its forecast against the
     market's. That tells you whether the forecasts are more cautious than the market. It is reported, never used to
     tune.
2. **Exit multiple on operating profit.** The cross-check's exit multiple is entered and proposed as EV / EBIT, the
   median of profitable peers. Previously it was EV / revenue.
3. **Analyst layout.** The statements show the last three reported years (A) beside the forecast (E), with
   depreciation, capital spending and acquisitions, working capital, and drivers as % of revenue. They reconcile
   with the value.
4. **Price target and rating.**
   - Every value comes with a 12-month price target (value rolled forward at the cost of equity, less dividends) and
     an expected total return.
   - Ratings are relative to the latest completed scan, ranked on expected return above each company's own cost of
     equity (risk-adjusted): Buy = top 30% that pass the quality and data checks, Sell = bottom 15%, the rest Hold.
   - Without a scan of at least 20 rated companies, or for past dates, the old absolute rule applies and says so.
   - The forward test records ratings relative to the scan being recorded.
5. **Documentation.** `docs/METHODOLOGY.md` covers the method, sources, calibration, limits, validation and change
   control, including a freeze while the forward test runs.

## What changed in R17

Five additions that close the main gaps with an institutional single-stock model. Items 1 and 3 change values and
calls; items 2 and 4 are display; item 5 adds a second forward-test track.

1. **Forecasts for years 1–3.** In order of priority: your own forecast (from guidance or research, entered on the
   *Next three years* panel, saved per company in this browser), else analyst consensus revenue (Financial Modeling Prep,
   at least two analysts for each year used, consecutive fiscal years, growth between −80% and +200%), else the
   company's record as before. A saved forecast applies to the fiscal years after the annual report it was made after;
   when the company reports a newer year it stops being used until you update it. The revenue-multiple cross-check and
   scenarios use the same years 1–3 as the cash-flow model. After year 3, growth fades in a straight line to the long-run rate. Consensus margins are shown but not
   used by default (they are often adjusted, non-GAAP figures); you can copy them into your forecast. Past-date
   valuations and backtests never use consensus or your forecasts. The source is recorded with every forward-test call.
   Scanning the Large cap band calls the consensus source once per company, which needs a paid FMP plan; during an
   outage or a rate limit, requests pause and those companies use History. The Forward test tab shows how many
   calls used each source before you record.
2. **Financial statements.** An income statement, cash-flow statement and balance sheet built from the same forecast
   (read-only; inside the cash-flow panel). They reconcile with the value, and model EPS is shown next to consensus EPS.
3. **Cleaner data.** Restructuring charges are treated as one-offs, like impairments, when normalising margins (in a
   year with both, only the larger is added back, since restructuring charges often include write-downs).
   Unfunded pension and retiree-health obligations (after tax at 21%) are subtracted as a claim, like debt.
4. **Peers.** Peers you pick are saved per company and used whenever it is valued today, scans included (not for past
   dates). The peer table and the football field add forward multiples: enterprise value over next-twelve-month
   consensus EBIT and revenue, blended from the two nearest fiscal years, for the company and its peers alike.
5. **Analyst review.** For a company whose latest recorded scan call is a Buy, an *Analyst review* panel asks for a
   thesis, what the price implies, the key risk, and confirmation that you read the filings and the data warnings;
   then you confirm or reject the Buy. Each review is recorded permanently in the forward-test ledger (one per recorded
   call, at most one per company per month) and scored a year later like any call, as its own track, so the record shows whether your reviews beat
   the model. Reviews are only for recorded Buys, so editing inputs on the page cannot create something to review.

Database: run `pnpm --filter @workspace/db push` again only if the tables do not exist yet; R17 adds no columns.

## What changed in R16

**Smaller.** Application code is about 18% shorter (16.5k lines, was 20.0k, not counting generated code and UI-kit
components), and 40-odd release files have moved from the top folder to `docs/history/`. Removed: the separate Python
research engine, the portfolio optimizer, the staged-project tool, the financial modeling workbench (linked statements
and reverse valuation), unused "compatibility" functions, news sentiment, the mockup sandbox, and the old stand-alone
app (`server.mjs`, `engine.mjs`, `main.py`). The page, the scanner and the backtest already share one code path (the
scanner and backtest drive the same page), so there is one model. A company whose forecast needs outside money gets
"Financing review required" and no call, as before; there is no longer a manual schedule to override that.

Kept: the "Range of outcomes" chart (10,000 runs of the cash-flow model). Its "runs above price" figure is now
labelled as not a probability, because the input spreads are assumptions, not measured forecast errors.

**Closer to institutional practice** (display additions do not change values or calls; mid-year timing does):

| Practice | Before | R16 |
|---|---|---|
| Cash-flow timing | End of year | Mid-year convention by default (selectable); about +4–5% on most values |
| Sensitivity table | Growth × return on capital; one WACC row | Adds the standard WACC × perpetual-growth grid |
| Trading comparables | Peer EV/revenue only, as a range | Peer EV/EBIT and EV/revenue turned into value per share |
| Summary | Separate panels | "Football field": every method's range against the price |
| Equity risk premium | Fixed default | Still a default, now labelled; the Scanner shows median value ÷ price across the market so you can see if the model is set more cautiously than the market |

Not added in R16: analyst consensus forecasts (added in R17, from Financial Modeling Prep), and anything that would
tune the model to today's prices.

**Evidence.** New *Forward test* tab and API (`/api/ledger/...`): record each month's complete scan, score every call
a year later against SPY, never drop failed companies. Rules are fixed in `docs/FORWARD_TEST_PROTOCOL.md`. Start
recording now and do not change the model while the test runs; a first verdict needs about two years.

## Version stamps

Model 2026.10.22-r18, scanner revision 34. Saved scans and backtest rows from earlier versions are recomputed.
Calls recorded under earlier versions, if any, stay in the ledger and are scored as their own version.
Reports made before R16 used end-of-year discounting; their regression tests pin `discounting: 'end-year'`.
