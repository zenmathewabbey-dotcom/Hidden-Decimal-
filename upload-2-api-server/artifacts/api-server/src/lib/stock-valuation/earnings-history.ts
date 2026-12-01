import type { CompanyFacts, Fact } from './sec';

/** EPS from different filings can use different split-adjusted share units. Do not
 * splice those series or infer a split from a price/share-count jump. Require one
 * annual filing and one concept for the entire comparison. Callers must first
 * filter company facts to the requested historical filing cutoff. */
export function comparableEarnings(cf: CompanyFacts) {
  const tags = ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'];
  const groups = new Map<string, { filed: string; facts: Map<number, Fact>; conflicts: Set<number> }>();
  let latestYear: number | null = null;
  for (const tag of tags) {
    for (const f of cf.facts?.['us-gaap']?.[tag]?.units?.['USD/shares'] ?? []) {
      if (!f.start || !f.accn || !Number.isFinite(f.val) || !/^(10-K|20-F|40-F)(\/A)?$/.test(f.form)) continue;
      const duration = (Date.parse(f.end) - Date.parse(f.start)) / 86400000;
      if (!(duration >= 350 && duration <= 380)) continue;
      const year = Number(f.end.slice(0, 4));
      latestYear = Math.max(latestYear ?? year, year);
      const key = `${tag}|${f.accn}`;
      const g = groups.get(key) ?? { filed: f.filed, facts: new Map<number, Fact>(), conflicts: new Set<number>() };
      const prior = g.facts.get(year);
      if (prior && (prior.val !== f.val || prior.start !== f.start || prior.end !== f.end)) g.conflicts.add(year);
      g.facts.set(year, f);
      groups.set(key, g);
    }
  }
  const window = (end: number) => [end - 2, end - 1, end];
  const current = latestYear == null ? [] : window(latestYear);
  const historic = latestYear == null ? [] : window(latestYear - 10);
  const has = (g: (typeof groups extends Map<string, infer G> ? G : never), ys: number[]) =>
    ys.length === 3 && ys.every(y => g.facts.has(y) && !g.conflicts.has(y));
  const cohorts = [...groups.values()].sort((a, b) => b.filed.localeCompare(a.filed));
  const newestDate = cohorts.find(g => latestYear != null && g.facts.has(latestYear))?.filed;
  const latest = cohorts.find(g => g.filed === newestDate && has(g, current));
  // Do not substitute an older filing with stale current-year figures merely to
  // get a complete decade comparison.
  const comparable = latest && has(latest, historic) ? latest : null;
  const avg = (g: NonNullable<typeof latest>, ys: number[]) => ys.reduce((s, y) => s + g.facts.get(y)!.val, 0) / 3;
  return {
    eps3yrAvg: latest ? avg(latest, current) : null,
    eps3yrAvgTenYearsAgo: comparable ? avg(comparable, historic) : null,
    notes: [
      ...(!latest ? ['Three-year EPS average unavailable: three consecutive annual EPS figures on one filing basis were not found.'] : []),
      ...(!comparable ? ['Ten-year EPS growth is unavailable: the current and historical three-year averages could not be verified on one filing/share basis. No decline is inferred; independently split-adjusted data or verified manual inputs are needed.'] : []),
    ],
  };
}
