// Peer selection: industry-code candidates are narrowed by what the businesses actually do
// (similarity of the business description in each company's annual report), then by size,
// margin profile and growth. Every excluded candidate keeps a reason.

import { secJson, secResponse } from "./sec";

const DAY = 86400000;
// Annual-report sections are long and boilerplate-heavy, so cosine scores are
// naturally small. Use this as a minimum signal alongside SIC and financial
// fit, not as a probability or a standalone definition of comparability.
export const MIN_BUSINESS_SIMILARITY = 0.08;

// ---------- business description text (pure, exported for tests) ----------

const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&#160;": " ", "&amp;": "&", "&#8217;": "'", "&rsquo;": "'", "&#8220;": '"', "&#8221;": '"', "&#8212;": " ", "&#8211;": " ", "&mdash;": " ", "&ndash;": " " };

export function htmlToText(html: string) {
  return html
    .replace(/<ix:header>[\s\S]*?<\/ix:header>/gi, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[#a-z0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? " ")
    .replace(/\s+/g, " ");
}

/** The "Item 1. Business" section: the longest stretch between an Item 1 heading and Item 1A
 *  (the table of contents has the same headings, but only a few words between them). */
export function businessSection(text: string, maxChars = 20000) {
  const starts = [...text.matchAll(/item\s*1\s*[.:\-]?\s*business\b/gi)].map((m) => m.index ?? 0);
  let best = "";
  let complete = false;
  for (const s of starts) {
    const rest = text.slice(s);
    const end = rest.search(/item\s*1a\s*[.:\-]?\s*risk\s*factors/i);
    const seg = rest.slice(0, end > 0 ? end : maxChars);
    if (seg.length > best.length) { best = seg; complete = end > 0; }
  }
  return { text: (best.length > 1500 ? best : "").slice(0, maxChars), complete: complete && best.length > 1500 };
}
export const extractBusinessSection = (text: string, maxChars = 20000) => businessSection(text, maxChars).text;

const STOP = new Set(`sell sells selling buy buys deliver delivers worldwide primary leading offers designs designed manufactures markets ability able about above access accordance account accounting acquire acquired acquisition acquisitions across act action actions activities activity actual addition additional address addressed adequate adopted affect affiliate affiliates after against agencies agency agreement agreements allow allows also although amended amendment among amount amounts annual annually another anticipate applicable apply approach approval approved approximately april area areas arrangement arrangements aspect aspects assess assets associate associated attract august available award awards balance based basis because become becomes been before begin being believe below benefit benefits best between billion board both broad build building business businesses call capabilities capability capital care career carry case cash cause center centers certain change changes chief claim claims class code collectively combination commission commitment commitments committee common communication communications community companies company compensation compete competition competitive competitors complete compliance comply component components condition conditions conduct connection consider considered consist consists consolidated contain contained content continue continued contract contracts control controls corporate corporation cost costs could countries country course cover covered create created credit culture current currently customer customers data date deal december decision decisions decrease define defined delivery department depend dependent describe described description designed detail determine develop developed development directly director directors disclosure discussion distribute diverse diversity document due during each effect effective efforts element employees enable ending engage engagement enhance ensure enter entire entities environment environmental equal equity establish established estimate evaluate event events every example except exchange executive existing expand expansion expect expected expense expenses experience extent facilities facility factor factors february federal file filed filing filings finance financial firm fiscal focus focused following form full fund funds further future gain general generally global goal goals governance government greater group groups growth guidance have having health held help high higher hire holder holders however human identify impact important improve include included includes including inclusion income incorporated increase increased independent individual industry inform information initial initiative initiatives instance interest internal into introduction investor investors issue issued item items itself january july june just keep key know knowledge labor large later latest law laws lead leader leaders leadership learn least legal less level license licensed licenses like likely limited line lines list local located long look loss losses maintain major make manage management manner manufacturing march market markets material materials matter matters mean measure meet member members method million mission model months more most much must need needs network new note notes number obligation obligations obtain obtained offer offered offering offerings office officer officers often ongoing operate operating operations opportunities opportunity option options order organization other others outside over overall owned ownership page paid part participate particular parties partner partners party pay payment payments people percent percentage perform performance period periods person personal personnel place plan plans point policies policy portion position positions possible potential practice practices present president pressure price prices pricing primarily principal principle prior privacy procedure procedures process processes product products program programs progress promote proper property protect protection provide provided provides providing public purchase purpose purposes quality quarter range rate rates reach reason receive recent recognize record reduce reference reflect regard regarding region regional regions registrant regulation regulations regulatory related relating relationship relationships release remain report reportable reported reporting represent representative reputation require required requirements research reserve resource resources respect response responsibility responsible result results retain return revenue revenues review right rights risk risks role rule rules safety salary sales schedule scope section secure securities security seek segment segments select senior september serve service services set several share shareholder shareholders shares short should significant similar since site size skill skills social sold some source sources specific staff standard standards start statement statements states status step stock strategic strategy strength strong structure subject subsidiaries success successful such supplier suppliers support system systems take talent team teams term terms test than that their them there these they third this those thousand through throughout time today tool tools total track training transaction transactions type types under understand unit united units upon used using value values various view website well which while wide will with within without work workforce workplace world worldwide would write year years`.split(/\s+/));

export function tokenize(text: string) {
  const out: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) {
    let w = raw.replace(/^-+|-+$/g, "");
    if (w.length < 4 || STOP.has(w)) continue;
    if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
    if (STOP.has(w)) continue;
    out.push(w);
  }
  return out;
}

export type Similarity = { score: number; shared: string[] };

type BusinessModel = "claims-services" | "insurance-carrier" | "insurance-brokerage" | "mortgage-insurance" | "travel-platform";
export function businessModel(text: string | null): BusinessModel | null {
  if (!text) return null;
  const t = text.toLowerCase();
  const lead = t.slice(0, 2_000);
  if (/online travel|travel platform|digital travel|travel booking|online (?:hotel|lodging|accommodation|reservation)|accommodation booking/.test(lead)) return "travel-platform";
  if (/mortgage insur/.test(lead)) return "mortgage-insurance";
  if (/claims? management.{0,45}outsourc|independent.{0,50}claims? management|loss adjust|third[- ]party administrat|independent adjust/.test(lead)) return "claims-services";
  if (/insurance broker|insurance brokerage|insurance agency|insurance placement/.test(lead)) return "insurance-brokerage";
  if (/\b(?:underwrit\w*|insurer|insurance carrier|insurance compan(?:y|ies)|insurance group|insurance polic|insurance premium)\b/.test(lead)) return "insurance-carrier";
  return null;
}

/** TF-IDF cosine similarity of each document to the first one, with the terms they share most. */
export function similarities(docs: string[][]): Similarity[] {
  const n = docs.length;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const vec = (d: string[]) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    const v = new Map<string, number>();
    for (const [t, c] of tf) {
      const idf = Math.log((1 + n) / (1 + (df.get(t) ?? 0))) + 1;
      // Terms in nearly every document (boilerplate) carry little information.
      if ((df.get(t) ?? 0) / n > 0.6 && n >= 6) continue;
      v.set(t, (1 + Math.log(c)) * idf);
    }
    const norm = Math.sqrt([...v.values()].reduce((a, x) => a + x * x, 0)) || 1;
    for (const [t, x] of v) v.set(t, x / norm);
    return v;
  };
  const vs = docs.map(vec);
  const base = vs[0];
  return vs.map((v, i) => {
    if (i === 0 || !docs[i].length || !docs[0].length) return { score: i === 0 ? 1 : 0, shared: [] };
    const prod: [string, number][] = [];
    let dot = 0;
    for (const [t, x] of v) {
      const y = base.get(t);
      if (y) { dot += x * y; prod.push([t, x * y]); }
    }
    prod.sort((a, b) => b[1] - a[1]);
    return { score: dot, shared: prod.slice(0, 6).map(([t]) => t) };
  });
}

