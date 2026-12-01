// Business segments from the latest annual report. The SEC "company facts" API leaves out
// segment detail, so this reads the 10-K's inline XBRL directly: contexts tagged with the
// business-segment axis, and the revenue and operating income facts reported against them.

import { secJson, secText } from "./sec";

const DAY = 86400000;
const SEGMENT_AXES = ["us-gaap:StatementBusinessSegmentsAxis"];
const REVENUE_TAGS = [
  "us-gaap:RevenuesNetOfInterestExpense",
  "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
  "us-gaap:Revenues",
  "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
  "us-gaap:SalesRevenueNet",
];
const PROFIT_TAGS = ["us-gaap:OperatingIncomeLoss", "us-gaap:SegmentReportingInformationOperatingIncomeLoss"];

export type Segment = {
  member: string;
  name: string;
  revenueB: number;
  priorRevenueB: number | null;
  growthPct: number | null;
  operatingIncomeB: number | null;
  operatingMarginPct: number | null;
};

export type ProductLine = { member: string; name: string; revenueB: number; priorRevenueB: number | null; growthPct: number | null; grossMarginPct: number | null; priorGrossMarginPct: number | null };
export type ProductReport = { lines: ProductLine[]; marginGroups: ProductLine[]; notes: string[] };

export type SegmentReport = {
  source: { form: string; filed: string; periodEnd: string; url: string } | null;
  products?: ProductReport | null;
  segments: Segment[];
  segmentRevenueB: number;
  segmentOperatingIncomeB: number | null;
  geographic?: boolean;
  notes: string[];
};

type Context = { id: string; start: string | null; end: string; member: string | null; dims: number; product: string | null };
const PRODUCT_AXES = ["srt:ProductOrServiceAxis", "us-gaap:ProductOrServiceAxis"];
// Since 2024 many filers tag segment facts with a second axis marking them as operating-segment amounts.
const NEUTRAL = (axis: string, member: string) => /ConsolidationItemsAxis$/.test(axis) && /OperatingSegmentsMember$/.test(member);
type Fact = { name: string; context: string; value: number };

const strip = (html: string) => html.replace(/<[^>]+>/g, "");

/** Parse contexts and numeric facts from an inline XBRL document (pure; exported for tests). */
export function parseInlineXbrl(doc: string) {
  const contexts = new Map<string, Context>();
  const ctxRe = /<xbrli:context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:context>/gi;
  for (const m of doc.matchAll(ctxRe)) {
    const body = m[2];
    const members = [...body.matchAll(/<xbrldi:explicitMember\b[^>]*dimension="([^"]+)"[^>]*>([^<]+)<\/xbrldi:explicitMember>/gi)];
    const typed = (body.match(/<xbrldi:typedMember\b/gi) ?? []).length;
    const seg = members.find((x) => SEGMENT_AXES.includes(x[1]));
    const prod = members.find((x) => PRODUCT_AXES.includes(x[1]));
    const neutral = members.filter((x) => NEUTRAL(x[1], x[2].trim())).length;
    const start = body.match(/<xbrli:startDate>([^<]+)<\/xbrli:startDate>/i)?.[1] ?? null;
    const end = body.match(/<xbrli:endDate>([^<]+)<\/xbrli:endDate>/i)?.[1] ?? body.match(/<xbrli:instant>([^<]+)<\/xbrli:instant>/i)?.[1];
    if (!end) continue;
    contexts.set(m[1], { id: m[1], start, end: end.trim(), member: seg ? seg[2].trim() : null, dims: members.length + typed - neutral, product: prod && members.length + typed === 1 ? prod[2].trim() : null });
  }
  const facts: Fact[] = [];
  const factRe = /<ix:nonFraction\b([^>]*)>([\s\S]*?)<\/ix:nonFraction>/gi;
  for (const m of doc.matchAll(factRe)) {
    const attrs = m[1];
    const name = attrs.match(/\bname="([^"]+)"/i)?.[1];
    const context = attrs.match(/\bcontextRef="([^"]+)"/i)?.[1];
    if (!name || !context) continue;
    const raw = strip(m[2]).replace(/[,\s$]/g, "");
    if (raw === "" || raw === "-" || raw === "—") continue;
    let value = Number(raw);
    if (!Number.isFinite(value)) continue;
    const scale = Number(attrs.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0);
    value *= 10 ** scale;
    if (/\bsign="-"/i.test(attrs)) value = -value;
    facts.push({ name, context, value });
  }
  return { contexts, facts };
}

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;

