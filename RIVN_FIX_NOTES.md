# Rivian / SEC rate-limit fix

This patch addresses the failure mode seen in the RIVN report where SEC Company Facts returned HTTP 429 and the dashboard degraded to an unclassified company with default moat evidence.

## Changes

1. **Central SEC request client**
   - All SEC JSON/text traffic is throttled to roughly 7 requests/second per server process.
   - Retries 403/408/425/429/5xx responses with exponential backoff and respects `Retry-After`.
   - De-duplicates simultaneous requests for the same SEC resource.
   - Caches successful SEC responses and can use stale cached data during a temporary SEC outage/rate limit.

2. **Quote before market-context**
   - The core ticker/fundamentals request finishes before the much heavier peer/segment market-context request begins.
   - This removes the prior SEC request stampede caused by quote + peer + segment lookups starting at the same time.

3. **Company identity survives a Company Facts failure**
   - CIK and company name are resolved separately from XBRL Company Facts.
   - If Company Facts is temporarily unavailable, the API still returns the known company identity and the UI can subsequently obtain SIC/industry metadata.

4. **No stale/default moat evidence in a failed-data state**
   - When data quality is D for a requested ticker, moat scoring is paused.
   - Default DCF assumptions are no longer presented as filing-derived evidence.

5. **Accurate report provenance**
   - PDF/report headers only say figures were loaded from filings when filing sources were actually returned.
   - Otherwise the report states that the ticker was identified but filing fundamentals are incomplete.

6. **RIVN archetype validation**
   - With SIC 3711 and pre-profit financials, the classifier resolves to `preprofit` with an `industrial` tag, which activates the transition/manufacturing framework.

## Offline validation performed

- SEC 429 -> retry -> success: passed.
- Concurrent identical SEC requests collapse into one network call: passed.
- Expired cached SEC data is used if a refresh is temporarily rate-limited: passed.
- Modified TypeScript/TSX files transpile without syntax diagnostics: passed.
- RIVN SIC 3711 + pre-profit classification -> preprofit + industrial: passed.

## Deployment note

Set a real SEC user agent in the server environment, for example:

`SEC_USER_AGENT="YourProduct/1.0 contact@yourdomain.com"`

The code has a fallback user agent, but SEC recommends a descriptive user agent with real contact information.