// ---------- scoring (pure, exported for tests) ----------

export type Candidate = { cik: string; ticker: string; title: string; sic: string; revenue: number; marginPct: number | null; growthPct: number | null; text: string | null };
export type Own = { sic: string | null; revenue: number | null; marginPct: number | null; growthPct: number | null; text: string | null };
export type Scored = Candidate & { score: number; similarityPct: number | null; shared: string[]; selected: boolean; reason: string;
  /** R19: admitted as a weak match because no candidate passed the description test. */
  weak?: boolean };

/** Companies still scaling up (losses or 25%+ growth) are compared with the larger firms they aim to become. Pure. */
export const scalingUp = (own: Pick<Own, "marginPct" | "growthPct">) => (own.marginPct !== null && own.marginPct < 0) || (own.growthPct ?? 0) >= 25;
export const maxRatio = (own: Pick<Own, "marginPct" | "growthPct">) => (scalingUp(own) ? 50 : 10);

export function scoreCandidates(own: Own, cands: Candidate[], maxPeers: number, manual = false): Scored[] {
  const withText = cands.filter((c) => c.text);
  const docs = [own.text ? tokenize(own.text) : [], ...cands.map((c) => (c.text ? tokenize(c.text) : []))];
  const sims = own.text && withText.length ? similarities(docs).slice(1) : cands.map(() => ({ score: 0, shared: [] as string[] }));
  // Use the subject's and candidate's descriptions whenever at least one
  // candidate has text. A small text sample is weaker evidence, but silently
  // switching back to SIC + financial profile can admit obvious mismatches.
  const textual = !!own.text && withText.length >= 1;
  const ownProfitable = own.marginPct !== null && own.marginPct > 5;
  const ownModel = businessModel(own.text);
  // Size and stage rules come first. Text similarity remains absolute rather than being
  // normalized against the best candidate, which could make a weak peer pool look strong.
  const hard = cands.map((c) => {
    if (manual) return "";
    const ratio = own.revenue && own.revenue > 0 ? c.revenue / own.revenue : 1;
    if (c.revenue < 50e6) return "Revenue under $50m";
    if (ratio < 0.1) return `Much smaller (${(ratio * 100).toFixed(0)}% of revenue)`;
    if (ratio > maxRatio(own)) return `Much larger (${ratio.toFixed(0)}× revenue)`;
    // SIC's technology family groups software/internet services with chip and
    // equipment makers. Do not use that broad family membership as evidence
    // that the underlying economics match.
    if (/^737/.test(own.sic ?? "") && /^(357|365|366|367|369)$/.test(c.sic.slice(0, 3))) {
      return "Different industry (hardware, communications equipment or semiconductors)";
    }
    if (/^737/.test(own.sic ?? "") && /^(481|482|489)$/.test(c.sic.slice(0, 3))) {
      return "Different industry (telecommunications carrier)";
    }
    if (/^481[23]$/.test(own.sic ?? "") && !/^481[23]$/.test(c.sic)) return "Different industry: telecom carrier comparables only";
    if (ownProfitable && c.marginPct !== null && c.marginPct < -15) return `Loss-making (${c.marginPct.toFixed(0)}% margin), a different stage`;
    const candidateModel = businessModel(c.text);
    if (ownModel === "travel-platform" && candidateModel !== ownModel) return "Different business model (not an online travel platform)";
    if (ownModel && candidateModel && ownModel !== candidateModel) return `Different business model (${candidateModel.replaceAll("-", " ")})`;
    if (ownModel === "claims-services" && c.text && candidateModel !== "claims-services" && /\b(?:insurance|insur\w*|underwrit\w*|premiums?)\b/i.test(c.text)) {
      return "Insurance risk-bearing or intermediary business, not a claims-services peer";
    }
    if (textual && !c.text) return "Business description unavailable";
    return "";
  });
  const scored: Scored[] = cands.map((c, i) => {
    const lr = own.revenue && own.revenue > 0 ? Math.log(c.revenue / own.revenue) : 0;
    const size = own.revenue && own.revenue > 0 ? Math.max(0, 1 - Math.abs(lr > 0 && scalingUp(own) ? lr / 1.7 : lr) / Math.log(10)) : 0.5;
    const margin = own.marginPct !== null && c.marginPct !== null ? Math.max(0, 1 - Math.abs(c.marginPct - own.marginPct) / 20) : 0.5;
    const growth = own.growthPct !== null && c.growthPct !== null ? Math.max(0, 1 - Math.abs(c.growthPct - own.growthPct) / 20) : 0.5;
    const sim = textual && c.text ? sims[i].score : null;
    // A missing description is neither a match nor a mismatch: score it below an average match.
    const simForScore = sim ?? 0.4;
    const total = textual ? 0.5 * simForScore + 0.2 * size + 0.15 * margin + 0.15 * growth : (0.4 * size + 0.3 * margin + 0.3 * growth) * (c.sic === own.sic ? 1 : 0.9);
    let reason = hard[i];
    if (!reason && !manual && sim !== null && sim < MIN_BUSINESS_SIMILARITY) reason = "Business description has little overlap";
    return { ...c, score: Math.round(total * 100), similarityPct: sim === null ? null : Math.round(sim * 100), shared: textual && c.text ? sims[i].shared : [], selected: false, reason };
  });

  const eligible = scored.filter((s) => !s.reason).sort((a, b) => b.score - a.score);
  // Still too few (typically the industry leader, with every rival much smaller): admit smaller companies in the same
  // business, down to 2% of its revenue, before giving up. They describe the business, if not the scale.
  if (eligible.length < 5 && !manual && own.revenue && own.revenue > 0) {
    const smaller = scored.filter((x) => x.reason.startsWith("Much smaller") && x.revenue / own.revenue! >= 0.02
      && (x.similarityPct === null ? !textual : x.similarityPct >= 18))
      .sort((a, b) => b.score - a.score).slice(0, 5 - eligible.length);
    for (const x of smaller) { x.reason = ""; eligible.push(x); }
    eligible.sort((a, b) => b.score - a.score);
  }
  // R19: no peer passed the description test (typically a very large company whose annual-report language is unlike
  // anyone else's). Rather than show none, admit up to five companies in the same industry group whose descriptions
  // overlap at least half as much as the test requires, best overall match first, marked as weak matches. The same rule
  // applies to every company; it never applies to a list the user chose.
  if (eligible.length === 0 && !manual && textual) {
    const group = (own.sic ?? "").slice(0, 3);
    const weak = scored.filter((x) => x.reason === "Business description has little overlap" && x.similarityPct !== null && x.similarityPct >= MIN_BUSINESS_SIMILARITY * 50 && group !== "" && x.sic.slice(0, 3) === group)
      .sort((a, b) => b.score - a.score).slice(0, 5);
    for (const x of weak) { x.reason = ""; x.weak = true; eligible.push(x); }
  }
  eligible.forEach((s, i) => {
    if (manual || i < maxPeers) s.selected = true;
    else s.reason = "Ranked below the closest peers";
  });
  return scored.sort((a, b) => Number(b.selected) - Number(a.selected) || b.score - a.score);
}

