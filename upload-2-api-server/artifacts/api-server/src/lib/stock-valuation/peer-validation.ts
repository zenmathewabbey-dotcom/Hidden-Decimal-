/** SEC frame values are native USD, not thousands or millions. Never infer a scale correction. */
export const REVENUE_TAGS = ['RevenuesNetOfInterestExpense','RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','RevenueFromContractWithCustomerIncludingAssessedTax','SalesRevenueNet'];
type Fact = { val: number; start?: string; end: string; filed: string; form?: string; frame?: string };
export type CompanyFacts = { facts?: Record<string, Record<string, { units?: Record<string, Fact[]> }>> };
export function corroborateRevenue(frameUsd: number, facts: CompanyFacts, year: number, asOf: string | null = null) {
  if (!(frameUsd > 0) || !Number.isFinite(frameUsd)) return { ok: false, reason: 'Invalid revenue in SEC frame' };
  const values: number[] = [];
  for (const tag of REVENUE_TAGS) {
    const rows = (facts.facts?.['us-gaap']?.[tag]?.units?.USD ?? []).filter(f => {
      const days = f.start ? (Date.parse(f.end)-Date.parse(f.start))/86400000 : 0;
      return Number.isFinite(f.val) && f.val > 0 && days >= 300 && days <= 400
        && f.frame === `CY${year}` && (!asOf || (f.filed && f.filed <= asOf));
    }).sort((a,b)=>b.filed.localeCompare(a.filed));
    if (rows.length) values.push(rows[0].val);
  }
  if (!values.length) return { ok: false, reason: 'Revenue cannot be corroborated against matching annual USD company facts' };
  if (Math.max(...values)/Math.min(...values) > 1.05) return { ok:false, reason:'Conflicting annual revenue concepts; inspect filing units and periods' };
  const ratio=frameUsd/values[0];
  if (ratio < 0.95 || ratio > 1.05) return { ok:false, reason:`SEC frame/company-facts revenue mismatch (${ratio.toFixed(3)}x); no automatic scale correction applied` };
  return { ok:true, reason:'Matching annual USD company facts' };
}
