// Record / replay of outside data (SEC filings, prices, Treasury yields).
//
//   RECORD_DIR=data-cache  → every successful outside response is saved to that folder as it is fetched.
//   REPLAY_DIR=data-cache  → responses are served from that folder only; nothing goes to the network.
//
// Recording a backtest run and replaying it elsewhere reproduces exactly the same data, so the model can be
// changed and re-tested on real filings and prices without network access. Bodies are stored gzip-compressed.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";

const recordDir = process.env["RECORD_DIR"];
const replayDir = process.env["REPLAY_DIR"];
const realFetch = globalThis.fetch.bind(globalThis);
// Price requests that end "today" change every day. They are also saved under a "to today" key (end date left out),
// so a recording can be replayed on a later day; replay then returns prices up to the recording date.
const hostNorm = (url: string) => url.replace("://query2.finance.yahoo.com", "://query1.finance.yahoo.com");
const hash = (s: string) => createHash("sha1").update(s).digest("hex");
const keyOf = (url: string) => hash(hostNorm(url));
const endsToday = (url: string) => { const m = url.match(/[?&]period2=(\d+)/); return !!m && Number(m[1]) * 1000 >= Date.now() - 3 * 86400000; };
const todayKeyOf = (url: string) => hash(`${hostNorm(url).replace(/([?&])period2=\d+&?/, "$1")}#today`);
const urlOf = (input: Parameters<typeof fetch>[0]) => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

if (replayDir) {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = urlOf(input);
    let base = join(replayDir, keyOf(url));
    if (!existsSync(`${base}.json`) && endsToday(url)) base = join(replayDir, todayKeyOf(url));
    if (!existsSync(`${base}.json`)) return new Response(`Not in recorded data: ${url}`, { status: 404, statusText: "Not recorded" });
    const meta = JSON.parse(readFileSync(`${base}.json`, "utf8")) as { status: number; contentType: string | null };
    const body = gunzipSync(readFileSync(`${base}.gz`));
    return new Response(body, { status: meta.status, headers: meta.contentType ? { "content-type": meta.contentType } : {} });
  }) as typeof fetch;
} else if (recordDir) {
  mkdirSync(recordDir, { recursive: true });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const res = await realFetch(input, init);
    if (res.ok) {
      const url = urlOf(input);
      const buf = Buffer.from(await res.clone().arrayBuffer());
      try {
        const gz = gzipSync(buf);
        const meta = JSON.stringify({ url, status: res.status, contentType: res.headers.get("content-type"), savedAt: new Date().toISOString() });
        for (const k of [keyOf(url), ...(endsToday(url) ? [todayKeyOf(url)] : [])]) {
          writeFileSync(join(recordDir, `${k}.gz`), gz);
          writeFileSync(join(recordDir, `${k}.json`), meta);
        }
      } catch {
        // Recording is best-effort: never break a lookup because the disk is full.
      }
    }
    return res;
  }) as typeof fetch;
}

export const dataMode = replayDir ? `replay from ${replayDir}` : recordDir ? `recording to ${recordDir}` : "live";
