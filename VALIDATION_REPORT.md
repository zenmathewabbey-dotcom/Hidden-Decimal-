# Stock Valuation Dashboard - validation pass (2026-10-04)

## v5.10 brand correction validation (2026-10-17)

- Applied the requested exact product name **Hidden Decimal** in the app header, browser title, social metadata, and README; no descriptor remains attached to the brand.
- Tests: **69/69 passed**. TypeScript project build and app typecheck passed. Production build passed (1,120.80 kB JavaScript; 391.99 kB gzip; 111.28 kB CSS; 19.20 kB gzip). The main chunk size advisory remains.

## v5.9 interface cleanup validation (2026-10-17)

- Renamed the interface to **Hidden Decimal | Valuation Lab** in the app header and browser metadata.
- Reduced the first screen to the stock lookup and decision card. The landing-page formula catalog was removed; the result card keeps price, model value, buy-below threshold, warnings, and a clear link to assumptions. Formula details and input tables are hidden until requested.
- Added a rendering regression test for compact-card essentials and hidden detail.
- Tests: **69/69 passed**. TypeScript project build and app typecheck passed. Production build passed (1,121.00 kB JavaScript; 392.04 kB gzip; 111.45 kB CSS; 19.23 kB gzip). The existing large JavaScript chunk advisory remains.

## v5.8 model correction validation (2026-10-17)

- Corrected the moat-to-DCF link: evidence-only moat scores no longer affect the forecast; manually assessed scores can extend the explicit growth hold modestly, while linked terminal return on capital converges to WACC instead of applying an unsupported permanent premium.
- Diluted-share CAGR over the previous three years remains disclosed as historical context but no longer becomes the default forward dilution forecast. The proposal uses a neutral 0% starting assumption until a current issuance/repurchase run-rate is reviewed.
- Regression coverage now asserts that terminal returns remain at WACC for both evidence-only and manual moat scores.
- Tests: **68/68 passed**. TypeScript project build and application typecheck passed using the installed compiler directly. Production Vite build passed (1,121,230 bytes JavaScript; 392.07 kB gzip; 111,280 bytes CSS; 19.20 kB gzip), and preview smoke tests returned HTTP 200 for `/` and the built JavaScript asset. The existing advisory says the main chunk exceeds 500 kB uncompressed.
- `pnpm` script wrappers were blocked by the workspace's ignored `esbuild` build-script policy; direct installed test/compiler/bundler invocations were used. A new full live SEC-backed market scan and scan-runtime measurement were not performed. Historical return performance remains **unvalidated**; deterministic tests do not establish investment performance.
- This is an assumption correction based on report review, not a performance-tuned change. The version 5.8 rule is recorded before any new hold-out evaluation.

## v5.7 validation addendum (2026-10-17)

- Installed locked workspace dependencies; ran the dashboard's test runner directly: **68/68 tests passed** (0 failures, about 0.21 seconds). The `pnpm test` wrapper itself was blocked by the workspace install hook reporting an ignored `esbuild` build; direct invocation of the runner succeeded with the installed package.
- TypeScript project build (`tsc --build`) and dashboard typecheck (`tsc -p tsconfig.json --noEmit`) passed.
- Production Vite build passed. It emitted an advisory that the main JavaScript chunk exceeds 500 kB uncompressed; output was 1,120,946 bytes JavaScript (391.84 kB gzip) and 111,300 bytes CSS (19.21 kB gzip).
- Production-preview smoke test returned HTTP 200 for `/` and the referenced JavaScript asset.
- Live full-market scan runtime was not measured: the scanner performs sequential SEC-backed company lookups. A complete performance claim needs a live SEC-connected run and its observed scan duration / failure rate.
- Historical return performance is **not validated**. No current v5.7 export with the preregistered 2020-onward holdout outcomes or independently verified point-in-time panel was present. The app's deterministic tests establish code behavior, not investment performance.
- This addendum supersedes earlier notes below that said the full tests and production build were blocked or unverified.

