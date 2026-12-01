#!/usr/bin/env node
// Data and forecast diagnostics for a backtest export (the "Download results (JSON)" file).
//   node scripts/diagnose-backtest.mjs evl-backtest-2026-10-20.json
// Lists what looks wrong with the inputs (lookup errors, blocked valuations, values far from the price, values that
// jump between dates) and how far the revenue and margin forecasts were from what was later reported.
// Returns are deliberately not shown: the model is fixed on its inputs and forecasts, never tuned on returns.

import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/diagnose-backtest.mjs <export.json>'); process.exit(1); }
const data = JSON.parse(readFileSync(file, 'utf8'));
if (data.format !== 'evl-backtest-export') { console.error('Not a backtest export (format field missing).'); process.exit(1); }

const HOLDOUT_FROM = data.holdoutFrom ?? '2020-10-11';
const EXTREME = 3;
const all = data.rows ?? [];
const rows = all.filter((r) => r.asOf < HOLDOUT_FROM);
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const pct = (v, d = 0) => (fin(v) ? `${(v * 100).toFixed(d)}%` : '—');
const num = (v, d = 1) => (fin(v) ? v.toFixed(d) : '—');
const med = (xs) => { const v = xs.filter(fin).sort((a, b) => a - b); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const bucket = (call, lean) => {
  const l = (lean ?? '').toLowerCase();
  if (call === 'Buy') return 'Buy';
  if (call === 'Sell') return 'Sell';
  if (call === 'Hold') return l.startsWith('lean buy') ? 'Lean buy' : l.startsWith('lean sell') || l.startsWith('don') || l.startsWith('expensive') ? 'Lean sell' : 'Hold';
  return 'No call';
};
const ratio = (r) => (fin(r.base) && fin(r.priceThen) && r.priceThen > 0 && r.base > 0 ? r.base / r.priceThen : null);
const out = [];
const line = (s = '') => out.push(s);
const table = (head, body) => { line(`| ${head.join(' | ')} |`); line(`|${head.map(() => '---').join('|')}|`); for (const b of body) line(`| ${b.join(' | ')} |`); line(); };

line(`# Backtest diagnostics`);
line(`File: ${file} · exported ${data.exportedAt} · rule ${data.modelRule}`);
line(`Development rows used: ${rows.length} (${new Set(rows.map((r) => r.symbol)).size} tickers, ${new Set(rows.map((r) => r.asOf)).size} dates). Hold-out rows ignored: ${all.length - rows.length}.`);
line();

// 1. Calls
const counts = {};
for (const r of rows) { const b = bucket(r.call2, r.lean2); counts[b] = (counts[b] ?? 0) + 1; }
line('## Calls (overall, quality adjusted)');
table(['Buy', 'Lean buy', 'Hold', 'Lean sell', 'Sell', 'No call'], [['Buy', 'Lean buy', 'Hold', 'Lean sell', 'Sell', 'No call'].map((k) => String(counts[k] ?? 0))]);

// 2. Lookup errors and blocked valuations
const errors = rows.filter((r) => r.error);
line(`## Lookup errors (${errors.length})`);
if (errors.length) table(['Ticker', 'Date', 'Error'], errors.map((r) => [r.symbol, r.asOf, String(r.error).slice(0, 120)]));
else line('None.\n');

const byCode = new Map();
for (const r of rows) for (const i of r.valuationIssues ?? []) {
  if (!byCode.has(i.code)) byCode.set(i.code, []);
  byCode.get(i.code).push(r);
}
line(`## Reasons a valuation was blocked or flagged`);
if (byCode.size) {
  table(['Code', 'Rows', 'Tickers (dates)', 'Example message'], [...byCode.entries()].sort((a, b) => b[1].length - a[1].length).map(([code, rs]) => {
    const t = new Map(); for (const r of rs) t.set(r.symbol, (t.get(r.symbol) ?? 0) + 1);
    return [code, String(rs.length), [...t.entries()].map(([s, n]) => `${s} (${n})`).join(', '), String(rs[0].valuationIssues.find((i) => i.code === code)?.message ?? '').slice(0, 140)];
  }));
} else line('None recorded.\n');

// 3. Value far from price, and values that jump between dates
const extreme = rows.filter((r) => { const x = ratio(r); return x != null && (x > EXTREME || x < 1 / EXTREME); });
line(`## Value more than ${EXTREME}× or under ⅓ of the price (${extreme.length}): usually a data problem`);
if (extreme.length) table(['Ticker', 'Date', 'Price', 'Value', 'Value ÷ price', 'Industry', 'Start margin', 'Data grade'],
  extreme.sort((a, b) => Math.abs(Math.log(ratio(b))) - Math.abs(Math.log(ratio(a)))).map((r) => [r.symbol, r.asOf, num(r.priceThen, 2), num(r.base, 2), `${num(ratio(r), 2)}×`, r.industry ?? '—', fin(r.startMarginPct) ? `${num(r.startMarginPct)}%` : '—', r.dataGrade ?? '—']));
else line('None.\n');

const spread = [];
for (const sym of new Set(rows.map((r) => r.symbol))) {
  const xs = rows.filter((r) => r.symbol === sym).map(ratio).filter((x) => x != null);
  if (xs.length >= 2 && Math.max(...xs) / Math.min(...xs) > 3) spread.push([sym, xs.length, Math.min(...xs), Math.max(...xs)]);
}
line(`## Value ÷ price jumps more than 3× between dates for the same company (${spread.length})`);
if (spread.length) table(['Ticker', 'Dates', 'Lowest value ÷ price', 'Highest'], spread.sort((a, b) => b[3] / b[2] - a[3] / a[2]).map(([s, n, lo, hi]) => [s, String(n), `${num(lo, 2)}×`, `${num(hi, 2)}×`]));
else line('None.\n');

const valued = rows.map(ratio).filter((x) => x != null);
const band = (lo, hi) => valued.filter((x) => x >= lo && x <= hi).length;
line('## Spread of value ÷ price');
table(['Valued', '0.5× to 2×', '⅓× to 0.5× or 2× to 3×', 'Outside ⅓× to 3×'], [[String(valued.length), String(band(0.5, 2)), String(band(1 / 3, 3) - band(0.5, 2)), String(valued.length - band(1 / 3, 3))]]);

// 4. Forecast accuracy against what was later reported
const have = rows.filter((r) => r.realized && fin(r.realized.revenueB) && fin(r.fcRevB) && r.fcRevB > 0 && fin(r.baseRevB) && r.baseRevB > 0);
const revErr = (r) => Math.abs(r.realized.revenueB / r.fcRevB - 1);
const revNaive = (r) => Math.abs(r.realized.revenueB / r.baseRevB - 1);
const hasMargin = (r) => fin(r.realized?.marginPct) && fin(r.fcMarginPct) && fin(r.baseMarginPct);
const mgErr = (r) => Math.abs(r.realized.marginPct - r.fcMarginPct);
const mgNaive = (r) => Math.abs(r.realized.marginPct - r.baseMarginPct);
line(`## Forecast vs reported, end of the holding period (${have.length} with reported results)`);
const group = (key) => {
  const g = new Map(); for (const r of have) { const k = key(r) ?? '—'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return [...g.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, rs]) => {
    const m = rs.filter(hasMargin);
    return [k, String(rs.length), pct(med(rs.map(revErr))), pct(med(rs.map(revNaive))), m.length ? `${num(med(m.map(mgErr)))} pts` : '—', m.length ? `${num(med(m.map(mgNaive)))} pts` : '—'];
  });
};
if (have.length) {
  line('Median miss. "No change" assumes revenue and margin stay where they were at the start date; a forecast should beat it.');
  line();
  table(['Industry', 'Rows', 'Revenue miss', 'No change', 'Margin miss', 'No change'], [['All', String(have.length), pct(med(have.map(revErr))), pct(med(have.map(revNaive))), `${num(med(have.filter(hasMargin).map(mgErr)))} pts`, `${num(med(have.filter(hasMargin).map(mgNaive)))} pts`], ...group((r) => r.industry)]);
  line('By the rule that set the target margin:');
  line();
  table(['Margin rule', 'Rows', 'Revenue miss', 'No change', 'Margin miss', 'No change'], group((r) => r.marginMethod));
  line('Largest revenue misses (forecast vs reported, $bn):');
  line();
  table(['Ticker', 'Date', 'Start', 'Forecast', 'Reported', 'Miss', 'No-change miss'], [...have].sort((a, b) => revErr(b) - revErr(a)).slice(0, 12)
    .map((r) => [r.symbol, r.asOf, num(r.baseRevB), num(r.fcRevB), num(r.realized.revenueB), pct(revErr(r)), pct(revNaive(r))]));
  const hm = have.filter(hasMargin);
  line('Largest margin misses (operating margin, %):');
  line();
  table(['Ticker', 'Date', 'Start', 'Forecast', 'Reported', 'Miss (pts)', 'Margin rule'], [...hm].sort((a, b) => mgErr(b) - mgErr(a)).slice(0, 12)
    .map((r) => [r.symbol, r.asOf, num(r.baseMarginPct), num(r.fcMarginPct), num(r.realized.marginPct), num(mgErr(r)), r.marginMethod ?? '—']));
} else line('No reported results yet: run the backtest until outcomes are filled in.\n');

line('Returns are not shown on purpose: the model is fixed on its inputs and forecasts, not tuned on returns.');
console.log(out.join('\n'));
