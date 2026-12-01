# Model lab

The model lab fits two adjustments for eligible cash-flow business types from reported revenue and operating margin:

- **Margin factor:** scales the model's projected change in operating margin.
- **Growth factor:** scales its starting revenue-growth assumption.

A factor of 1.00 leaves the model unchanged. Banks, insurers, REITs, and pre-revenue companies keep their dedicated valuation methods and are not adjusted by this lab. Stock returns are not used to fit factors; the stock-return backtest remains a separate check.

## Training and held-out rows

By default, training uses model-as-built valuations before 1 January 2020 from the development half of the ticker universe. Users can set a cutoff and list tickers to exclude. Rows previously valued with learned adjustments are excluded to avoid fitting them again.

The lab shrinks each business-type estimate toward the all-company estimate and then toward 1.00, limits factors to 0–1.5, and uses leave-one-start-date-out comparisons. A factor is reset to 1.00 when it does not improve the median miss on those left-out dates.

The held-out comparison is exploratory. The ticker split and date split do not remove overlap between multi-year outcome windows, and repeated observations of a company can remain across dates. The one-time-look log is stored in browser local storage; it is not tamper-proof or a substitute for independently storing sealed data.

Backtest rows record the business type, starting operating margin, and adjustment-set ID used for the valuation. The active adjustment set is saved in this browser.