## Follow-up correction (2026-10-16; sector model integrity v5.7)
- Dedicated-model equity value applies the same net adjustment for minority interests and unconsolidated investments as the primary DCF.
- Reserve valuation is labeled correctly; utilities and resource firms are identified as partial fits where regulatory or asset-level data is unavailable.
- Backtest and scanner caches are versioned again so new values are not mixed with prior runs.
- Targeted runtime checks cover model math and SIC routing. At that earlier pass, the full suite/build were blocked by missing `esbuild`; see the v5.7 validation addendum above for completed checks.

## Follow-up correction (2026-10-16; sector routing v5.6)
- Commodity extraction firms use a finite-life reserve cash-flow model with no terminal value; refineries and steel producers remain industrial businesses.
- Utilities always use the equity model. Sparse ROE data blocks valuation instead of falling back to a generic FCFF DCF. Historical ROE remains a proxy because regulator-specific rate base and allowed return data are not in the feed.
- Targeted runtime smoke checks passed for routing, mandatory-input hard stops, finite reserve discounting and net-cash addition. At that earlier pass, the full suite and production build were unverified; see the v5.7 validation addendum above for completed checks.

## Follow-up correction (2026-10-16; decision rule v5.5)
- Removed the v5.4 rule that suppressed a Sell solely because all quality checks passed. Quality and price-based
  valuation calls are now independent, with the existing thresholds and hold-out dates unchanged.
- Added regression coverage asserting that high quality does not override a price more than 1.5x the bull-case value.
- Decision-layer smoke checks passed. The bundled project test runner could not run in this environment because
  the uploaded source has no installed `esbuild` dependency; a production build and full test suite remain unverified.

This validation pass focused on the valuation engine, company/archetype classification, data-quality hard stops, and representative cross-industry cases.

## Executed tests
- 30 deterministic core tests: DCF arithmetic, transition DCF, data-quality grades, archetype classification, terminal validity, and monotonicity checks.
- 28 representative public-company archetype cases spanning technology, software, industrials, autos, retail, restaurants, energy, mining, banks, insurance, REITs, pharma/biotech, medical devices, utilities, telecom and platforms.
- 5,000 randomized DCF stress cases across growth, margins, capital efficiency, leverage, WACC, terminal growth and funding assumptions.
- 10,000 additional reliable-like cases checked for the expected inverse relationship between WACC and value; no violations when the valuation remained positive and terminal value was below 85% of operating value.
- Regression fixtures using the same assumptions shown in prior AAPL, BSX, ABNB and RIVN reports.

## Changes made
1. Company stage classification now uses the actual forward starting growth rate rather than the maximum of current and stale 5-year CAGR. This prevents former hyper-growth firms from automatically receiving a long growth-company horizon after growth has normalized.
2. Insurance brokers/agents (SIC 6411) are no longer treated like insurance carriers. Fee-based brokers can use the operating-company DCF.
3. Commercial pharma vs clinical-stage biotech now uses the company's financial stage rather than a brittle >10% one-year operating-margin test.
4. Added telecom/connectivity and regulated-utility archetypes with industry-specific drivers and cautions.
5. A failed lookup is a hard stop only until the user enters the minimum manual inputs (price, revenue and shares). Manual recovery is grade C / indicative rather than silently using stale data.
6. When data quality is D or the selected archetype is unsupported, forward valuation, market scenarios, sensitivity and DCF panels are suppressed instead of displaying mathematically valid but economically meaningless outputs.

## Important remaining scope limits
The generic FCFF engine intentionally does not claim a valid fair value for banks, insurance carriers, REITs, or clinical-stage biotech. Those need dedicated excess-return/dividend, book-value/underwriting, AFFO/NAV, and pipeline rNPV engines respectively. Non-US companies, ETFs and funds are not covered by the current SEC-based automatic fundamental lookup; they require a second data provider or manual inputs.