export function memberLabel(member: string) {
  const local = member.includes(":") ? member.split(":")[1] : member;
  return local.replace(/Member$/, "").replace(/Segment$/, "")
    .replace(/([a-z])(and|or)([A-Z])/g, "$1 $2 $3")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\b([A-Z]) (?=[A-Z][a-z])/g, "$1") // "I Phone" -> "IPhone", "E Bay" -> "EBay"
    .trim();
}

/** Segment revenue and operating income for the latest fiscal year and the year before. */
export function extractSegments(doc: string, consolidatedRevenueB: number | null): Omit<SegmentReport, "source"> {
  const notes: string[] = [];
  const { contexts, facts } = parseInlineXbrl(doc);
  // Annual contexts with only the segment dimension.
  const annual = [...contexts.values()].filter((c) => c.member && c.dims === 1 && c.start && Math.abs(days(c.start, c.end) - 365) <= 15);
  if (!annual.length) return { products: extractProducts(contexts, facts), segments: [], segmentRevenueB: 0, segmentOperatingIncomeB: null, notes: ["No business segments are tagged in the latest annual report."] };
  const latestEnd = annual.map((c) => c.end).sort().at(-1)!;
  const priorEnd = annual.map((c) => c.end).filter((e) => Math.abs(days(e, latestEnd) - 365) <= 15).sort().at(-1) ?? null;

  const pick = (tags: string[], end: string) => {
    for (const tag of tags) {
      const byMember = new Map<string, number>();
      for (const f of facts) {
        if (f.name !== tag) continue;
        const c = contexts.get(f.context);
        if (!c || !c.member || c.dims !== 1 || c.end !== end || !c.start || Math.abs(days(c.start, c.end) - 365) > 15) continue;
        if (!byMember.has(c.member)) byMember.set(c.member, f.value);
      }
      if (byMember.size) return byMember;
    }
    return new Map<string, number>();
  };

  const products = extractProducts(contexts, facts);
  const rev = pick(REVENUE_TAGS, latestEnd);
  const revPrior = priorEnd ? pick(REVENUE_TAGS, priorEnd) : new Map<string, number>();
  const oi = pick(PROFIT_TAGS, latestEnd);
  if (rev.size < 2) return { products, segments: [], segmentRevenueB: 0, segmentOperatingIncomeB: null, notes: ["The latest annual report shows fewer than two revenue segments."] };

  const segments: Segment[] = [...rev.entries()]
    .filter(([, v]) => v > 0)
    .map(([member, v]) => {
      const prior = revPrior.get(member) ?? null;
      const o = oi.get(member) ?? null;
      return {
        member,
        name: memberLabel(member),
        revenueB: Math.round((v / 1e9) * 1000) / 1000,
        priorRevenueB: prior !== null ? Math.round((prior / 1e9) * 1000) / 1000 : null,
        growthPct: prior && prior > 0 ? Math.round((v / prior - 1) * 1000) / 10 : null,
        operatingIncomeB: o !== null ? Math.round((o / 1e9) * 1000) / 1000 : null,
        operatingMarginPct: o !== null ? Math.round((o / v) * 1000) / 10 : null,
      };
    })
    .sort((a, b) => b.revenueB - a.revenueB);

  const segmentRevenueB = Math.round(segments.reduce((s, x) => s + x.revenueB, 0) * 1000) / 1000;
  const withOi = segments.filter((s) => s.operatingIncomeB !== null);
  const segmentOperatingIncomeB = withOi.length === segments.length ? Math.round(withOi.reduce((s, x) => s + x.operatingIncomeB!, 0) * 1000) / 1000 : null;
  if (consolidatedRevenueB && Math.abs(segmentRevenueB / consolidatedRevenueB - 1) > 0.05) {
    notes.push(`Segment revenue ($${segmentRevenueB.toFixed(1)}bn) differs from reported total revenue ($${consolidatedRevenueB.toFixed(1)}bn) by more than 5%, usually from eliminations or a different period.`);
  }
  if (withOi.length < segments.length) notes.push("Operating income is not tagged for every segment; those segments use the company-wide margin.");
  // Regional segments split the same business by geography, so valuing them separately adds little.
  const geographic = segments.length >= 2 && segments.filter((x) => GEO.test(x.name)).length >= Math.ceil(segments.length * 0.6);
  if (geographic) notes.push("Segments are regions selling the same products, so the sum of the parts mostly repeats the consolidated view and gets no weight.");
  return { geographic, products, segments, segmentRevenueB, segmentOperatingIncomeB, notes };
}

