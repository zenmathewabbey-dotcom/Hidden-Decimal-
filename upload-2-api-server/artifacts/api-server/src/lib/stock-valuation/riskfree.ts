// Current risk-free curve: Federal Reserve GSW zero yields converted to annual-effective rates.
// Treasury par/FRED fallbacks supply a flat-rate input, never spot discount factors.

const HOUR = 3600000;
let cached: { at: number; value: RiskFree | null } | null = null;

/** A point on the yield curve: maturity in years and the yield in percent; curveKind distinguishes spot and par. */
export type CurvePoint = { years: number; pct: number };
export type RiskFree = { pct: number; asOf: string; curve?: CurvePoint[]; curveKind?: 'spot' | 'par'; source?: string; sourceUrl?: string };
const FED_GSW_URL = 'https://www.federalreserve.gov/data/yield-curve-tables/feds200628.csv';
const TREASURY_URL = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates';

/** Treasury CSV column headings ("1 Yr", "6 Mo", ...) to maturities in years; months below a year are left out
 *  because the shortest cash flow the model discounts arrives in one year. */
const curveColumn = (h: string): number | null => {
  const m = h.match(/^(\d+)\s*(yr|mo)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return /yr/i.test(m[2]) ? n : null;
};

/** Parse the Treasury daily yield-curve CSV (latest row first) for the 10-year column. Pure; exported for tests. */
export function parseTreasuryCsv(csv: string): RiskFree | null {
  const rows = csv.trim().split(/\r?\n/).map((r) => r.split(",").map((c) => c.replace(/^"|"$/g, "").trim()));
  if (rows.length < 2) return null;
  const col = rows[0].findIndex((h) => /^10\s*yr$/i.test(h));
  if (col < 0) return null;
  const curveCols = rows[0].map((h, i) => ({ i, years: curveColumn(h) })).filter((c): c is { i: number; years: number } => c.years !== null);
  const dated = rows.slice(1).map((r) => ({ date: r[0], v: Number(r[col]), r })).filter((r) => r.date && Number.isFinite(r.v) && r.v > 0);
  if (!dated.length) return null;
  // Dates are MM/DD/YYYY; take the most recent.
  const iso = (d: string) => { const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : d; };
  const latest = dated.map((r) => ({ asOf: iso(r.date), pct: r.v, r: r.r })).sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
  const curve = curveCols
    .map((c) => ({ years: c.years, pct: Number(latest.r[c.i]) }))
    .filter((p) => Number.isFinite(p.pct) && p.pct > 0)
    .sort((a, b) => a.years - b.years);
  // A curve needs at least the 1-year and 10-year points to say anything about shape.
  const usable = curve.some((p) => p.years <= 1) && curve.some((p) => p.years === 10);
  return usable ? { asOf: latest.asOf, pct: latest.pct, curve } : { asOf: latest.asOf, pct: latest.pct };
}

/** Parse a two-column daily CSV (DATE,VALUE) with "." for missing days. Pure; exported for tests. */
export function parseDailySeriesCsv(csv: string): RiskFree | null {
  const rows = csv.trim().split(/\r?\n/).slice(1).map((r) => r.split(",")).filter((r) => r.length >= 2 && Number.isFinite(Number(r[1])) && Number(r[1]) > 0);
  const last = rows.at(-1);
  return last ? { asOf: last[0].trim(), pct: Number(last[1]) } : null;
}

async function text(url: string) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; equity-valuation-lab/1.0)", Accept: "text/csv,*/*" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Federal Reserve GSW zero yields are continuously compounded percentages.
 * Convert to annual-effective rates before consumption by the annual DCF.
 * Current-vintage revised history is NOT used by riskFreeRateOn for backtests. */
export function parseFedZeroCsv(csv: string, asOf = new Date().toISOString().slice(0,10)): RiskFree | null {
  const rows=csv.split(/\r?\n/).map(r=>r.split(',').map(c=>c.replace(/^"|"$/g,'').trim()));
  const headerIndex=rows.findIndex(r=>r[0]==='Date' && r.includes('SVENY10'));
  if(headerIndex<0)return null;
  const header=rows[headerIndex];
  const dated=rows.slice(headerIndex+1).filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r[0])&&r[0]<=asOf).sort((a,b)=>b[0].localeCompare(a[0]));
  for(const row of dated){
    if(Date.parse(asOf)-Date.parse(row[0])>14*86400000)return null;
    const curve=Array.from({length:30},(_,i)=>{const j=header.indexOf(`SVENY${String(i+1).padStart(2,'0')}`);const text=j<0?'':row[j];const r=text?Number(text):NaN;return {years:i+1,pct:Math.expm1(r/100)*100};}).filter(p=>Number.isFinite(p.pct)&&p.pct>-100);
    const ten=curve.find(p=>p.years===10);
    if(ten&&curve.some(p=>p.years===1))return {pct:ten.pct,asOf:row[0],curve,curveKind:'spot',source:'Federal Reserve GSW zero-coupon curve; annual-effective conversion',sourceUrl:FED_GSW_URL};
  }
  return null;
}

export async function riskFreeRate(): Promise<RiskFree | null> {
  if (cached && Date.now() - cached.at < 12 * HOUR) return cached.value;
  let value: RiskFree | null = null;
  try { value = parseFedZeroCsv(await text(FED_GSW_URL)); } catch { /* labelled flat-rate fallback below */ }
  const year = new Date().getUTCFullYear();
  for (const y of value ? [] : [year, year - 1]) {
    try {
      value = parseTreasuryCsv(await text(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`));
      if (value) { value = { ...value, sourceUrl: TREASURY_URL }; break; }
    } catch {
      // try the next source
    }
  }
  if (!value) {
    try {
      value = parseDailySeriesCsv(await text("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10"));
    } catch {
      value = null;
    }
  }
  cached = { at: Date.now(), value };
  return value;
}

/** The 10-year Treasury yield on a past date (the last published day on or before it). */
export async function riskFreeRateOn(date: string): Promise<RiskFree | null> {
  const y = Number(date.slice(0, 4));
  try {
    const csv = await text(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`);
    const rows = csv.trim().split(/\r?\n/);
    const header = rows[0];
    const kept = rows.slice(1).filter((r) => { const m = r.match(/^"?(\d{1,2})\/(\d{1,2})\/(\d{4})/); return !!m && `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` <= date; });
    const v = parseTreasuryCsv([header, ...kept].join("\n"));
    if (v) return v;
  } catch {
    // fall through
  }
  try {
    const rows = (await text("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10")).trim().split(/\r?\n/);
    return parseDailySeriesCsv([rows[0], ...rows.slice(1).filter((r) => r.slice(0, 10) <= date)].join("\n"));
  } catch {
    return null;
  }
}
