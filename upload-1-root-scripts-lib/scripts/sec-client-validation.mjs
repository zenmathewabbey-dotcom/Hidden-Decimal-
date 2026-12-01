process.env.SEC_MIN_GAP_MS = '1';
process.env.SEC_MAX_RETRIES = '3';
const mod = await import('../artifacts/api-server/src/lib/stock-valuation/sec.ts');

function assert(cond, msg) { if (!cond) throw new Error(msg); }

// 1) 429s should retry instead of failing the company lookup immediately.
let calls = 0;
globalThis.fetch = async () => {
  calls += 1;
  if (calls < 3) return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
  return new Response(JSON.stringify({ ok: true, n: calls }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const retryResult = await mod.secJson('https://data.sec.gov/test/retry', 1000);
assert(retryResult.ok === true, 'retry result missing');
assert(calls === 3, `expected 3 retry calls, got ${calls}`);

// 2) Simultaneous requests for the same SEC resource should collapse into one fetch.
calls = 0;
globalThis.fetch = async () => {
  calls += 1;
  await new Promise((r) => setTimeout(r, 20));
  return new Response(JSON.stringify({ shared: true }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const [a,b,c] = await Promise.all([
  mod.secJson('https://data.sec.gov/test/dedupe', 1000),
  mod.secJson('https://data.sec.gov/test/dedupe', 1000),
  mod.secJson('https://data.sec.gov/test/dedupe', 1000),
]);
assert(a.shared && b.shared && c.shared, 'dedupe values wrong');
assert(calls === 1, `expected one network request for concurrent identical calls, got ${calls}`);

// 3) Expired cached data should be returned if SEC is temporarily unavailable.
calls = 0;
globalThis.fetch = async () => {
  calls += 1;
  if (calls === 1) return new Response(JSON.stringify({ cached: 42 }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
};
const first = await mod.secJson('https://data.sec.gov/test/stale', 1);
await new Promise((r) => setTimeout(r, 3));
const stale = await mod.secJson('https://data.sec.gov/test/stale', 1);
assert(first.cached === 42 && stale.cached === 42, 'stale cache fallback failed');

console.log('SEC client validation passed: retry, in-flight de-duplication, stale-cache fallback.');