const GEO = /\b(americas?|north america|latin america|south america|europe|emea|asia|pacific|apac|china|greater china|japan|india|international|domestic|united states|u\.?s\.?|canada|rest of world|middle east|africa|uk|united kingdom|germany|france)\b/i;

const COST_TAGS = ["us-gaap:CostOfGoodsAndServicesSold", "us-gaap:CostOfRevenue", "us-gaap:CostOfGoodsSold", "us-gaap:CostOfServices"];

/** Revenue by product or service line, and gross margin where cost of sales is tagged by line.
 *  Lines are chosen so they add up to total revenue without double counting (a parent such as
 *  "Products" and its children are never both counted). Pure; exported for tests. */
export function extractProducts(contexts: Map<string, Context>, facts: Fact[]): ProductReport | null {
  const isAnnual = (c: Context) => !!c.start && Math.abs(days(c.start, c.end) - 365) <= 15;
  const prodCtx = [...contexts.values()].filter((c) => c.product && isAnnual(c));
  if (!prodCtx.length) return null;
  const latestEnd = prodCtx.map((c) => c.end).sort().at(-1)!;
  const priorEnd = prodCtx.map((c) => c.end).filter((e) => Math.abs(days(e, latestEnd) - 365) <= 15).sort().at(-1) ?? null;
  const byMember = (tags: string[], end: string | null) => {
    if (!end) return new Map<string, number>();
    for (const tag of tags) {
      const out = new Map<string, number>();
      for (const f of facts) {
        if (f.name !== tag) continue;
        const c = contexts.get(f.context);
        if (c && c.product && c.end === end && isAnnual(c) && !out.has(c.product)) out.set(c.product, f.value);
      }
      if (out.size) return out;
    }
    return new Map<string, number>();
  };
  const totalOf = (end: string) => {
    for (const tag of REVENUE_TAGS) for (const f of facts) {
      if (f.name !== tag) continue;
      const c = contexts.get(f.context);
      if (c && c.dims === 0 && c.end === end && isAnnual(c)) return f.value;
    }
    return null;
  };
  const rev = byMember(REVENUE_TAGS, latestEnd);
  const revPrior = byMember(REVENUE_TAGS, priorEnd);
  const cost = byMember(COST_TAGS, latestEnd);
  const costPrior = byMember(COST_TAGS, priorEnd);
  const total = totalOf(latestEnd);
  const members = [...rev.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 16);
  if (members.length < 2 || !total) return null;

  // Finest set of lines that adds up to total revenue (within 2%).
  let best: number[] = [];
  const n = members.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i += 1) if (mask & (1 << i)) { sum += members[i][1]; count += 1; }
    if (Math.abs(sum / total - 1) <= 0.02 && count > best.length) best = members.map((_, i) => i).filter((i) => mask & (1 << i));
  }
  const toLine = ([member, v]: [string, number]): ProductLine => {
    const prior = revPrior.get(member) ?? null;
    const c = cost.get(member);
    const cp = costPrior.get(member);
    return {
      member, name: memberLabel(member),
      revenueB: Math.round((v / 1e9) * 1000) / 1000,
      priorRevenueB: prior !== null ? Math.round((prior / 1e9) * 1000) / 1000 : null,
      growthPct: prior && prior > 0 ? Math.round((v / prior - 1) * 1000) / 10 : null,
      grossMarginPct: c !== undefined ? Math.round((1 - c / v) * 1000) / 10 : null,
      priorGrossMarginPct: cp !== undefined && prior ? Math.round((1 - cp / prior) * 1000) / 10 : null,
    };
  };
  const lines = best.length >= 2 ? best.map((i) => toLine(members[i])) : [];
  // Margin groups: lines with their own cost of sales that together cover total revenue.
  const withCost = members.filter(([m]) => cost.has(m));
  let groups: ProductLine[] = [];
  if (withCost.length >= 2) {
    const k = withCost.length;
    let bestG: number[] = [];
    for (let mask = 1; mask < 1 << k; mask += 1) {
      let sum = 0;
      const idx: number[] = [];
      for (let i = 0; i < k; i += 1) if (mask & (1 << i)) { sum += withCost[i][1]; idx.push(i); }
      if (Math.abs(sum / total - 1) <= 0.02 && idx.length > bestG.length) bestG = idx;
    }
    groups = bestG.length >= 2 ? bestG.map((i) => toLine(withCost[i])) : [];
  }
  const notes: string[] = [];
  if (!lines.length) notes.push("Product or service revenue is tagged, but the lines do not add up to total revenue, so they are not used.");
  if (lines.length && !groups.length) notes.push("Cost of sales is not tagged by product line, so gross margin by line is unavailable.");
  return lines.length || groups.length ? { lines, marginGroups: groups, notes } : null;
}

