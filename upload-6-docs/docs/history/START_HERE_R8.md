# Valuation dashboard — 2026.10.16-r8

This release includes the complete React dashboard and API source, the earlier GOOG fixes, and the corrections found while reviewing the October 16 report. Start with this document; older standalone-app instructions retained in the source tree describe a different entry point.

## Install and run

Use Node.js 24 and pnpm. From this project directory:

```sh
pnpm install --frozen-lockfile
pnpm run build:valuation
pnpm run start:valuation
```

Open http://localhost:3000. PORT can be supplied by the hosting environment. Set SEC_USER_AGENT in that environment to your actual application/contact name and email before fetching filings. Never put private API keys in frontend files. The optional valuation journal requires the existing PostgreSQL configuration; ticker lookup does not require a database.

For an existing deployment, apply the complete project changes, rebuild BOTH the dashboard and API, and restart the running services. For a single-server deployment, use `pnpm run build:valuation` as the build command and `pnpm run start:valuation` as the run command. The start command serves the built dashboard and /api on the same port. Existing split-service deployments can retain their routing instead.

After deployment, refresh the browser and run a fresh ticker lookup. The screen and every new PDF footer must show **Model 2026.10.16-r8**. A PDF without that stamp is not evidence that this release is running. The revised frontend cannot prove that an independently hosted API was updated, so rebuild both. Do not merely replace one component or run the legacy server.mjs/main.py entry points.

## What changed

- Earlier fixes retained: decision base case and method-table weights reconcile; DCF range and decision thresholds share one basis; segment overhead no longer duplicates reinvestment; inconsistent segment totals withhold SOTP; peer revenues require corroboration; small peer sets do not supply summary multiples; conditional returns are not labeled validated forecasts.
- Removed sample financial inputs from the safety screen. A missing historical EPS no longer preserves the sample $12 or the preceding company's value. All company-derived safety fields refresh, including blanks. Zero and unavailable are distinct.
- The EPS extractor requires three consecutive annual EPS observations in one filing/concept. A decade comparison requires both three-year windows on that same filing basis, exactly ten years apart. When that basis cannot be established, the comparison is unavailable and no earnings decline is inferred. This deliberately conservative guard is NOT a universal split-adjustment service. Verified historical data can be supplied manually.
- Missing safety checks display as unavailable instead of pass/fail. The profitable-record label now describes what the available ten-year count actually measures.
- The main call shows an "Upper scenario", not an unconditional "Sell above" instruction. Confidence and deterioration can change the action; the rule is explained beside the decision. Existing `sellAbove` storage fields retain their names for compatibility but represent that upper scenario boundary.
- Added a report consistency check: exporting pauses when values, weights, or decision thresholds disagree. Export also waits for data retrieval/scans/backtests to settle.
- Added half/current/double capital-efficiency sensitivity, including year-one reinvestment and resulting value. It does not automatically retune assumptions or select the result closest to the market price.
- Added model identification to the UI and PDF. Scanner revision advanced; saved backtest results are isolated by model version so old tests cannot certify the new rules. Earlier browser results are not deleted, but must be rerun to assess this release.
- Added a single-server build/start path to avoid frontend/API routing ambiguity.

## Validation performed

- 49 dashboard tests passed, including the report-derived GOOG value/threshold regression, missing-data behavior, report-consistency failures, and reinvestment arithmetic.
- 20 API tests passed, including inconsistent EPS bases, missing years/units, exact ten-year windows, and historical filing cutoffs.
- Full workspace TypeScript checking passed.
- The production dashboard and API builds passed through `pnpm run build:valuation`.
- Local HTTP smoke checks passed: dashboard HTML, JavaScript bundle with the r8 stamp, API health, and unknown API route returning 404.
- Production bundling reports a large-chunk advisory; it does not prevent the build.

The tests use controlled and report-derived fixtures. Live GOOG data retrieval, independent audits of its current cash/debt/revenue, interactive browser behavior, and interactive PDF capture were not verified in this environment. The supplied GOOG prices and scenario values are regression inputs, not a new valuation recommendation.

## What this release does not establish

These repairs improve data handling, arithmetic consistency, and reproducibility. They do not establish that GOOG is worth $220 or $377, nor that the system dependably outperforms the S&P 500. The sales-to-capital assumption, capital-spending cycle, normalized margins, and terminal economics still need independent financial review. Repeatedly changing assumptions until a backtest wins would not provide that evidence.

## Files accompanying this source

The outer package contains the test/build logs, local HTTP smoke result, a cumulative patch against the original reviewed source, an incremental patch against the prior GOOG-fix package, and a changed-file manifest. No secrets, installed dependencies, or production data caches are included. Rebuild in your deployment environment using the commands above.
