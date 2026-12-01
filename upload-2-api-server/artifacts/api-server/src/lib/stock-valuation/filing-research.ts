import { secJson, secText } from "./sec";

const DAY = 86_400_000;
type FilingSource = { form: string; filed: string; periodEnd: string; url: string };
export type FilingResearch = {
  business: string[];
  competition: string[];
  outlook: string[];
  risks: string[];
  annualSource: FilingSource | null;
  latestSource: FilingSource | null;
};
type Recent = { form: string[]; accessionNumber: string[]; primaryDocument: string[]; filingDate: string[]; reportDate: string[] };

export function plainFilingText(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section|br)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g, " ").replace(/\n\s*/g, "\n").trim();
}

function section(text: string, start: RegExp, end: RegExp) {
  const starts = [...text.matchAll(new RegExp(start.source, start.flags.includes("g") ? start.flags : `${start.flags}g`))];
  const from = starts.at(-1)?.index;
  if (from == null) return "";
  const rest = text.slice(from);
  const to = rest.search(end);
  return (to > 0 ? rest.slice(0, to) : rest).trim();
}

function excerpts(text: string, terms: RegExp, limit = 3) {
  const sentences = text.replace(/\n+/g, " ").split(/(?<=[.!?])\s+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sentences) {
    const cleaned = s.replace(/\s+/g, " ").trim();
    if (cleaned.length < 80 || !terms.test(cleaned)) continue;
    const clipped = cleaned.length > 360 ? `${cleaned.slice(0, 357).trimEnd()}…` : cleaned;
    const key = clipped.toLowerCase().slice(0, 90);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clipped);
    if (out.length >= limit) break;
  }
  return out;
}

function source(cik: string, filing: Recent, i: number): FilingSource {
  return {
    form: filing.form[i],
    filed: filing.filingDate[i],
    periodEnd: filing.reportDate[i],
    url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accessionNumber[i].replace(/-/g, "")}/${filing.primaryDocument[i]}`,
  };
}

export function extractFilingEvidence(annualText: string, latestText: string, latestIsQuarterly: boolean) {
  const businessSection = section(annualText, /item\s+1\.?\s+business\b/i, /item\s+1a\.?\s+risk factors\b/i);
  const riskEnd = latestIsQuarterly
    ? /item\s+2\.?\s+management.{0,30}discussion/i
    : /item\s+1b\.?\s+unresolved staff comments\b|item\s+2\.?\s+properties\b|item\s+7\.?\s+management.{0,30}discussion/i;
  const riskSection = section(latestText, /item\s+1a\.?\s+risk factors\b/i, riskEnd);
  const mdna = latestIsQuarterly
    ? section(latestText, /item\s+2\.?\s+management.{0,30}discussion/i, /item\s+3\.?\s+quantitative/i)
    : section(latestText, /item\s+7\.?\s+management.{0,30}discussion/i, /item\s+7a\.?\s+quantitative/i);
  return {
    business: excerpts(businessSection, /\b(product|service|business|customer|platform|segment|advertis|cloud)\b/i, 3),
    competition: excerpts(businessSection, /\b(competi|competitor|market share|alternative|pricing pressure)\b/i, 3),
    outlook: excerpts(mdna, /\b(expect|anticipat|intend|plan to|outlook|guidance|will continue|capital expenditure|investment)\b/i, 4),
    risks: excerpts(riskSection, /\b(risk|competition|compet|regulat|antitrust|privacy|cyber|artificial intelligence|cloud|economic conditions)\b/i, 5),
  };
}

export async function fetchFilingResearch(cik: string, asOf: string | null = null): Promise<FilingResearch> {
  const submissions = await secJson<{ filings?: { recent?: Recent } }>(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, DAY);
  const r = submissions.filings?.recent;
  if (!r) return { business: [], competition: [], outlook: [], risks: [], annualSource: null, latestSource: null };
  const valid = r.form.map((form, i) => ({ form, i })).filter(({ i }) => !asOf || r.filingDate[i] <= asOf);
  const annual = valid.find(({ form }) => /^(10-K|20-F)(\/A)?$/.test(form));
  const latest = valid.find(({ form }) => /^(10-Q|10-K|20-F)(\/A)?$/.test(form));
  const read = async (entry: { form: string; i: number } | undefined) => {
    if (!entry) return null;
    const src = source(cik, r, entry.i);
    return { src, text: plainFilingText(await secText(src.url, "text/html", 7 * DAY)) };
  };
  const [annualDoc, latestDoc] = await Promise.all([read(annual), read(latest)]);
  const empty = { business: [] as string[], competition: [] as string[], outlook: [] as string[], risks: [] as string[] };
  if (!annualDoc && !latestDoc) return { ...empty, annualSource: null, latestSource: null };

  const annualText = annualDoc?.text ?? "";
  const latestText = latestDoc?.text ?? annualText;
  const evidence = extractFilingEvidence(annualText, latestText, latestDoc?.src.form.startsWith("10-Q") ?? false);
  return {
    ...evidence,
    annualSource: annualDoc?.src ?? null,
    latestSource: latestDoc?.src ?? null,
  };
}