const cache = new Map<string, { at: number; value: SegmentReport }>();

function boundedSet<K, V>(map: Map<K, V>, max: number, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value as K);
}

/** Find the latest 10-K (or 20-F) and extract its segments. */
export async function fetchSegments(cik: string, consolidatedRevenueB: number | null, asOf: string | null = null): Promise<SegmentReport> {
  const key = asOf ? `${cik}@${asOf}` : cik;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) {
    cache.delete(key);
    cache.set(key, hit);
    return hit.value;
  }
  if (hit) cache.delete(key);
  const j = await secJson<{ filings?: { recent?: { form: string[]; accessionNumber: string[]; primaryDocument: string[]; filingDate: string[]; reportDate: string[] } } }>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
  const r = j.filings?.recent;
  const isAnnual = (f: string) => f === "10-K" || f === "20-F" || f === "10-K/A";
  // Historical mode: only an annual report already filed by the as-of date.
  const i = r ? r.form.findIndex((f, k) => isAnnual(f) && (!asOf || r.filingDate[k] <= asOf)) : -1;
  if (!r || i < 0) {
    const value = { source: null, segments: [], segmentRevenueB: 0, segmentOperatingIncomeB: null, notes: [asOf ? `No annual report filed by ${asOf} in the recent filings list.` : "No annual report found in recent filings."] };
    boundedSet(cache, 200, key, { at: Date.now(), value });
    return value;
  }
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}`;
  const parsed = extractSegments(await secText(url, "text/html", 30 * DAY), consolidatedRevenueB);
  const value: SegmentReport = { source: { form: r.form[i], filed: r.filingDate[i], periodEnd: r.reportDate[i], url }, ...parsed };
  boundedSet(cache, 200, key, { at: Date.now(), value });
  return value;
}