// ---------- network ----------

const textCache = new Map<string, { at: number; value: string | null }>();

/** Map.set that drops the oldest entries beyond a size limit, so long runs cannot exhaust memory. */
function boundedSet<K, V>(m: Map<K, V>, max: number, k: K, v: V) { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value as K); }

/** Latest 10-K (or 20-F) primary document URL from the SEC submissions feed. */
export async function latestAnnualUrl(cik: string, asOf: string | null = null): Promise<string | null> {
  let j: { filings?: { recent?: { form: string[]; accessionNumber: string[]; primaryDocument: string[]; filingDate?: string[] } } };
  try {
    j = await secJson(`https://data.sec.gov/submissions/CIK${cik}.json`, 7 * DAY);
  } catch {
    return null;
  }
  const r = j.filings?.recent;
  if (!r) return null;
  // Historical mode uses the latest annual report filed by the date; if it is too old for the recent-filings
  // list, abstain rather than using a future business description.
  let i = asOf ? r.form.findIndex((f, k) => /^(10-K|20-F|40-F)$/.test(f) && (r.filingDate?.[k] ?? "") <= asOf) : -1;
  if (i < 0 && !asOf) i = r.form.findIndex((f) => /^(10-K|20-F|40-F)$/.test(f));
  if (i < 0) return null;
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}`;
}

/** Reads the start of a document, stopping once the business section has been passed. */
async function readUntilRiskFactors(url: string, maxBytes = 4_000_000, timeoutMs = 12000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await secResponse(url, "text/html", 30 * DAY);
    if (!res.body) throw new Error("SEC document body unavailable");
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let html = "";
    let checked = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
      if (html.length - checked > 200_000) {
        checked = html.length;
        if (businessSection(htmlToText(html)).complete) break;
      }
      if (html.length > maxBytes) break;
    }
    reader.cancel().catch(() => undefined);
    return html;
  } finally {
    clearTimeout(timer);
  }
}

export async function businessText(cik: string, asOf: string | null = null): Promise<string | null> {
  const key = asOf ? `${cik}@${asOf}` : cik;
  const hit = textCache.get(key);
  if (hit && Date.now() - hit.at < 30 * DAY) { textCache.delete(key); textCache.set(key, hit); return hit.value; }
  if (hit) textCache.delete(key);
  let value: string | null = null;
  try {
    const url = await latestAnnualUrl(cik, asOf);
    if (url) value = extractBusinessSection(htmlToText(await readUntilRiskFactors(url))) || null;
  } catch {
    value = null;
  }
  boundedSet(textCache, 300, key, { at: Date.now(), value });
  return value;
}
